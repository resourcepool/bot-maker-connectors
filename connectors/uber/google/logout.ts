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

// Open the account menu and click Sign out.
async function sign_out(ctx: ActionContext): Promise<void> {
  const menu = await ctx.ai.act("Click the account menu (the account name or avatar) at the top right.");
  if (!menu.success) throw new Error(`Sign out of Uber: could not open the account menu: ${menu.message}`);
  const out = await ctx.ai.act("Click Sign out (Se déconnecter) in the account menu.");
  if (!out.success) throw new Error(`Sign out of Uber: could not click Sign out: ${out.message}`);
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
