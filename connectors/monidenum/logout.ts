import type { ActionContext } from "./sdk";

const CHECK_URL = "https://monidenum.fr/mon-espace/";
const SIGNED_IN = '#btnDeconnecter:visible';

type Result = { success: boolean; error?: string };

function onSpace(value: string): boolean {
  try {
    const url = new URL(value);
    return url.hostname === "monidenum.fr" && url.pathname.startsWith("/mon-espace");
  } catch {
    return false;
  }
}

// Open Mon espace: signed out when it sends to the sign-in.
async function signedOut(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto(CHECK_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  if (!onSpace(ctx.page.url())) return true;
  return !(await ctx.page.locator(SIGNED_IN).first().waitFor({ state: "visible", timeout: 10000 }).then(() => true, () => false));
}

// Se déconnecter in the header (it also ends the session of oauth.monidenum.fr).
async function signOutOfMonIdenum(ctx: ActionContext): Promise<void> {
  const logout = ctx.page.locator(SIGNED_IN).first();
  if (await logout.isVisible().catch(() => false)) {
    await logout.click();
  } else {
    const result = await ctx.ai.act("Click Se déconnecter at the top right.");
    if (!result.success) throw new Error(`Sign out of MonIdenum: ${result.message}`);
  }
  await ctx.page.waitForURL(url => !onSpace(url.toString()), { timeout: 15000 }).catch(() => {});
  // Keycloak may ask to confirm the logout.
  const confirm = ctx.page.locator('#kc-logout:visible, input[name="confirmLogout"]:visible').first();
  if (await confirm.waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false)) await confirm.click();
  await ctx.page.waitForLoadState("domcontentloaded", { timeout: 15000 }).catch(() => {});
}

export default async function signOut(ctx: ActionContext): Promise<Result> {
  try {
    ctx.step("Check the MonIdenum session");
    if (await signedOut(ctx)) return { success: true };

    ctx.step("Sign out of MonIdenum");
    await signOutOfMonIdenum(ctx);

    ctx.step("Verify sign-out");
    if (await signedOut(ctx)) return { success: true };
    return { success: false, error: "Verify sign-out: Mon espace still opens." };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}
