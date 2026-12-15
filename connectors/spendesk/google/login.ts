import type { ActionContext } from "./sdk";

const CHECK_URL = "https://app.spendesk.com/app";
const LOGIN_URL = "https://app.spendesk.com/auth/login";
const SIGN_IN_FIELDS = 'input[type="email"]:visible, input[type="password"]:visible, input[name="email" i]:visible, input[name="password" i]:visible, input[autocomplete="username"]:visible, input[autocomplete="current-password"]:visible';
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

// Open the Spendesk Log in page and click Continue with Google.
async function continueWithGoogle(ctx: ActionContext): Promise<void> {
  await ctx.page.goto(LOGIN_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  await dismissOverlays(ctx);
  const button = ctx.page.locator('button[data-provider="google"]:visible')
    .or(ctx.page.getByRole("button", { name: /google/i }))
    .first();
  if (await button.waitFor({ state: "visible", timeout: 10000 }).then(() => true, () => false)) {
    await button.click();
  } else {
    const result = await ctx.ai.act("Click the Continue with Google button.");
    if (!result.success) throw new Error(`Continue with Google: ${result.message}`);
  }
  await ctx.page.waitForURL(url => url.hostname === "accounts.google.com" || isAppUrl(url.toString()), { timeout: 15000 }).catch(() => {});
}

// Sign in on the Google page with the Google SSO connector.
async function signInWithGoogle(ctx: ActionContext): Promise<void> {
  if (isAppUrl(ctx.page.url())) return;
  await ctx.sso("google");
}

// Back on Spendesk: wait for the app; a code or a captcha is left to a person.
async function openApp(ctx: ActionContext): Promise<void> {
  const end = Date.now() + 45000;
  let asked = false;
  while (Date.now() < end) {
    if (isAppUrl(ctx.page.url()) && await sessionActiveOnPage(ctx)) return;
    if (!asked && (await visible(ctx, CODE_FIELDS, 500) || await visible(ctx, CHALLENGE, 500))) {
      asked = true;
      await ctx.human("Enter the Spendesk verification code (or solve the captcha) in the browser, then resume.");
      continue;
    }
    await ctx.page.waitForTimeout(1000);
  }
  if (await isSignedIn(ctx)) return;
  throw new Error("Open the Spendesk app: Spendesk still shows its Log in page.");
}

export default async function signIn(ctx: ActionContext): Promise<void> {
  if (await isSignedIn(ctx)) return;

  ctx.step("Continue with Google");
  await continueWithGoogle(ctx);
  ctx.step("Sign in with Google");
  await signInWithGoogle(ctx);
  ctx.step("Open the Spendesk app");
  await openApp(ctx);
}
