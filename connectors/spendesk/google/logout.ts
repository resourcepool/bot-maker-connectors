import type { ActionContext } from "./sdk";

const CHECK_URL = "https://app.spendesk.com/app";
const SIGN_IN_FIELDS = 'input[type="email"]:visible, input[type="password"]:visible, input[name="email" i]:visible, input[name="password" i]:visible';

type Result = { success: boolean; error?: string };

function isAppUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.hostname === "app.spendesk.com" && /^\/app(?:\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}

function isLoginUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.hostname === "app.spendesk.com" && /^\/auth(?:\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}

async function signedOutOnPage(ctx: ActionContext, timeout: number): Promise<boolean> {
  await Promise.race([
    ctx.page.waitForURL(url => isLoginUrl(url.toString()), { timeout }).catch(() => {}),
    ctx.page.locator(SIGN_IN_FIELDS).first().waitFor({ state: "visible", timeout }).catch(() => {}),
  ]);
  if (isLoginUrl(ctx.page.url())) return true;
  return ctx.page.locator(SIGN_IN_FIELDS).first().isVisible().catch(() => false);
}

// Open the app: signed out when it sends back to the Log in page.
async function openCheckPage(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto(CHECK_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  return signedOutOnPage(ctx, 4000);
}

async function act(ctx: ActionContext, instruction: string): Promise<void> {
  const result = await ctx.ai.act(instruction);
  if (!result.success) throw new Error(`Sign out of Spendesk: ${result.message}`);
}

// Open the user menu, then click Log out.
async function signOutOfSpendesk(ctx: ActionContext): Promise<void> {
  const logout = ctx.page.getByRole("menuitem", { name: /^(log ?out|sign ?out|se déconnecter|déconnexion)$/i })
    .or(ctx.page.getByRole("button", { name: /^(log ?out|sign ?out|se déconnecter|déconnexion)$/i }))
    .or(ctx.page.getByRole("link", { name: /^(log ?out|sign ?out|se déconnecter|déconnexion)$/i }))
    .first();
  if (!(await logout.isVisible().catch(() => false))) {
    await act(ctx, "Click the user's name or avatar in the navigation to open the user menu.");
  }
  if (await logout.waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false)) {
    await logout.click({ timeout: 5000 });
  } else {
    await act(ctx, "Click Log out in the user menu.");
  }
}

export default async function signOut(ctx: ActionContext): Promise<Result> {
  try {
    ctx.step("Check the Spendesk session");
    if (await openCheckPage(ctx)) return { success: true };
    if (!isAppUrl(ctx.page.url())) return { success: false, error: `Check the Spendesk session: unexpected page ${new URL(ctx.page.url()).pathname}.` };

    ctx.step("Sign out of Spendesk");
    await signOutOfSpendesk(ctx);

    ctx.step("Verify sign-out");
    if (await signedOutOnPage(ctx, 10000)) return { success: true };
    if (await openCheckPage(ctx)) return { success: true };
    return { success: false, error: "Verify sign-out: the Spendesk app is still open." };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}
