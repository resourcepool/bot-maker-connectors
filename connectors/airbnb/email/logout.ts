import type { ActionContext } from "./sdk";

const CHECK_URL = "https://www.airbnb.com/account-settings";
const HOME_URL = "https://www.airbnb.com/";
const SIGN_IN_FIELDS = '#phone-or-email:visible, input[inputmode="email"]:visible, input[type="password"]:visible';
const LOG_OUT = /^(log ?out|sign ?out|se déconnecter|déconnexion)$/i;

type Result = { success: boolean; error?: string };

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

// Open the account settings: signed out when Airbnb sends to its Log in page.
async function signedOut(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto(CHECK_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  await ctx.page.waitForURL(url => isLoginUrl(url.toString()), { timeout: 4000 }).catch(() => {});
  if (isLoginUrl(ctx.page.url())) return true;
  return ctx.page.locator(SIGN_IN_FIELDS).first().isVisible().catch(() => false);
}

// Open the profile menu (top right), then click Log out.
async function signOutOfAirbnb(ctx: ActionContext): Promise<void> {
  await ctx.page.goto(HOME_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  const menu = ctx.page.locator('[data-testid="cypress-headernav-profile"]:visible').first();
  if (await menu.waitFor({ state: "visible", timeout: 10000 }).then(() => true, () => false)) {
    await menu.click();
  } else {
    const result = await ctx.ai.act("Click the profile menu button at the top right.");
    if (!result.success) throw new Error(`Sign out of Airbnb: ${result.message}`);
  }
  const logout = ctx.page.getByRole("menuitem", { name: LOG_OUT })
    .or(ctx.page.getByRole("link", { name: LOG_OUT }))
    .or(ctx.page.getByRole("button", { name: LOG_OUT }))
    .first();
  if (await logout.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) {
    await logout.click();
  } else {
    const result = await ctx.ai.act("Click Log out in the profile menu.");
    if (!result.success) throw new Error(`Sign out of Airbnb: ${result.message}`);
  }
  await ctx.page.waitForLoadState("domcontentloaded", { timeout: 10000 }).catch(() => {});
  await ctx.page.waitForTimeout(2000);
}

export default async function signOut(ctx: ActionContext): Promise<Result> {
  try {
    ctx.step("Check the Airbnb session");
    if (await signedOut(ctx)) return { success: true };

    ctx.step("Sign out of Airbnb");
    await signOutOfAirbnb(ctx);

    ctx.step("Verify sign-out");
    if (await signedOut(ctx)) return { success: true };
    return { success: false, error: "Verify sign-out: the Airbnb account settings still open." };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}
