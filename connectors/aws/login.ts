import type { ActionContext } from "./sdk";

const CHECK_URL = "https://console.aws.amazon.com/console/home";
const EMAIL = '#resolving_input:visible, input[name="resolvingInput"]:visible, input[type="email"]:visible';
const PASSWORD = '#password:visible, input[name="password"]:visible, input[type="password"]:visible';
const MFA = '#mfaCode:visible, #mfacode:visible, input[name="mfaCode"]:visible, input[name="mfacode"]:visible, input[autocomplete="one-time-code"]:visible';
// AWS security check: the image captcha (captchaGuess), or "Making sure it's you" (Verify, AWS WAF).
const CAPTCHA = '#captchaGuess:visible, input[name="captchaGuess"]:visible, img[alt*="captcha" i]:visible, iframe[src*="captcha"]:visible, iframe[src*="threat-mitigation"]:visible, iframe#core-container:visible';

type Screen = "email" | "password" | "mfa" | "captcha" | "console" | "other";

function isSignIn(value: string): boolean {
  try {
    return /(^|\.)signin\.aws\.amazon\.com$/.test(new URL(value).hostname);
  } catch {
    return false;
  }
}

function isConsole(value: string): boolean {
  try {
    const url = new URL(value);
    return /(^|\.)console\.aws\.amazon\.com$/.test(url.hostname) && !/^\/(signin|oauth)/.test(url.pathname);
  } catch {
    return false;
  }
}

async function visible(ctx: ActionContext, selector: string, timeout = 2000): Promise<boolean> {
  return ctx.page.locator(selector).first().waitFor({ state: "visible", timeout }).then(() => true, () => false);
}

export async function isSignedIn(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto(CHECK_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  // Signed out, the console sends to signin.aws.amazon.com.
  await ctx.page.waitForURL(url => isSignIn(url.toString()), { timeout: 5000 }).catch(() => {});
  return isConsole(ctx.page.url());
}

async function screen(ctx: ActionContext, timeout = 15000): Promise<Screen> {
  await Promise.race([
    ctx.page.locator(`${EMAIL}, ${PASSWORD}, ${MFA}, ${CAPTCHA}`).first().waitFor({ state: "visible", timeout }).catch(() => {}),
    ctx.page.waitForURL(url => isConsole(url.toString()), { timeout }).catch(() => {}),
  ]);
  if (isConsole(ctx.page.url())) return "console";
  if (await visible(ctx, CAPTCHA, 300)) return "captcha";
  if (await ctx.page.getByText(/making sure it.?s you|security check/i).first().isVisible().catch(() => false)) return "captcha";
  if (await visible(ctx, MFA, 300)) return "mfa";
  if (await visible(ctx, PASSWORD, 300)) return "password";
  if (await visible(ctx, EMAIL, 300)) return "email";
  return "other";
}

// After a submit, the field goes (the next screen loads); it stays when the step is refused.
async function waitGone(ctx: ActionContext, selector: string): Promise<void> {
  await ctx.page.locator(selector).first().waitFor({ state: "hidden", timeout: 15000 }).catch(() => {});
}

async function act(ctx: ActionContext, instruction: string, step: string): Promise<void> {
  const result = await ctx.ai.act(instruction);
  if (!result.success) throw new Error(`${step}: ${result.message}`);
}

async function submit(ctx: ActionContext, field: string, names: RegExp): Promise<void> {
  const button = ctx.page.getByRole("button", { name: names }).first();
  if (await button.isVisible().catch(() => false)) await button.click({ timeout: 5000 });
  else await ctx.page.locator(field).first().press("Enter");
}

// The error AWS shows on its sign-in page, if any.
async function signInError(ctx: ActionContext): Promise<string> {
  const alert = ctx.page.locator('[role="alert"]:visible, .awsui-alert:visible, [data-testid*="error" i]:visible').first();
  return ((await alert.textContent({ timeout: 1000 }).catch(() => "")) || "").trim().slice(0, 200);
}

// Open the console's sign-in and pick the root user (the account's email address).
async function openSignIn(ctx: ActionContext): Promise<void> {
  await ctx.page.goto(CHECK_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  await ctx.page.waitForURL(url => isSignIn(url.toString()) || isConsole(url.toString()), { timeout: 15000 }).catch(() => {});
  if (isConsole(ctx.page.url())) return;
  // The IAM user form first: "Sign in using root user email".
  const root = ctx.page.locator("#root_account_signin:visible").first();
  if (await root.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) await root.click();
  const radio = ctx.page.locator("#root_user_radio_button");
  if (await radio.isVisible().catch(() => false)) await radio.check({ force: true }).catch(() => {});
}

// Type the root user email address, then Next.
async function enterEmail(ctx: ActionContext): Promise<void> {
  const field = ctx.page.locator(EMAIL).first();
  if (await field.waitFor({ state: "visible", timeout: 10000 }).then(() => true, () => false)) {
    await field.fill(await ctx.input("aws_email"));
    await submit(ctx, EMAIL, /^(next|suivant)$/i);
    await waitGone(ctx, EMAIL);
  } else {
    await act(ctx, "Select Root user, type %aws_email% in the Root user email address field, then click Next.", "Enter the root user email");
  }
}

async function enterPassword(ctx: ActionContext): Promise<void> {
  await ctx.page.locator(PASSWORD).first().fill(await ctx.input("aws_password"));
  await submit(ctx, PASSWORD, /^(sign in|se connecter|connexion)$/i);
  await waitGone(ctx, PASSWORD);
}

// The authenticator app code (%aws_otp%, e.g. a one-time password field of 1Password), else a person.
async function enterMfa(ctx: ActionContext): Promise<void> {
  let code = "";
  try {
    code = (await ctx.input("aws_otp")).replace(/\D/g, "");
  } catch {
    code = "";
  }
  if (code.length !== 6) {
    await ctx.human("Type the MFA code of the AWS root user in the browser, then resume.");
    return;
  }
  const field = ctx.page.locator(MFA).first();
  await field.fill(code);
  await submit(ctx, MFA, /^(submit|confirm|sign in|envoyer|confirmer|se connecter)$/i);
  await waitGone(ctx, MFA);
}

export default async function signIn(ctx: ActionContext): Promise<void> {
  if (await isSignedIn(ctx)) return;

  ctx.step("Open the AWS sign-in");
  await openSignIn(ctx);

  const done = new Set<Screen>();
  for (let i = 0; i < 8; i++) {
    const current = await screen(ctx);
    if (current === "console") break;
    if (done.has(current) && current !== "captcha") {
      const error = await signInError(ctx);
      throw new Error(`AWS sign-in: still on the ${current} step${error ? ` (${error})` : ""}.`);
    }
    done.add(current);
    if (current === "email") {
      ctx.step("Enter the root user email");
      await enterEmail(ctx);
    } else if (current === "password") {
      ctx.step("Enter the password");
      await enterPassword(ctx);
    } else if (current === "mfa") {
      ctx.step("Enter the MFA code");
      await enterMfa(ctx);
    } else if (current === "captcha") {
      ctx.step("Pass the security check");
      await ctx.human("Complete AWS's security check (Verify, then the puzzle or the characters of the image) in the browser, then resume.");
      done.delete("email");
      done.delete("password");
    } else {
      const error = await signInError(ctx);
      throw new Error(`AWS sign-in: unexpected page${error ? ` (${error})` : ""}.`);
    }
  }

  ctx.step("Open the console");
  if (!(await isSignedIn(ctx))) throw new Error("Open the console: AWS still shows its sign-in page.");
}
