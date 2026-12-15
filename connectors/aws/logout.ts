import type { ActionContext } from "./sdk";

const CHECK_URL = "https://console.aws.amazon.com/console/home";
const SIGN_OUT = /^(sign out|se déconnecter|déconnexion)$/i;

type Result = { success: boolean; error?: string };

function isConsole(value: string): boolean {
  try {
    const url = new URL(value);
    return /(^|\.)console\.aws\.amazon\.com$/.test(url.hostname) && !/^\/(signin|oauth)/.test(url.pathname);
  } catch {
    return false;
  }
}

// Open the console: signed out when it sends to the sign-in.
async function signedOut(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto(CHECK_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  await ctx.page.waitForURL(url => !isConsole(url.toString()), { timeout: 5000 }).catch(() => {});
  return !isConsole(ctx.page.url());
}

// Open the account menu (top right of the console), then Sign out.
async function signOutOfAws(ctx: ActionContext): Promise<void> {
  const menu = ctx.page.locator('[data-testid="awsc-nav-account-menu-button"]:visible, #nav-usernameMenu:visible').first();
  if (await menu.waitFor({ state: "visible", timeout: 15000 }).then(() => true, () => false)) {
    await menu.click();
  } else {
    const result = await ctx.ai.act("Click the account menu (the account name) at the top right of the AWS console.");
    if (!result.success) throw new Error(`Sign out of AWS: ${result.message}`);
  }
  const signOut = ctx.page.locator('[data-testid="aws-console-signout"]:visible')
    .or(ctx.page.getByRole("button", { name: SIGN_OUT }))
    .or(ctx.page.getByRole("link", { name: SIGN_OUT }))
    .or(ctx.page.getByRole("menuitem", { name: SIGN_OUT }))
    .first();
  if (await signOut.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) {
    await signOut.click();
  } else {
    const result = await ctx.ai.act("Click Sign out in the account menu.");
    if (!result.success) throw new Error(`Sign out of AWS: ${result.message}`);
  }
  await ctx.page.waitForURL(url => !isConsole(url.toString()), { timeout: 15000 }).catch(() => {});
}

export default async function signOut(ctx: ActionContext): Promise<Result> {
  try {
    ctx.step("Check the AWS session");
    if (await signedOut(ctx)) return { success: true };

    ctx.step("Sign out of AWS");
    await signOutOfAws(ctx);

    ctx.step("Verify sign-out");
    if (await signedOut(ctx)) return { success: true };
    return { success: false, error: "Verify sign-out: the AWS console still opens." };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}
