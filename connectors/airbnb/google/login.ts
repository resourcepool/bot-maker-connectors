import type { ActionContext } from "./sdk";

const CHECK_URL = "https://www.airbnb.com/account-settings";
const LOGIN_URL = "https://www.airbnb.com/login";
const SIGN_IN_FIELDS = '#phone-or-email:visible, input[inputmode="email"]:visible, input[type="password"]:visible, #otp-code-input:visible, input[autocomplete="one-time-code"]:visible';
const CHECKS = '#otp-code-input:visible, input[autocomplete="one-time-code"]:visible, iframe[src*="captcha"]:visible, iframe[src*="arkoselabs"]:visible, iframe[src*="funcaptcha"]:visible, iframe[src*="challenges.cloudflare.com"]:visible';

function isAirbnb(url: URL): boolean {
  return /(^|\.)airbnb\.[a-z.]+$/i.test(url.hostname);
}

function isLoginUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return isAirbnb(url) && /^\/(login|signup_login|authenticate)(?:\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}

function isAccountUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return isAirbnb(url) && /^\/account-settings(?:\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}

function isSignedInPage(value: string): boolean {
  try {
    const url = new URL(value);
    return isAirbnb(url) && !isLoginUrl(value) && !/^\/(oauth|oauth_connect|external_login)/.test(url.pathname);
  } catch {
    return false;
  }
}

async function visible(ctx: ActionContext, selector: string, timeout = 2000): Promise<boolean> {
  return ctx.page.locator(selector).first().waitFor({ state: "visible", timeout }).then(() => true, () => false);
}

export async function isSignedIn(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto(CHECK_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  // Signed out, Airbnb redirects to /login (server or client side).
  await ctx.page.waitForURL(url => isLoginUrl(url.toString()), { timeout: 3000 }).catch(() => {});
  if (!isAccountUrl(ctx.page.url())) return false;
  return !(await visible(ctx, SIGN_IN_FIELDS, 1000));
}

// The cookie banner: only the necessary cookies.
async function dismissCookies(ctx: ActionContext): Promise<void> {
  const button = ctx.page.getByRole("button", { name: /only necessary|cookies nécessaires|nécessaires uniquement/i }).first();
  if (await button.isVisible().catch(() => false)) await button.click({ timeout: 5000 }).catch(() => {});
}

// Open the Airbnb Log in page and click Continue with Google.
async function continueWithGoogle(ctx: ActionContext): Promise<void> {
  await ctx.page.goto(LOGIN_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  await dismissCookies(ctx);
  const button = ctx.page.locator('button[aria-label="Continue with Google"]:visible')
    .or(ctx.page.getByRole("button", { name: /google/i }))
    .first();
  // "Welcome back" (an account Airbnb remembers) hides the sign-in options: "Not you?" shows them.
  const notYou = ctx.page.getByRole("button", { name: /not you|ce n.est pas vous/i }).first();
  if (!(await button.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) && await notYou.isVisible().catch(() => false)) {
    await notYou.click();
  }
  if (await button.waitFor({ state: "visible", timeout: 10000 }).then(() => true, () => false)) {
    await button.click();
  } else {
    const result = await ctx.ai.act("Click the Continue with Google button.");
    if (!result.success) throw new Error(`Continue with Google: ${result.message}`);
  }
}

// Sign in on the Google page (popup or same tab) with the Google SSO connector.
async function signInWithGoogle(ctx: ActionContext): Promise<void> {
  await ctx.sso("google");
}

// Back on Airbnb: wait for the account; a code or a captcha is left to a person.
async function backOnAirbnb(ctx: ActionContext): Promise<void> {
  let end = Date.now() + 30000;
  let asked = 0;
  while (Date.now() < end) {
    if (isSignedInPage(ctx.page.url()) && !(await visible(ctx, SIGN_IN_FIELDS, 500))) return;
    if (asked < 2 && await visible(ctx, CHECKS, 500)) {
      asked++;
      await ctx.human("Complete Airbnb's check in the browser (a captcha, or a code it sent), then resume.");
      end = Date.now() + 30000;
      continue;
    }
    await ctx.page.waitForTimeout(1000);
  }
}

export default async function signIn(ctx: ActionContext): Promise<void> {
  if (await isSignedIn(ctx)) return;

  ctx.step("Continue with Google");
  await continueWithGoogle(ctx);
  ctx.step("Sign in with Google");
  await signInWithGoogle(ctx);
  ctx.step("Confirm it's you if asked");
  await backOnAirbnb(ctx);

  ctx.step("Open the account");
  if (!(await isSignedIn(ctx))) throw new Error("Open the account: Airbnb still shows its Log in page.");
}
