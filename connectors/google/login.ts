import type { ActionContext } from "./sdk";

type Screen = "signed_in" | "returned" | "account" | "email" | "password" | "code" | "passkey" | "methods" | "consent" | "human" | "error" | "unknown";
type State = { sso: boolean; passwordEntered: boolean };

async function visible(ctx: ActionContext, selector: string): Promise<boolean> {
  return ctx.page.locator(selector).first().isVisible({ timeout: 500 }).catch(() => false);
}

function providerHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    // Google's sign-in passes through its other domains (accounts.youtube.com, google.<country>) to set cookies.
    return /(^|\.)(google(\.com?)?\.[a-z]{2,3}|google\.com|youtube\.com|gstatic\.com|googleusercontent\.com)$/.test(host);
  } catch {
    return true;
  }
}

async function basicScreen(ctx: ActionContext, sso: boolean): Promise<Screen> {
  if (ctx.page.isClosed()) return sso ? "returned" : "unknown";
  const url = ctx.page.url();
  if (sso && url !== "about:blank" && !providerHost(url)) return "returned";
  const lower = url.toLowerCase();
  const email = await visible(ctx, 'input[type="email"], input[autocomplete="username"]');
  const password = await visible(ctx, 'input[type="password"], input[autocomplete="current-password"]');
  const code = await visible(ctx, 'input[autocomplete="one-time-code"], input[name="totpPin"]');

  if (!sso && /^https:\/\/myaccount\.google\.com(?:[/:?#]|$)/i.test(url) && !email && !password && !code && !/\/(?:signin|challenge|servicelogin)(?:[/?#]|$)/i.test(url)) return "signed_in";
  if (/accountchooser|account-chooser/.test(lower)) return "account";
  if (/\/challenge\/(?:pwd|password)(?:[/?#]|$)/.test(lower)) return "password";
  if (/\/challenge\/(?:totp|otp)(?:[/?#]|$)/.test(lower)) return "code";
  if (/\/challenge\/(?:pk|passkey|webauthn)(?:[/?#]|$)/.test(lower)) return "passkey";
  if (/\/challenge\/selection(?:[/?#]|$)/.test(lower)) return "methods";
  if (/\/signin\/(?:v\d+\/)?identifier(?:[/?#]|$)/.test(lower)) return "email";
  if (/\/oauth\/.*consent|\/consent(?:[/?#]|$)|\/signin\/oauth\/id(?:[/?#]|$)/.test(lower)) return "consent";
  if (email) return "email";
  if (password) return "password";
  if (code) return "code";
  return "unknown";
}

async function screen(ctx: ActionContext, sso: boolean): Promise<Screen> {
  // Google chains redirects (account chooser, identifier, challenge): read the screen once it loaded.
  if (!ctx.page.isClosed()) await ctx.page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
  const known = await basicScreen(ctx, sso);
  if (known !== "unknown") return known;
  const result = await ctx.ai.extract<{ screen: Screen }>(
    "Classify the current Google sign-in screen: account chooser, email entry, password entry, authenticator code entry, passkey prompt, verification-method selection, OAuth consent, a captcha or identity check requiring a person, a sign-in error, or unknown. Use the corresponding schema value. Do not treat an ordinary sign-in screen as signed in.",
    { type: "object", properties: { screen: { type: "string", enum: ["account", "email", "password", "code", "passkey", "methods", "consent", "human", "error", "unknown"] } }, required: ["screen"] }
  );
  return result.screen;
}

async function act(ctx: ActionContext, instruction: string): Promise<void> {
  const result = await ctx.ai.act(instruction);
  if (!result.success) throw new Error(result.message || `Could not ${instruction}`);
}

async function clickObserved(ctx: ActionContext, description: string): Promise<boolean> {
  const [element] = await ctx.ai.observe(description);
  if (!element) return false;
  const result = await ctx.ai.act(element);
  if (!result.success) throw new Error(result.message || `Could not select ${description}`);
  return true;
}

async function waitForChange(ctx: ActionContext, previous: Screen, sso: boolean, timeout = 7000): Promise<void> {
  const url = ctx.page.url();
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (ctx.page.isClosed()) return;
    await ctx.page.waitForTimeout(300).catch(() => {});
    if (ctx.page.isClosed() || ctx.page.url() !== url || await basicScreen(ctx, sso) !== previous) return;
  }
}

async function next(ctx: ActionContext): Promise<void> {
  const submit = ctx.page.locator('button[type="submit"], input[type="submit"]').first();
  if (await submit.isVisible({ timeout: 1000 }).catch(() => false)) await submit.click();
  else await act(ctx, "Click the Next or Continue button for the current sign-in step.");
}

// Open the Google Account sign-in page.
async function openSignInPage(ctx: ActionContext): Promise<void> {
  await ctx.page.goto("https://accounts.google.com/", { waitUntil: "domcontentloaded", timeout: 30000 });
}

// Select the saved account, or use another account if it is not listed.
async function chooseAccount(ctx: ActionContext): Promise<void> {
  // Playwright first: each listed account carries its address in data-identifier.
  const email = (await ctx.input("google_email")).trim().toLowerCase();
  const accounts = ctx.page.locator("[data-identifier]");
  const count = await accounts.count().catch(() => 0);
  for (let i = 0; i < count; i++) {
    const account = accounts.nth(i);
    if ((await account.getAttribute("data-identifier").catch(() => ""))?.trim().toLowerCase() === email && await account.isVisible().catch(() => false)) {
      await account.click();
      return;
    }
  }
  const another = ctx.page.getByText(/^(Utiliser un autre compte|Use another account)$/i).first();
  if (count > 0 && await another.isVisible().catch(() => false)) {
    await another.click();
    return;
  }
  await act(ctx, "Select the account matching %google_email%, or select Use another account if it is not listed; make one selection.");
}

// Fills a sign-in field with Playwright and presses Enter. False when the field is not shown (the
// screen moved on, e.g. the email screen was a redirect on the way to the password one).
async function fillField(ctx: ActionContext, selector: string, input: string): Promise<boolean> {
  const field = ctx.page.locator(selector).first();
  if (!(await field.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false))) return false;
  await field.fill(await ctx.input(input));
  await field.press("Enter");
  return true;
}

// Enter the Google account email and continue.
async function enterEmail(ctx: ActionContext): Promise<void> {
  if (await fillField(ctx, 'input[type="email"]:visible, input[autocomplete="username"]:visible', "google_email")) return;
  if (await basicScreen(ctx, true) !== "email") return;
  await act(ctx, "Type %google_email% into the email or phone field.");
  await next(ctx);
}

// Enter the fallback password and continue.
async function enterPassword(ctx: ActionContext): Promise<void> {
  if (await fillField(ctx, 'input[type="password"]:visible, input[autocomplete="current-password"]:visible', "google_password")) return;
  await act(ctx, "Type %google_password% into the password field.");
  await next(ctx);
}

// Choose another verification method and then the password or Authenticator option.
async function chooseAlternative(ctx: ActionContext, state: State): Promise<void> {
  const target = state.passwordEntered
    ? "the option to obtain a verification code from the Google Authenticator app"
    : "the option to sign in using the account password";
  if (await clickObserved(ctx, target)) return;
  if (await clickObserved(ctx, "the Try another way or choose another verification method control")) {
    await ctx.page.waitForTimeout(800).catch(() => {});
    if (await clickObserved(ctx, target)) return;
    const current = await basicScreen(ctx, state.sso);
    if (current === "password" || current === "code" || current === "returned" || current === "signed_in") return;
  }
  await ctx.human(state.passwordEntered
    ? "Choose Google Authenticator, or complete the verification requested by Google."
    : "Choose password sign-in, or complete the verification requested by Google.");
}

// Enter the saved Google Authenticator code and continue.
async function enterAuthenticatorCode(ctx: ActionContext): Promise<void> {
  await act(ctx, "Type %google_otp% into the Google Authenticator verification code field.");
  await next(ctx);
}

// Allow the requesting application when Google displays an OAuth consent screen.
async function allowConsent(ctx: ActionContext): Promise<void> {
  // Playwright first: the consent may be in a popup, which the AI (driving the shown tab) does not see.
  const button = ctx.page.getByRole("button", { name: /^(Continuer|Continue|Autoriser|Allow)$/i }).last();
  if (await button.isVisible({ timeout: 1000 }).catch(() => false)) {
    await button.click();
    return;
  }
  await act(ctx, "Click the button that allows or continues the Google sign-in for the requesting application.");
}

async function handleCommon(ctx: ActionContext, current: Screen, state: State): Promise<boolean> {
  if (current === "account") {
    ctx.step("Choose the Google account");
    await chooseAccount(ctx);
  } else if (current === "email") {
    ctx.step("Enter the Google email");
    await enterEmail(ctx);
  } else if (current === "consent") {
    ctx.step("Allow Google sign-in");
    await allowConsent(ctx);
  } else if (current === "human") {
    ctx.step("Complete the identity check");
    await ctx.human("Complete the captcha or identity check in the Google sign-in page, then continue.");
  } else {
    return false;
  }
  await waitForChange(ctx, current, state.sso);
  return true;
}

// Try the browser's passkey before switching to the recorded fallback.
async function passkeySignIn(ctx: ActionContext, state: State): Promise<void> {
  ctx.step("Try Google passkey");
  if (await clickObserved(ctx, "the explicit button or option to sign in with a passkey")) {
    const previous = await basicScreen(ctx, state.sso);
    await waitForChange(ctx, previous, state.sso, 6000);
  }
  let offeredOnMethods = false;
  for (let i = 0; i < 8; i++) {
    const current = await screen(ctx, state.sso);
    if (current === "signed_in" || current === "returned") return;
    if (await handleCommon(ctx, current, state)) continue;
    if (current === "passkey") {
      await waitForChange(ctx, current, state.sso, 6000);
      return;
    }
    if (current === "methods" && !offeredOnMethods) {
      offeredOnMethods = true;
      if (await clickObserved(ctx, "the option to sign in or verify using a passkey")) {
        await waitForChange(ctx, current, state.sso, 6000);
        continue;
      }
    }
    return;
  }
}

// Continue from the current screen with the recorded password and Authenticator fallback.
async function noPasskeySignIn(ctx: ActionContext, state: State): Promise<void> {
  for (let i = 0; i < 16; i++) {
    const current = await screen(ctx, state.sso);
    if (current === "signed_in" || current === "returned") return;
    if (await handleCommon(ctx, current, state)) continue;
    if (current === "password") {
      if (state.passwordEntered) throw new Error("Password step did not advance; check the password or the Google sign-in error.");
      ctx.step("Enter the password");
      await enterPassword(ctx);
      state.passwordEntered = true;
      await waitForChange(ctx, current, state.sso);
    } else if (current === "passkey" || current === "methods") {
      ctx.step("Choose another sign-in method");
      await chooseAlternative(ctx, state);
      await waitForChange(ctx, current, state.sso, 4000);
    } else if (current === "code") {
      ctx.step("Enter the Authenticator code");
      await enterAuthenticatorCode(ctx);
      await waitForChange(ctx, current, state.sso);
      if (await basicScreen(ctx, state.sso) === "code") throw new Error("Authenticator step did not advance; check the verification code.");
    } else if (current === "error") {
      throw new Error("Google displayed a sign-in error during the fallback sign-in.");
    } else {
      throw new Error("Unexpected Google sign-in screen during the fallback sign-in.");
    }
  }
  throw new Error("Google sign-in did not finish after the expected steps.");
}

export async function isSignedIn(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto("https://myaccount.google.com/", { waitUntil: "domcontentloaded", timeout: 30000 });
  return await basicScreen(ctx, false) === "signed_in";
}

export default async function signIn(ctx: ActionContext): Promise<void> {
  ctx.step("Check Google Account session");
  if (await isSignedIn(ctx)) return;
  ctx.step("Open Google Account");
  await openSignInPage(ctx);
  const state: State = { sso: false, passwordEntered: false };
  if (await basicScreen(ctx, false) === "signed_in") return;
  await passkeySignIn(ctx, state);
  await noPasskeySignIn(ctx, state);
  if (!await isSignedIn(ctx)) throw new Error("Google Account sign-in did not produce an active session.");
}

export async function ssoSignIn(ctx: ActionContext): Promise<void> {
  const state: State = { sso: true, passwordEntered: false };
  if (await basicScreen(ctx, true) === "returned") return;
  await passkeySignIn(ctx, state);
  await noPasskeySignIn(ctx, state);
}
