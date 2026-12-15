import type { ActionContext } from "./sdk";

const HOME_URL = "https://www.sncf-connect.com/";
const CHECK_URL = "https://www.sncf-connect.com/app/account";
const NAV_LOGIN = 'button[data-dd-action-name="Se connecter"]:visible';
// Signed in, the header shows the account (its initials and "Compte"), a link to /account.
const NAV_ACCOUNT = 'a[data-dd-action-name="Compte"]:visible, a[href="/account"][aria-controls="nav-login-modal"]:visible';
const NAV_HOME = 'a[aria-label="Retour à l\'accueil SNCF Connect"]:visible, a[aria-label*="SNCF Connect"][href="/"]:visible';
const EMAIL = 'input[name="email"]:visible, input[name="username"]:visible, input[type="email"]:visible';
const PASSWORD = 'input[name="password"]:visible, input[type="password"]:visible';
const CODE = 'input[name="code"]:visible, input[autocomplete="one-time-code"]:visible';
const CHALLENGE = 'iframe[src*="captcha-delivery.com"]:visible, iframe[src*="captcha"]:visible, iframe[src*="challenges.cloudflare.com"]:visible';

type Screen = "email" | "password" | "code" | "passkey" | "challenge" | "done" | "other";

function host(value: string): string {
  try {
    return new URL(value).hostname;
  } catch {
    return "";
  }
}

const onAuth = (value: string) => /(^|\.)monidentifiant\.sncf$/.test(host(value));
const onConnect = (value: string) => /(^|\.)sncf-connect\.com$/.test(host(value));

async function visible(ctx: ActionContext, selector: string, timeout = 2000): Promise<boolean> {
  return ctx.page.locator(selector).first().waitFor({ state: "visible", timeout }).then(() => true, () => false);
}

// DataDome (its captcha) may stop the page: a person solves it.
async function passChallenge(ctx: ActionContext): Promise<void> {
  if (await visible(ctx, CHALLENGE, 1000)) {
    await ctx.human("Solve the SNCF Connect security check (captcha) in the browser, then resume.");
  }
}

// The cookie banner (Didomi): Continue without accepting.
async function dismissCookies(ctx: ActionContext): Promise<void> {
  const refuse = ctx.page.locator("#didomi-notice-disagree-button:visible")
    .or(ctx.page.getByText(/^continuer sans accepter/i))
    .first();
  if (await refuse.waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false)) {
    await refuse.click({ timeout: 5000 }).catch(() => {});
  }
}

// Signed in: SNCF Connect's header shows the account ("Compte"), signed out "Se connecter".
async function signedInOnPage(ctx: ActionContext): Promise<boolean> {
  if (!onConnect(ctx.page.url())) return false;
  await passChallenge(ctx);
  if (!(await visible(ctx, NAV_HOME, 15000))) return false;
  await ctx.page.locator(`${NAV_ACCOUNT}, ${NAV_LOGIN}`).first().waitFor({ state: "visible", timeout: 15000 }).catch(() => {});
  return visible(ctx, NAV_ACCOUNT, 500);
}

export async function isSignedIn(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto(CHECK_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  return signedInOnPage(ctx);
}

// After a submit, the field goes (the next screen loads); it stays when the step is refused.
async function waitGone(ctx: ActionContext, selector: string): Promise<void> {
  await ctx.page.locator(selector).first().waitFor({ state: "hidden", timeout: 15000 }).catch(() => {});
}

async function act(ctx: ActionContext, instruction: string, step: string): Promise<void> {
  const result = await ctx.ai.act(instruction);
  if (!result.success) throw new Error(`${step}: ${result.message}`);
}

async function submit(ctx: ActionContext, field: string): Promise<void> {
  const button = ctx.page.locator('button[type="submit"]:visible, button[name="action"][value="default"]:visible').first();
  if (await button.isVisible().catch(() => false)) await button.click({ timeout: 5000 });
  else await ctx.page.locator(field).first().press("Enter");
}

// Open SNCF Connect, then Se connecter (header), then Se connecter (its panel): Mon Identifiant SNCF opens.
async function openSignIn(ctx: ActionContext): Promise<void> {
  await ctx.page.goto(HOME_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  await passChallenge(ctx);
  await dismissCookies(ctx);
  const nav = ctx.page.locator(NAV_LOGIN).first();
  if (await nav.waitFor({ state: "visible", timeout: 15000 }).then(() => true, () => false)) {
    await nav.click();
    const inner = ctx.page.locator('button[data-dd-privacy="allow"]:visible', { hasText: /^se connecter$/i }).first();
    if (await inner.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) await inner.click();
    else await act(ctx, "Click Se connecter in the account panel.", "Open Mon Identifiant SNCF");
  } else {
    await act(ctx, "Click Se connecter in the header.", "Open Mon Identifiant SNCF");
    await act(ctx, "Click Se connecter in the account panel.", "Open Mon Identifiant SNCF");
  }
  await ctx.page.waitForURL(url => onAuth(url.toString()), { timeout: 20000 }).catch(() => {});
}

async function screen(ctx: ActionContext, timeout = 15000): Promise<Screen> {
  await Promise.race([
    ctx.page.locator(`${EMAIL}, ${PASSWORD}, ${CODE}, ${CHALLENGE}`).first().waitFor({ state: "visible", timeout }).catch(() => {}),
    ctx.page.waitForURL(url => onConnect(url.toString()), { timeout }).catch(() => {}),
  ]);
  if (await visible(ctx, CHALLENGE, 300)) return "challenge";
  if (onConnect(ctx.page.url())) return "done";
  if (await visible(ctx, CODE, 300)) return "code";
  if (/\/u\/mfa-webauthn-[a-z-]*enrollment/.test(ctx.page.url())) return "passkey";
  if (await visible(ctx, PASSWORD, 300)) return "password";
  if (await visible(ctx, EMAIL, 300)) return "email";
  return "other";
}

async function enterEmail(ctx: ActionContext): Promise<void> {
  const field = ctx.page.locator(EMAIL).first();
  await field.fill(await ctx.input("sncf_email"));
  await submit(ctx, EMAIL);
  await waitGone(ctx, EMAIL);
}

async function enterPassword(ctx: ActionContext): Promise<void> {
  await ctx.page.locator(PASSWORD).first().fill(await ctx.input("sncf_password"));
  await submit(ctx, PASSWORD);
  await waitGone(ctx, PASSWORD);
}

// The code Mon Identifiant SNCF e-mails (%sncf_code%, e.g. a Dynamic Vault reading the mailbox),
// read again once a Dynamic Vault's minute of cache is over; else a person types it.
async function enterCode(ctx: ActionContext): Promise<void> {
  let wait = 15000;
  let previous = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    await ctx.page.waitForTimeout(wait);
    wait = 65000;
    if (!(await visible(ctx, CODE, 500))) return;
    const readAt = Date.now();
    let code = "";
    try {
      code = (await ctx.input("sncf_code")).replace(/\s/g, "");
    } catch {
      code = "";
    }
    if (!code || code === previous) {
      wait = Math.max(5000, 65000 - (Date.now() - readAt));
      continue;
    }
    previous = code;
    const field = ctx.page.locator(CODE).first();
    await field.fill(code);
    await submit(ctx, CODE);
    if (await ctx.page.locator(CODE).first().waitFor({ state: "hidden", timeout: 15000 }).then(() => true, () => false)) return;
    wait = Math.max(5000, 65000 - (Date.now() - readAt));
  }
  await ctx.human("Type the code Mon Identifiant SNCF sent by e-mail in the browser, then resume.");
}

// Mon Identifiant SNCF offers to set up a passkey: "Ne pas activer sur cet appareil" (not this browser).
async function skipPasskey(ctx: ActionContext): Promise<void> {
  const never = ctx.page.getByRole("button", { name: /ne pas activer|not on this device|don.t (enable|activate)/i })
    .or(ctx.page.getByRole("button", { name: /configurer plus tard|later/i }))
    .first();
  if (await never.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) await never.click();
  else await act(ctx, "Click Ne pas activer sur cet appareil.", "Skip the passkey");
  await ctx.page.waitForURL(url => !/mfa-webauthn/.test(url.pathname), { timeout: 15000 }).catch(() => {});
}

async function authError(ctx: ActionContext): Promise<string> {
  const alert = ctx.page.locator('[role="alert"]:visible, [id^="error-element"]:visible, .ulp-input-error-message:visible').first();
  return ((await alert.textContent({ timeout: 1000 }).catch(() => "")) || "").trim().slice(0, 200);
}

export default async function signIn(ctx: ActionContext): Promise<void> {
  if (await isSignedIn(ctx)) return;

  ctx.step("Open Mon Identifiant SNCF");
  await openSignIn(ctx);

  const seen = new Set<Screen>();
  for (let i = 0; i < 8; i++) {
    const current = await screen(ctx);
    if (current === "done") break;
    if ((current === "email" || current === "password") && seen.has(current)) {
      const error = await authError(ctx);
      throw new Error(`Mon Identifiant SNCF: still on the ${current} step${error ? ` (${error})` : ""}.`);
    }
    seen.add(current);
    if (current === "email") {
      ctx.step("Enter the email address");
      await enterEmail(ctx);
    } else if (current === "password") {
      ctx.step("Enter the password");
      await enterPassword(ctx);
    } else if (current === "code") {
      ctx.step("Enter the e-mailed code");
      await enterCode(ctx);
    } else if (current === "passkey") {
      ctx.step("Skip the passkey");
      await skipPasskey(ctx);
    } else if (current === "challenge") {
      ctx.step("Pass the security check");
      await ctx.human("Solve the SNCF security check (captcha) in the browser, then resume.");
    } else {
      ctx.step("Confirm it's you if asked");
      await ctx.human("Complete Mon Identifiant SNCF's step in the browser, then resume.");
    }
  }

  ctx.step("Open the account");
  if (!(await isSignedIn(ctx))) throw new Error("Open the account: SNCF Connect still shows Se connecter.");
}
