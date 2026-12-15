import type { ActionContext } from "./sdk";

const HOME_URL = "https://www.sncf-connect.com/";
const NAV_LOGIN = 'button[data-dd-action-name="Se connecter"]:visible';
const NAV_HOME = 'a[aria-label="Retour à l\'accueil SNCF Connect"]:visible, a[aria-label*="SNCF Connect"][href="/"]:visible';
const CHALLENGE = 'iframe[src*="captcha-delivery.com"]:visible, iframe[src*="captcha"]:visible';
const LOG_OUT = /^(se déconnecter|déconnexion|log ?out|sign ?out)$/i;

type Result = { success: boolean; error?: string };

async function visible(ctx: ActionContext, selector: string, timeout = 2000): Promise<boolean> {
  return ctx.page.locator(selector).first().waitFor({ state: "visible", timeout }).then(() => true, () => false);
}

// Open SNCF Connect: signed out when its header shows "Se connecter".
async function signedOut(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto(HOME_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  if (await visible(ctx, CHALLENGE, 1000)) {
    await ctx.human("Solve the SNCF Connect security check (captcha) in the browser, then resume.");
  }
  if (!(await visible(ctx, NAV_HOME, 15000))) throw new Error("Check the session: SNCF Connect did not load.");
  await ctx.page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  return visible(ctx, NAV_LOGIN, 1500);
}

// Open the account menu (header), then Se déconnecter.
async function signOutOfSncf(ctx: ActionContext): Promise<void> {
  const logout = ctx.page.getByRole("button", { name: LOG_OUT })
    .or(ctx.page.getByRole("link", { name: LOG_OUT }))
    .or(ctx.page.getByRole("menuitem", { name: LOG_OUT }))
    .first();
  const account = ctx.page.locator('button[aria-controls="nav-login-modal"]:visible, button[data-dd-action-name*="compte" i]:visible').first();
  if (await account.isVisible().catch(() => false)) await account.click();
  else {
    const result = await ctx.ai.act("Click the account button (the user's name) in the SNCF Connect header.");
    if (!result.success) throw new Error(`Sign out of SNCF Connect: ${result.message}`);
  }
  if (await logout.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) {
    await logout.click();
  } else {
    const result = await ctx.ai.act("Click Se déconnecter in the account menu.");
    if (!result.success) throw new Error(`Sign out of SNCF Connect: ${result.message}`);
  }
  await ctx.page.waitForLoadState("domcontentloaded", { timeout: 15000 }).catch(() => {});
  await ctx.page.waitForTimeout(3000);
}

export default async function signOut(ctx: ActionContext): Promise<Result> {
  try {
    ctx.step("Check the SNCF Connect session");
    if (await signedOut(ctx)) return { success: true };

    ctx.step("Sign out of SNCF Connect");
    await signOutOfSncf(ctx);

    ctx.step("Verify sign-out");
    if (await signedOut(ctx)) return { success: true };
    return { success: false, error: "Verify sign-out: SNCF Connect still shows the account." };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}
