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

const TOTP_FIELD = 'input[id^="TOTP-"]:visible';
const PASSKEY_FAILED_BACK = '#form-action-modal-back-btn:visible';

// Uber's two-step verification: a passkey it could not use is dismissed, then the account's
// Authenticator code (%uber_otp%) is typed in the 6 code fields. True when it did something.
async function uber_two_step(ctx: ActionContext): Promise<boolean> {
  const back = ctx.page.locator(PASSKEY_FAILED_BACK).first();
  if (await back.isVisible().catch(() => false)) {
    await back.click();
    await ctx.page.waitForTimeout(1000);
    return true;
  }
  if (!(await visible(ctx, TOTP_FIELD, 500))) return false;
  ctx.step("Enter Uber's Authenticator code");
  let code = "";
  try {
    code = (await ctx.input("uber_otp")).replace(/\D/g, "");
  } catch {
    code = "";
  }
  if (!code) {
    await ctx.human("Type the Authenticator code of the Uber account in the code fields, then resume.");
    return true;
  }
  await ctx.page.locator(TOTP_FIELD).first().click();
  await ctx.page.keyboard.type(code, { delay: 80 });
  await ctx.page.waitForTimeout(2000);
  const next = ctx.page.locator("#forward-button:visible").first();
  if (await visible(ctx, TOTP_FIELD, 500) && await next.isVisible().catch(() => false)) await next.click();
  await ctx.page.waitForTimeout(3000);
  if (await visible(ctx, TOTP_FIELD, 500)) throw new Error("Enter Uber's Authenticator code: Uber did not accept it");
  return true;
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

const EMAIL_CODE_FIELD = 'input[id^="EMAIL_OTP_CODE"]:visible, input[autocomplete="one-time-code"]:visible, input[inputmode="numeric"]:not([id^="TOTP-"]):visible';
const PASSWORD_FIELD = 'input#PASSWORD:visible, input[autocomplete="current-password"]:visible';

// On Uber's password screen: More options, then Email address: Uber e-mails a code instead.
async function email_code_instead(ctx: ActionContext): Promise<void> {
  ctx.step("Get a code by e-mail instead of the password");
  const more = ctx.page.locator("#alt-action-help-v2").first();
  if (await more.isVisible().catch(() => false)) await more.click();
  else {
    const r = await ctx.ai.act("Click More options (Plus d'options).");
    if (!r.success) throw new Error(`Get a code by e-mail: ${r.message}`);
  }
  const email = ctx.page.locator("#alt-more-options-modal-email").first();
  if (await email.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) await email.click();
  else {
    const r = await ctx.ai.act("Choose Email address (Adresse e-mail) as the other way to verify.");
    if (!r.success) throw new Error(`Get a code by e-mail: ${r.message}`);
  }
  await ctx.page.waitForTimeout(2000);
}

// Type the code Uber e-mailed (%uber_code%, read once the code fields show, so it is the new e-mail's).
async function type_email_code(ctx: ActionContext): Promise<void> {
  ctx.step("Enter the e-mailed code");
  const code = (await ctx.input("uber_code")).replace(/\D/g, "");
  if (!code) throw new Error("Enter the e-mailed code: the latest e-mail has no code");
  await ctx.page.locator(EMAIL_CODE_FIELD).first().click();
  await ctx.page.keyboard.type(code, { delay: 80 });
  await ctx.page.waitForTimeout(3000);
  if (await visible(ctx, EMAIL_CODE_FIELD, 500)) {
    const next = ctx.page.locator("#forward-button:visible").first();
    if (await next.isVisible().catch(() => false)) await next.click();
  }
}

// Back on Uber: wait for the rider page; a captcha or an extra check is passed by a person.
async function back_on_uber(ctx: ActionContext): Promise<void> {
  // Long enough for the e-mailed code: its Dynamic Vault may sign in to the mailbox first.
  const end = Date.now() + 240000;
  let asked = false;
  let switched = false;
  let typed = false;
  while (Date.now() < end) {
    if (is_signed_in_url(ctx.page.url())) return;
    if (await uber_two_step(ctx)) continue;
    if (await visible(ctx, PASSWORD_FIELD, 500)) {
      if (switched) throw new Error("Uber still asks for a password: this connector never types one");
      await email_code_instead(ctx);
      switched = true;
      continue;
    }
    if (switched && await visible(ctx, EMAIL_CODE_FIELD, 500)) {
      if (typed) throw new Error("Enter the e-mailed code: Uber did not accept it");
      await type_email_code(ctx);
      typed = true;
      continue;
    }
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
