import type { ActionContext } from "./sdk";

const check_url = "https://riders.uber.com/trips";
const login_url = "https://auth.uber.com/v2/?next_url=https%3A%2F%2Friders.uber.com%2Ftrips";

const CHALLENGE = 'iframe[src*="arkoselabs"]:visible, iframe[src*="funcaptcha"]:visible, iframe[src*="hcaptcha"]:visible, iframe[src*="recaptcha"]:visible, iframe[src*="challenges.cloudflare.com"]:visible';
const CODE_FIELD = 'input[id^="EMAIL_OTP_CODE"]:visible';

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

type Screen = { state: "code" | "totp" | "choose" | "password" | "challenge" | "signed_in" | "other"; description: string };

async function screen(ctx: ActionContext): Promise<Screen> {
  if (is_signed_in_url(ctx.page.url())) return { state: "signed_in", description: "The rider page is open." };
  if (await visible(ctx, CHALLENGE, 500)) return { state: "challenge", description: "A captcha is shown." };
  if (await visible(ctx, CODE_FIELD, 500)) return { state: "code", description: "The code fields are shown." };
  if (await visible(ctx, TOTP_FIELD, 500)) return { state: "totp", description: "The Authenticator code fields are shown." };
  if (await visible(ctx, 'input#PASSWORD:visible, input[autocomplete="current-password"]:visible', 500)) return { state: "password", description: "The password field is shown." };
  return ctx.ai.extract<Screen>(
    "Classify this Uber sign-in screen: code if it asks for a code sent by e-mail; totp if it asks for a code from an authenticator or security app; choose if it asks how to receive a code (e.g. by SMS or by e-mail) or offers other ways to sign in; password if it asks for a password; challenge if a person must solve a captcha, a puzzle or confirm an identity check; signed_in if the account is signed in; other otherwise. Describe the screen briefly without personal information.",
    {
      type: "object",
      properties: {
        state: { type: "string", enum: ["code", "totp", "choose", "password", "challenge", "signed_in", "other"] },
        description: { type: "string" },
      },
      required: ["state", "description"],
    },
  );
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

// Open the Uber sign-in page, type the email address and continue: Uber e-mails a 4-digit code.
async function enter_email(ctx: ActionContext): Promise<void> {
  await ctx.page.goto(login_url, { waitUntil: "domcontentloaded", timeout: 30000 });
  if (is_signed_in_url(ctx.page.url())) return;
  const field = ctx.page.locator('#PHONE_NUMBER_or_EMAIL_ADDRESS, input[name="email"], input[type="email"], input[autocomplete="username"]').first();
  if (await field.waitFor({ state: "visible", timeout: 15000 }).then(() => true, () => false)) {
    await field.fill(await ctx.input("uber_email"));
    await field.press("Enter");
  } else {
    const typed = await ctx.ai.act("Type %uber_email% in the phone number or email field.");
    if (!typed.success) throw new Error(`Enter the email address: ${typed.message}`);
    const next = await ctx.ai.act("Click Continue.");
    if (!next.success) throw new Error(`Enter the email address: ${next.message}`);
  }
}

// Type the code of the latest e-mail (read when the code fields show, so it is the new one).
async function type_code(ctx: ActionContext): Promise<void> {
  const code = (await ctx.input("uber_code")).replace(/\D/g, "");
  if (!code) throw new Error("Enter the e-mailed code: the latest e-mail has no code");
  const first = ctx.page.locator(`${CODE_FIELD}, input[autocomplete="one-time-code"]:visible, input[inputmode="numeric"]:not([id^="TOTP-"]):visible`).first();
  await first.click();
  await ctx.page.keyboard.type(code, { delay: 80 });
  await ctx.page.waitForTimeout(3000);
  if (await visible(ctx, CODE_FIELD, 500)) {
    const next = ctx.page.getByRole("button", { name: /^(Suivant|Next|Continuer|Continue|Vérifier|Verify)$/i }).first();
    if (await next.isVisible().catch(() => false)) await next.click();
  }
}

// On the password screen: More options, then Email address: Uber e-mails a code instead.
async function email_code_instead(ctx: ActionContext): Promise<void> {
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

// Go through Uber's screens until the rider page opens: the code, a captcha (a person), a choice of method.
async function finish_sign_in(ctx: ActionContext): Promise<void> {
  let typed = false;
  let asked = false;
  let switched = false;
  const end = Date.now() + 120000;
  while (Date.now() < end) {
    await ctx.page.waitForTimeout(1500);
    const s = await screen(ctx);
    if (s.state === "signed_in") return;
    if (await uber_two_step(ctx)) continue;
    if (s.state === "code") {
      if (typed) throw new Error(`Enter the e-mailed code: Uber did not accept it (${s.description})`);
      ctx.step("Enter the e-mailed code");
      await type_code(ctx);
      typed = true;
    } else if (s.state === "challenge") {
      if (asked) throw new Error(`Pass Uber's check: it is still shown (${s.description})`);
      ctx.step("Pass Uber's check if shown");
      await ctx.human("Solve the check Uber shows on its sign-in page, then resume.");
      asked = true;
    } else if (s.state === "choose") {
      const r = await ctx.ai.act("Choose to receive the code by e-mail (or the option to sign in with an e-mailed code).");
      if (!r.success) throw new Error(`Enter the e-mailed code: ${r.message}`);
    } else if (s.state === "password") {
      if (switched) throw new Error("Uber still asks for a password: this connector signs in with the e-mailed code only");
      ctx.step("Get a code by e-mail instead of the password");
      await email_code_instead(ctx);
      switched = true;
    }
  }
  throw new Error("Sign in to Uber: the rider page did not open");
}

// Open the trips page and verify the resulting session.
async function open_trips(ctx: ActionContext): Promise<void> {
  if (await isSignedIn(ctx)) return;
  throw new Error("Open the trips page: Uber is still showing a sign-in screen.");
}

export default async function signIn(ctx: ActionContext): Promise<void> {
  if (await isSignedIn(ctx)) return;

  ctx.step("Enter the email address");
  await enter_email(ctx);
  await finish_sign_in(ctx);
  ctx.step("Open the trips page");
  await open_trips(ctx);
}
