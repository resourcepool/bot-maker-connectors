import type { ActionContext } from "./sdk";

const check_url = "https://riders.uber.com/trips";
const login_url = "https://auth.uber.com/v2/?next_url=https%3A%2F%2Friders.uber.com%2Ftrips";

const CHALLENGE = 'iframe[src*="arkoselabs"]:visible, iframe[src*="funcaptcha"]:visible, iframe[src*="hcaptcha"]:visible, iframe[src*="recaptcha"]:visible, iframe[src*="challenges.cloudflare.com"]:visible';

function is_signed_in_url(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "riders.uber.com" || host === "m.uber.com";
  } catch {
    return false;
  }
}

async function visible(ctx: ActionContext, selector: string, timeout = 2000): Promise<boolean> {
  return ctx.page.locator(selector).first().waitFor({ state: "visible", timeout }).then(() => true, () => false);
}

// Signed out, the rider pages redirect to auth.uber.com.
async function session_active_on_page(ctx: ActionContext): Promise<boolean> {
  await ctx.page.waitForLoadState("domcontentloaded").catch(() => {});
  await ctx.page.waitForTimeout(2000);
  return is_signed_in_url(ctx.page.url());
}

export async function isSignedIn(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto(check_url, { waitUntil: "domcontentloaded", timeout: 30000 });
  return session_active_on_page(ctx);
}

// Open the Uber sign-in page and click Continue with Google (it opens Google in a popup).
async function continue_with_google(ctx: ActionContext): Promise<void> {
  await ctx.page.goto(login_url, { waitUntil: "domcontentloaded", timeout: 30000 });
  const button = ctx.page.getByRole("button", { name: /(Continuer|Continue) (avec|with) Google/i }).first();
  if (await button.waitFor({ state: "visible", timeout: 15000 }).then(() => true, () => false)) {
    await button.click();
  } else {
    const result = await ctx.ai.act("Click the Continue with Google button.");
    if (!result.success) throw new Error(`Continue with Google: ${result.message}`);
  }
}

// Sign in on the Google page with the Google SSO connector, its account confirmation included.
async function sign_in_with_google(ctx: ActionContext): Promise<void> {
  await ctx.sso("google");
}

// Back on Uber: wait for the rider page; a captcha or an extra check is passed by a person.
async function back_on_uber(ctx: ActionContext): Promise<void> {
  const end = Date.now() + 60000;
  let asked = false;
  while (Date.now() < end) {
    if (is_signed_in_url(ctx.page.url())) return;
    if (!asked && await visible(ctx, CHALLENGE, 500)) {
      asked = true;
      await ctx.human("Solve the check Uber shows on its sign-in page, then resume.");
      continue;
    }
    await ctx.page.waitForTimeout(1000);
  }
}

// Open the trips page and verify the resulting session.
async function open_trips(ctx: ActionContext): Promise<void> {
  if (await isSignedIn(ctx)) return;
  throw new Error("Open the trips page: Uber is still showing a sign-in screen.");
}

export default async function signIn(ctx: ActionContext): Promise<void> {
  if (await isSignedIn(ctx)) return;

  ctx.step("Continue with Google");
  await continue_with_google(ctx);
  ctx.step("Sign in with Google");
  await sign_in_with_google(ctx);
  ctx.step("Pass Uber's check if shown");
  await back_on_uber(ctx);
  ctx.step("Open the trips page");
  await open_trips(ctx);
}
