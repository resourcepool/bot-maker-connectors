import type { ActionContext } from "./sdk";

const CHECK_URL = "https://monidenum.fr/mon-espace/";
// MonIdenum's sign-in is a Keycloak page on oauth.monidenum.fr.
const EMAIL = '#email:visible, input[name="username"]:visible';
const PASSWORD = '#password:visible, input[name="password"]:visible';
const OTP = '#otp:visible, input[name="otp"]:visible, input[autocomplete="one-time-code"]:visible';
// Signed in, the header shows "Se déconnecter" (hidden with d-none when signed out).
const SIGNED_IN = '#btnDeconnecter:visible';
const COOKIES_DENY = '#tarteaucitronAllDenied2:visible';

type Screen = "email" | "password" | "otp" | "space" | "other";

function onSpace(value: string): boolean {
  try {
    const url = new URL(value);
    return url.hostname === "monidenum.fr" && url.pathname.startsWith("/mon-espace");
  } catch {
    return false;
  }
}

async function visible(ctx: ActionContext, selector: string, timeout = 2000): Promise<boolean> {
  return ctx.page.locator(selector).first().waitFor({ state: "visible", timeout }).then(() => true, () => false);
}

async function denyCookies(ctx: ActionContext): Promise<void> {
  const deny = ctx.page.locator(COOKIES_DENY).first();
  if (await deny.isVisible().catch(() => false)) await deny.click({ timeout: 3000 }).catch(() => {});
}

export async function isSignedIn(ctx: ActionContext): Promise<boolean> {
  // Signed out, Mon espace sends to /login, then to oauth.monidenum.fr.
  await ctx.page.goto(CHECK_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
  if (!onSpace(ctx.page.url())) return false;
  return visible(ctx, SIGNED_IN, 10000);
}

async function screen(ctx: ActionContext, timeout = 15000): Promise<Screen> {
  await Promise.race([
    ctx.page.locator(`${EMAIL}, ${PASSWORD}, ${OTP}`).first().waitFor({ state: "visible", timeout }).catch(() => {}),
    ctx.page.waitForURL(url => onSpace(url.toString()), { timeout }).catch(() => {}),
  ]);
  if (onSpace(ctx.page.url())) return "space";
  if (await visible(ctx, OTP, 300)) return "otp";
  if (await visible(ctx, EMAIL, 300)) return "email";
  if (await visible(ctx, PASSWORD, 300)) return "password";
  return "other";
}

// After a submit, the field goes (the next screen loads); it stays when the step is refused.
async function waitGone(ctx: ActionContext, selector: string): Promise<void> {
  await ctx.page.locator(selector).first().waitFor({ state: "hidden", timeout: 15000 }).catch(() => {});
}

// The error Keycloak shows on the sign-in page, if any.
async function signInError(ctx: ActionContext): Promise<string> {
  const alert = ctx.page.locator('.alert-error:visible, .alert-danger:visible, #input-error:visible, [role="alert"]:visible, .kc-feedback-text:visible').first();
  return ((await alert.textContent({ timeout: 1000 }).catch(() => "")) || "").replace(/\s+/g, " ").trim().slice(0, 200);
}

async function submit(ctx: ActionContext, field: string): Promise<void> {
  const button = ctx.page.locator('#btnConnexion:visible, form button[type="submit"]:visible, form input[type="submit"]:visible').first();
  if (await button.isVisible().catch(() => false)) await button.click({ timeout: 5000 });
  else await ctx.page.locator(field).first().press("Enter");
}

// The email and the password are on the same form, then Connexion.
async function enterCredentials(ctx: ActionContext): Promise<void> {
  await ctx.page.locator(EMAIL).first().fill(await ctx.input("monidenum_email"));
  const password = ctx.page.locator(PASSWORD).first();
  if (await password.isVisible().catch(() => false)) await password.fill(await ctx.input("monidenum_password"));
  await submit(ctx, EMAIL);
  await waitGone(ctx, EMAIL);
}

async function enterPassword(ctx: ActionContext): Promise<void> {
  await ctx.page.locator(PASSWORD).first().fill(await ctx.input("monidenum_password"));
  await submit(ctx, PASSWORD);
  await waitGone(ctx, PASSWORD);
}

// The authenticator app code (%monidenum_otp%, e.g. a one-time password field of 1Password), else a person.
async function enterOtp(ctx: ActionContext): Promise<void> {
  let code = "";
  try {
    code = (await ctx.input("monidenum_otp")).replace(/\D/g, "");
  } catch {
    code = "";
  }
  if (code.length !== 6) {
    await ctx.human("Type the 6-digit code of MonIdenum's authenticator app in the browser, then resume.");
    return;
  }
  await ctx.page.locator(OTP).first().fill(code);
  await submit(ctx, OTP);
  await waitGone(ctx, OTP);
}

export default async function signIn(ctx: ActionContext): Promise<void> {
  if (await isSignedIn(ctx)) return;

  ctx.step("Open the MonIdenum sign-in");
  if (!(await visible(ctx, `${EMAIL}, ${PASSWORD}, ${OTP}`, 10000))) {
    await ctx.page.goto("https://monidenum.fr/login", { waitUntil: "domcontentloaded", timeout: 30000 });
  }

  const done = new Set<Screen>();
  for (let i = 0; i < 6; i++) {
    const current = await screen(ctx);
    if (current === "space") break;
    if (done.has(current)) {
      const error = await signInError(ctx);
      throw new Error(`MonIdenum sign-in: still on the ${current} step${error ? ` (${error})` : ""}.`);
    }
    done.add(current);
    if (current === "email") {
      ctx.step("Enter the email address and the password");
      await enterCredentials(ctx);
    } else if (current === "password") {
      ctx.step("Enter the password");
      await enterPassword(ctx);
    } else if (current === "otp") {
      ctx.step("Enter the authenticator code");
      await enterOtp(ctx);
    } else {
      const error = await signInError(ctx);
      if (error) throw new Error(`MonIdenum sign-in: ${error}`);
      ctx.step("Confirm it's you if asked");
      await ctx.human("Complete MonIdenum's step in the browser, then resume.");
    }
  }

  ctx.step("Open Mon espace");
  if (!(await isSignedIn(ctx))) throw new Error("Open Mon espace: MonIdenum still shows its sign-in page.");
  await denyCookies(ctx);
}
