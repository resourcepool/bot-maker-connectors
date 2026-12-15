import type { ActionContext } from "./sdk";

const CHECK_URL = "https://app.spendesk.com/app";
const LOGIN_URL = "https://app.spendesk.com/auth/login";
const EMAIL_FIELD = 'input[type="email"]:visible, input[name="email" i]:visible, input[autocomplete="email"]:visible, input[autocomplete="username"]:visible';
const PASSWORD_FIELD = 'input[type="password"]:visible, input[name="password" i]:visible, input[autocomplete="current-password"]:visible';
const SIGN_IN_FIELDS = `${EMAIL_FIELD}, ${PASSWORD_FIELD}`;
const CODE_FIELDS = 'input[autocomplete="one-time-code"]:visible, input[name*="code" i]:visible, input[inputmode="numeric"]:visible';
const CHALLENGE = 'iframe[src*="hcaptcha"]:visible, iframe[src*="recaptcha"]:visible, iframe[src*="challenges.cloudflare.com"]:visible';

// Signed in: on the app (/app/...), not on an /auth page.
function isAppUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.hostname === "app.spendesk.com" && /^\/app(?:\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}

async function visible(ctx: ActionContext, selector: string, timeout = 2000): Promise<boolean> {
  return ctx.page.locator(selector).first().waitFor({ state: "visible", timeout }).then(() => true, () => false);
}

async function sessionActiveOnPage(ctx: ActionContext): Promise<boolean> {
  if (!isAppUrl(ctx.page.url())) return false;
  // The app redirects to /auth/login client-side when signed out: give it the time to.
  await ctx.page.waitForURL(url => !isAppUrl(url.toString()), { timeout: 4000 }).catch(() => {});
  if (!isAppUrl(ctx.page.url())) return false;
  return !(await visible(ctx, SIGN_IN_FIELDS, 500));
}

export async function isSignedIn(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto(CHECK_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  return sessionActiveOnPage(ctx);
}

// Overlays over the Log in page: the cookie banner (Usercentrics), refused, and the "Download the
// app" prompt, closed with Continue on website.
async function dismissOverlays(ctx: ActionContext): Promise<void> {
  const deny = ctx.page.locator('[data-testid="uc-deny-all-button"]:visible')
    .or(ctx.page.getByRole("button", { name: /^(deny all|reject all|refuser tout|tout refuser)$/i }))
    .first();
  if (await deny.waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false)) {
    await deny.click({ timeout: 5000 }).catch(() => {});
  }
  const website = ctx.page.getByRole("button", { name: /^(continue on website|continuer sur le site( web)?)$/i }).first();
  if (await website.isVisible().catch(() => false)) await website.click({ timeout: 5000 }).catch(() => {});
}

async function act(ctx: ActionContext, instruction: string, step: string): Promise<void> {
  const result = await ctx.ai.act(instruction);
  if (!result.success) throw new Error(`${step}: ${result.message}`);
}

// Open the Spendesk Log in page, without the cookie banner.
async function openLoginPage(ctx: ActionContext): Promise<void> {
  await ctx.page.goto(LOGIN_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  await dismissOverlays(ctx);
  if (!(await visible(ctx, PASSWORD_FIELD, 10000))) {
    throw new Error("Open the Log in page: the Email and Spendesk password fields are not shown.");
  }
}

// Fill the email and the password, then submit the form.
async function signInWithEmail(ctx: ActionContext): Promise<void> {
  const step = "Sign in with the email and password";
  const email = ctx.page.locator(EMAIL_FIELD).first();
  const password = ctx.page.locator(PASSWORD_FIELD).first();
  if (await email.isVisible().catch(() => false)) {
    await email.fill(await ctx.input("spendesk_email"));
  } else {
    await act(ctx, "Replace the contents of the Email field with %spendesk_email%.", step);
  }
  await password.fill(await ctx.input("spendesk_password"));

  const submit = ctx.page.locator('[data-testid="password-login-submit"]:visible, button[type="submit"]:visible').first();
  if (await submit.isVisible().catch(() => false)) {
    await submit.click();
  } else {
    await password.press("Enter");
  }
  await Promise.race([
    ctx.page.waitForURL(url => isAppUrl(url.toString()) || isVerificationUrl(url.toString()), { timeout: 15000 }).catch(() => {}),
    ctx.page.locator(`${CODE_FIELDS}, ${CHALLENGE}`).first().waitFor({ state: "visible", timeout: 15000 }).catch(() => {}),
  ]);
}

// Spendesk's identity check (SCA): /auth/login/sca asks to approve the sign-in in the Spendesk
// mobile app (or another method: a code).
function isVerificationUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.hostname === "app.spendesk.com" && /^\/auth\/login\/.+/.test(url.pathname);
  } catch {
    return false;
  }
}

const TOTP_FIELDS = 'input[maxlength="1"]:visible';

function onScaPage(ctx: ActionContext): boolean {
  try {
    const url = new URL(ctx.page.url());
    return url.hostname === "app.spendesk.com" && /^\/auth\/login\/.+/.test(url.pathname);
  } catch {
    return false;
  }
}

// Spendesk's identity check (SCA) with the authenticator app: "Use an alternative authentication
// method", "Authentication app", Continue, then the 6-digit code (%spendesk_otp%, read when typed)
// in its 6 fields, then Continue. False when the instance has no code (a person does it).
async function enterAuthenticatorCode(ctx: ActionContext): Promise<boolean> {
  let code = "";
  try {
    code = (await ctx.input("spendesk_otp")).replace(/\D/g, "");
  } catch {
    code = "";
  }
  if (code.length !== 6) return false;

  if (!(await visible(ctx, TOTP_FIELDS, 500))) {
    const totp = ctx.page.locator('input[name="authenticationFactorType"][value="TOTP"]');
    if (!(await totp.isVisible().catch(() => false))) {
      const other = ctx.page.getByRole("button", { name: /alternati|another|autre/i }).first();
      if (await other.isVisible().catch(() => false)) await other.click();
      else {
        const r = await ctx.ai.act("Click Use an alternative authentication method.");
        if (!r.success) throw new Error(`Enter the authenticator code: ${r.message}`);
      }
      await totp.waitFor({ state: "visible", timeout: 10000 }).catch(() => {});
    }
    if (await totp.isVisible().catch(() => false)) {
      await totp.check({ force: true });
    } else {
      const r = await ctx.ai.act("Select Authentication app as the authentication method.");
      if (!r.success) throw new Error(`Enter the authenticator code: ${r.message}`);
    }
    await ctx.page.locator('button[data-variant="primaryBrand"]:not([disabled]):visible').last().click({ timeout: 5000 });
    if (!(await visible(ctx, TOTP_FIELDS, 10000))) throw new Error("Enter the authenticator code: the code fields did not show.");
    // The code changes every 30 s: read it again now that the fields are shown.
    code = (await ctx.input("spendesk_otp")).replace(/\D/g, "");
  }

  const fields = ctx.page.locator(TOTP_FIELDS);
  await fields.first().click();
  await ctx.page.keyboard.type(code, { delay: 80 });
  const typed = (await fields.evaluateAll(els => els.map(e => (e as HTMLInputElement).value).join(""))).replace(/\D/g, "");
  if (typed !== code) {
    const n = await fields.count();
    for (let i = 0; i < Math.min(n, code.length); i++) await fields.nth(i).fill(code[i]);
  }
  const submit = ctx.page.locator('button[data-variant="primaryBrand"]:not([disabled]):visible').last();
  if (await submit.waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false)) {
    await submit.click({ timeout: 5000 }).catch(() => {});
  }
  await ctx.page.waitForURL(url => url.hostname === "app.spendesk.com" && /^\/app(?:\/|$)/.test(url.pathname), { timeout: 15000 }).catch(() => {});
  if (onScaPage(ctx) && await visible(ctx, TOTP_FIELDS, 500)) {
    throw new Error("Enter the authenticator code: Spendesk did not accept it.");
  }
  return true;
}

// The identity check: the authenticator code, else (or a captcha) a person passes it.
async function passVerification(ctx: ActionContext): Promise<void> {
  if (onScaPage(ctx) && await enterAuthenticatorCode(ctx) && isAppUrl(ctx.page.url())) return;
  for (let i = 0; i < 3 && !isAppUrl(ctx.page.url()); i++) {
    if (!isVerificationUrl(ctx.page.url()) && !(await visible(ctx, `${CODE_FIELDS}, ${CHALLENGE}`, 1000))) break;
    await ctx.human("Confirm your identity for Spendesk: approve the sign-in in the Spendesk mobile app (or use another method and enter its code), then resume.");
    await ctx.page.waitForURL(url => isAppUrl(url.toString()), { timeout: 15000 }).catch(() => {});
  }
}

// Open the app and check the session.
async function openApp(ctx: ActionContext): Promise<void> {
  // The form's error (wrong password…), read before leaving the page.
  const error = isAppUrl(ctx.page.url()) ? null
    : await ctx.page.locator('[role="alert"]:visible')
      .or(ctx.page.getByText(/incorrect|invalid|too many|locked|blocked/i))
      .first().textContent({ timeout: 1000 }).catch(() => null);
  if (await isSignedIn(ctx)) return;
  throw new Error(`Open the Spendesk app: Spendesk still shows its Log in page${error ? ` (${error.trim()})` : ""}.`);
}

export default async function signIn(ctx: ActionContext): Promise<void> {
  if (await isSignedIn(ctx)) return;

  ctx.step("Open the Log in page");
  await openLoginPage(ctx);
  ctx.step("Sign in with the email and password");
  await signInWithEmail(ctx);
  ctx.step("Confirm the identity if asked");
  await passVerification(ctx);
  ctx.step("Open the Spendesk app");
  await openApp(ctx);
}
