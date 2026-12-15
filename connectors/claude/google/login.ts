import type { ActionContext } from "./sdk";

const check_url = "https://claude.ai/new";
const login_url = "https://claude.ai/login";

function is_claude_session_url(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname === "claude.ai" &&
      !/^\/(?:login|signin|sign-in|auth)(?:\/|$)/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

async function visible(ctx: ActionContext, selector: string, timeout = 2000): Promise<boolean> {
  return ctx.page.locator(selector).first().waitFor({ state: "visible", timeout })
    .then(() => true, () => false);
}

async function session_active_on_page(ctx: ActionContext): Promise<boolean> {
  if (!is_claude_session_url(ctx.page.url())) return false;

  // Allow a client-side redirect or an authentication field to appear.
  await visible(ctx, '[contenteditable="true"]:visible, textarea:visible, input[type="email"]:visible, input[type="password"]:visible, [autocomplete="one-time-code"]:visible', 3000);
  if (!is_claude_session_url(ctx.page.url())) return false;

  return !(await visible(ctx, 'input[type="email"]:visible, input[type="password"]:visible, [autocomplete="username"]:visible, [autocomplete="current-password"]:visible, [autocomplete="one-time-code"]:visible', 500));
}

export async function isSignedIn(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto(check_url, { waitUntil: "domcontentloaded", timeout: 30000 });
  return session_active_on_page(ctx);
}

const CHALLENGE = 'iframe[src*="hcaptcha"]:visible, iframe[src*="recaptcha"]:visible, iframe[src*="challenges.cloudflare.com"]:visible';

// Open Claude's login page and continue through its Google sign-in option.
async function continue_with_google(ctx: ActionContext): Promise<void> {
  await ctx.page.goto(login_url, { waitUntil: "domcontentloaded", timeout: 30000 });
  const google_link = ctx.page.locator('a[href*="accounts.google.com"]:visible').first();
  if (await google_link.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) {
    await google_link.click();
  } else {
    const result = await ctx.ai.act("Click the Continue with Google button.");
    if (!result.success) throw new Error(`Continue with Google: ${result.message}`);
  }
}

// Sign in on the Google page with the Google SSO connector, its account confirmation included.
async function sign_in_with_google(ctx: ActionContext): Promise<void> {
  await ctx.sso("google");
}

// Back on Claude: pass the hCaptcha when one shows (a person), until the session opens.
async function back_on_claude(ctx: ActionContext): Promise<void> {
  const end = Date.now() + 30000;
  let asked = false;
  while (Date.now() < end) {
    if (is_claude_session_url(ctx.page.url()) && await session_active_on_page(ctx)) return;
    if (!asked && await visible(ctx, CHALLENGE, 500)) {
      asked = true;
      await ctx.human("Solve the hCaptcha shown on the Claude.ai login page, then resume.");
      continue;
    }
    await ctx.page.waitForTimeout(1000);
  }
}

// Open the new chat page and verify the resulting session.
async function open_new_chat(ctx: ActionContext): Promise<void> {
  await ctx.page.goto(check_url, { waitUntil: "domcontentloaded", timeout: 30000 });
  if (await session_active_on_page(ctx)) return;
  throw new Error("Open the new chat page: Claude is still showing a sign-in screen.");
}

export default async function signIn(ctx: ActionContext): Promise<void> {
  if (await isSignedIn(ctx)) return;

  ctx.step("Continue with Google");
  await continue_with_google(ctx);
  ctx.step("Sign in with Google");
  await sign_in_with_google(ctx);
  ctx.step("Pass the hCaptcha if shown");
  await back_on_claude(ctx);
  ctx.step("Open the new chat page");
  await open_new_chat(ctx);
}
