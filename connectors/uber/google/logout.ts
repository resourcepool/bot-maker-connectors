import type { ActionContext } from "./sdk";

const check_url = "https://riders.uber.com/trips";

function is_signed_in_url(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "riders.uber.com" || host === "m.uber.com";
  } catch {
    return false;
  }
}

// Signed out, the rider pages redirect to auth.uber.com (or uber.com).
async function signed_in(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto(check_url, { waitUntil: "domcontentloaded", timeout: 30000 });
  await ctx.page.waitForTimeout(2000);
  return is_signed_in_url(ctx.page.url());
}

// Open the profile menu (top right) and click Sign out.
async function sign_out(ctx: ActionContext): Promise<void> {
  const button = ctx.page.getByRole("button", { name: /^(Se déconnecter|Sign out|Log out|Déconnexion)$/i }).first();
  if (!(await button.isVisible().catch(() => false))) {
    const menu = ctx.page.locator('button[aria-label="Open profile menu"], button[aria-label*="profile" i]').first();
    if (await menu.waitFor({ state: "visible", timeout: 10000 }).then(() => true, () => false)) await menu.click();
    else {
      const r = await ctx.ai.act("Click the account menu (the account name or avatar) at the top right.");
      if (!r.success) throw new Error(`Sign out of Uber: could not open the account menu: ${r.message}`);
    }
  }
  if (await button.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) await button.click();
  else {
    const r = await ctx.ai.act("Click Sign out (Se déconnecter) in the account menu.");
    if (!r.success) throw new Error(`Sign out of Uber: could not click Sign out: ${r.message}`);
  }
  // Uber asks to confirm ("Voulez-vous vous déconnecter ?").
  const confirm = ctx.page.getByRole("button", { name: /^(Confirmer la déconnexion|Confirm sign out|Confirm log ?out|Sign out|Log out)$/i }).last();
  if (await confirm.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) await confirm.click();
  await ctx.page.waitForTimeout(3000);
}

export default async function signOut(ctx: ActionContext): Promise<{ success: boolean; error?: string }> {
  ctx.step("Check the Uber session");
  if (!(await signed_in(ctx))) return { success: true };

  ctx.step("Sign out of Uber");
  await sign_out(ctx);

  ctx.step("Verify sign-out");
  if (!(await signed_in(ctx))) return { success: true };
  return { success: false, error: "Sign-out could not be verified: the rider page still opens." };
}
