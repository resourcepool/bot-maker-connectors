import type { ActionContext } from "./sdk";

type Screen = {
  state: "sign_in" | "signed_out" | "challenge" | "other";
  description: string;
};

function isSignInUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return /(^|\.)(login|signin|auth)\./i.test(url.hostname) ||
      /\/(login|log-in|signin|sign-in|signup|sign-up)(?:\/|$)/i.test(url.pathname) ||
      /\/auth\/(login|signin|sign-in|authorize)(?:\/|$)/i.test(url.pathname);
  } catch {
    return false;
  }
}

async function inspectScreen(ctx: ActionContext): Promise<Screen> {
  if (isSignInUrl(ctx.page.url())) {
    return { state: "sign_in", description: "The browser is on a sign-in page." };
  }

  const signInInput = ctx.page.locator(
    'input[type="email"]:visible, input[type="password"]:visible, input[autocomplete="username"]:visible, input[autocomplete="current-password"]:visible, input[autocomplete="one-time-code"]:visible, input[name="email"]:visible, input[name="password"]:visible, input[name="code"]:visible'
  ).first();
  if (await signInInput.isVisible().catch(() => false)) {
    return { state: "sign_in", description: "A sign-in field is visible." };
  }

  return await ctx.ai.extract<Screen>(
    "Classify the current page as sign_in if it is a sign-in screen, signed_out if it explicitly says the user has signed out, challenge if a person must complete a CAPTCHA or identity check, or other otherwise. Briefly describe the visible page without including personal information.",
    {
      type: "object",
      properties: {
        state: { type: "string", enum: ["sign_in", "signed_out", "challenge", "other"] },
        description: { type: "string" }
      },
      required: ["state", "description"]
    }
  );
}

async function checkScreen(ctx: ActionContext): Promise<Screen> {
  let screen = await inspectScreen(ctx);
  if (screen.state === "challenge") {
    await ctx.human("Complete the CAPTCHA or identity check in the browser.");
    screen = await inspectScreen(ctx);
    if (screen.state === "challenge") {
      throw new Error("Check session: the identity check is still displayed.");
    }
  }
  return screen;
}

async function waitForSignIn(ctx: ActionContext, timeout: number): Promise<void> {
  const signInInput = ctx.page.locator(
    'input[type="email"]:visible, input[type="password"]:visible, input[autocomplete="username"]:visible, input[autocomplete="current-password"]:visible, input[autocomplete="one-time-code"]:visible, input[name="email"]:visible, input[name="password"]:visible, input[name="code"]:visible'
  ).first();
  await Promise.race([
    ctx.page.waitForURL(url => isSignInUrl(url.toString()), { timeout }).catch(() => {}),
    signInInput.waitFor({ state: "visible", timeout }).catch(() => {})
  ]);
}

// Open the session check page and identify its current screen.
async function openCheckPage(ctx: ActionContext): Promise<Screen> {
  await ctx.page.goto("https://claude.ai/new", { waitUntil: "domcontentloaded", timeout: 30000 });
  await waitForSignIn(ctx, 2000);
  return await checkScreen(ctx);
}

// Open the account menu and select Log out.
async function signOutOfClaude(ctx: ActionContext): Promise<void> {
  const menu = await ctx.ai.act("Click the account name at the bottom left to open the account menu.");
  if (!menu.success) throw new Error(`Sign out of Claude.ai: could not open the account menu: ${menu.message}`);

  const logout = await ctx.ai.act("Click Log out in the account menu.");
  if (!logout.success) throw new Error(`Sign out of Claude.ai: could not click Log out: ${logout.message}`);
}

// Verify the resulting page, falling back to the session check page when needed.
async function verifySignOut(ctx: ActionContext): Promise<{ success: boolean; error?: string }> {
  await waitForSignIn(ctx, 5000);
  const result = await checkScreen(ctx);
  if (result.state === "sign_in" || result.state === "signed_out") return { success: true };

  const check = await openCheckPage(ctx);
  if (check.state === "sign_in") return { success: true };
  return { success: false, error: `Sign-out could not be verified. ${check.description}` };
}

export default async function signOut(ctx: ActionContext): Promise<{ success: boolean; error?: string }> {
  ctx.step("Check the Claude.ai session");
  const initial = await openCheckPage(ctx);
  if (initial.state === "sign_in") return { success: true };

  ctx.step("Sign out of Claude.ai");
  await signOutOfClaude(ctx);

  ctx.step("Verify sign-out");
  return await verifySignOut(ctx);
}
