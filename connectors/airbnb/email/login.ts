import type { ActionContext } from "./sdk";

const CHECK_URL = "https://www.airbnb.com/account-settings";
const LOGIN_URL = "https://www.airbnb.com/login";
const IDENTIFIER = '#phone-or-email:visible, input[inputmode="email"]:visible, input[type="email"]:visible, input[name="user[email]"]:visible';
const PASSWORD = 'input[type="password"]:visible';
const CODE = '#otp-code-input:visible, input[autocomplete="one-time-code"]:visible';
const CHALLENGE = 'iframe[src*="captcha"]:visible, iframe[src*="arkoselabs"]:visible, iframe[src*="funcaptcha"]:visible, iframe[src*="challenges.cloudflare.com"]:visible';
const SIGN_IN_FIELDS = `${IDENTIFIER}, ${PASSWORD}, ${CODE}`;

function isAirbnb(url: URL): boolean {
  return /(^|\.)airbnb\.[a-z.]+$/i.test(url.hostname);
}

function isLoginUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return isAirbnb(url) && /^\/(login|signup_login|authenticate)(?:\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}

function isAccountUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return isAirbnb(url) && /^\/account-settings(?:\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}

async function visible(ctx: ActionContext, selector: string, timeout = 2000): Promise<boolean> {
  return ctx.page.locator(selector).first().waitFor({ state: "visible", timeout }).then(() => true, () => false);
}

export async function isSignedIn(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto(CHECK_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  // Signed out, Airbnb redirects to /login (server or client side).
  await ctx.page.waitForURL(url => isLoginUrl(url.toString()), { timeout: 3000 }).catch(() => {});
  if (!isAccountUrl(ctx.page.url())) return false;
  return !(await visible(ctx, SIGN_IN_FIELDS, 1000));
}

// The cookie banner: only the necessary cookies.
async function dismissCookies(ctx: ActionContext): Promise<void> {
  const button = ctx.page.getByRole("button", { name: /only necessary|cookies nécessaires|nécessaires uniquement/i }).first();
  if (await button.isVisible().catch(() => false)) await button.click({ timeout: 5000 }).catch(() => {});
}

async function act(ctx: ActionContext, instruction: string, step: string): Promise<void> {
  const result = await ctx.ai.act(instruction);
  if (!result.success) throw new Error(`${step}: ${result.message}`);
}

async function submit(ctx: ActionContext, field: string): Promise<void> {
  const button = ctx.page.locator('[role="dialog"] button[type="submit"]:visible, main button[type="submit"]:visible, form button[type="submit"]:visible').first();
  if (await button.isVisible().catch(() => false)) await button.click({ timeout: 5000 });
  else await ctx.page.locator(field).first().press("Enter");
}

// What the sign-in shows after a submit: a password, a code, a challenge, or the account.
async function nextScreen(ctx: ActionContext, timeout = 15000): Promise<"password" | "code" | "challenge" | "done" | "other"> {
  await Promise.race([
    ctx.page.locator(`${PASSWORD}, ${CODE}, ${CHALLENGE}`).first().waitFor({ state: "visible", timeout }).catch(() => {}),
    ctx.page.waitForURL(url => !isLoginUrl(url.toString()), { timeout }).catch(() => {}),
  ]);
  if (await visible(ctx, PASSWORD, 300)) return "password";
  if (await visible(ctx, CODE, 300)) return "code";
  if (await visible(ctx, CHALLENGE, 300)) return "challenge";
  if (!isLoginUrl(ctx.page.url())) return "done";
  return "other";
}

// Open the Airbnb Log in page, with only the necessary cookies.
async function openLoginPage(ctx: ActionContext): Promise<void> {
  await ctx.page.goto(LOGIN_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  await dismissCookies(ctx);
}

// Airbnb's "Welcome back" screen (an account it remembers, a Log in button and "Not you?"). True
// when it logged in as this account; false otherwise (then the email field shows).
async function rememberedAccount(ctx: ActionContext): Promise<boolean> {
  const notYou = ctx.page.getByRole("button", { name: /not you|ce n.est pas vous/i }).first();
  if (!(await notYou.isVisible().catch(() => false))) return false;
  const email = (await ctx.input("airbnb_email")).trim().toLowerCase();
  const text = ((await ctx.page.locator("main").first().innerText().catch(() => "")) || "").toLowerCase();
  if (text.includes(email)) {
    const login = ctx.page.locator('main button[data-variant="brand"]:visible').first();
    if (await login.isVisible().catch(() => false)) {
      await login.click();
      return true;
    }
  }
  await notYou.click();
  await visible(ctx, IDENTIFIER, 10000);
  return false;
}

// Type the email address in "Phone number or email" and continue.
async function enterEmail(ctx: ActionContext): Promise<void> {
  const step = "Enter the email address";
  const shown = await visible(ctx, IDENTIFIER, 10000);
  // "Welcome back" (a remembered account): Log in when it is this account, else "Not you?".
  if (!shown && await rememberedAccount(ctx)) return;
  // Older pages default to a phone number: switch to the email.
  const emailOption = ctx.page.getByRole("button", { name: /continue with email|continuer avec (une adresse )?e-?mail/i }).first();
  if (!(await visible(ctx, IDENTIFIER, 500)) && await emailOption.isVisible().catch(() => false)) await emailOption.click();
  const field = ctx.page.locator(IDENTIFIER).first();
  if (await field.isVisible().catch(() => false)) {
    await field.fill(await ctx.input("airbnb_email"));
    await submit(ctx, IDENTIFIER);
  } else {
    await act(ctx, "Type %airbnb_email% in the Phone number or email field.", step);
    await act(ctx, "Click Continue.", step);
  }
}

// The password, when Airbnb asks for it.
async function enterPassword(ctx: ActionContext): Promise<void> {
  await ctx.page.locator(PASSWORD).first().fill(await ctx.input("airbnb_password"));
  await submit(ctx, PASSWORD);
}

// The code Airbnb e-mails (%airbnb_code%, e.g. a Dynamic Vault reading the mailbox), else a person.
async function enterCode(ctx: ActionContext): Promise<void> {
  // Let the e-mail arrive before the first read. A Dynamic Vault keeps its output a minute: a
  // read before the e-mail came gives an older code, so read again only once that minute is over.
  let wait = 15000;
  let previous = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    await ctx.page.waitForTimeout(wait);
    wait = 65000;
    if (!(await visible(ctx, CODE, 500))) return;
    const readAt = Date.now();
    let code = "";
    try {
      code = (await ctx.input("airbnb_code")).replace(/\D/g, "");
    } catch {
      code = "";
    }
    // No code (the e-mail not there yet, or no airbnb_code), or the same one: read again later.
    if (code.length !== 6 || code === previous) {
      wait = Math.max(5000, 65000 - (Date.now() - readAt));
      continue;
    }
    previous = code;
    const field = ctx.page.locator(CODE).first();
    await field.fill("");
    await field.pressSequentially(code, { delay: 60 });
    // The code form has no button: Enter submits it.
    await field.press("Enter");
    // Accepted, the code field goes (the account, or the next screen, opens).
    const gone = await ctx.page.locator(CODE).first().waitFor({ state: "hidden", timeout: 15000 }).then(() => true, () => false);
    if (gone) return;
    wait = Math.max(5000, 65000 - (Date.now() - readAt));
  }
  await ctx.human("Type the code Airbnb sent (by e-mail or SMS) in the code field, then resume.");
}

// Go through the screens Airbnb shows until the account opens.
async function completeSignIn(ctx: ActionContext): Promise<void> {
  let last = "";
  for (let i = 0; i < 6; i++) {
    const screen = await nextScreen(ctx);
    if (screen === "done") return;
    if (screen === "password" && last === "password") {
      const error = await ctx.page.locator('[role="alert"]:visible, [id*="error" i]:visible').first().textContent({ timeout: 1000 }).catch(() => null);
      throw new Error(`Enter the password: Airbnb did not accept it${error ? ` (${error.trim()})` : ""}.`);
    }
    last = screen;
    if (screen === "password") {
      ctx.step("Enter the password");
      await enterPassword(ctx);
    } else if (screen === "code") {
      ctx.step("Enter the e-mailed code");
      await enterCode(ctx);
    } else {
      ctx.step("Confirm it's you if asked");
      await ctx.human("Complete Airbnb's check in the browser (a captcha, or a code it sent), then resume.");
    }
  }
}

export default async function signIn(ctx: ActionContext): Promise<void> {
  if (await isSignedIn(ctx)) return;

  ctx.step("Open the Log in page");
  await openLoginPage(ctx);
  ctx.step("Enter the email address");
  await enterEmail(ctx);
  await completeSignIn(ctx);

  ctx.step("Open the account");
  if (!(await isSignedIn(ctx))) throw new Error("Open the account: Airbnb still shows its Log in page.");
}
