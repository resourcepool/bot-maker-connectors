import type { ActionContext } from "./sdk";

type Screen = "identifier" | "chooser" | "passkey" | "password" | "methods" | "otp" | "consent" | "human" | "signed_in" | "unknown";
type Passkey = { name: string; unused: boolean };

const securityUrl = "https://myaccount.google.com/security";
const inputs = 'input[type="email"], input[autocomplete="username"], input[type="password"], input[autocomplete="one-time-code"], input[name="totpPin"]';

async function visible(ctx: ActionContext, selector: string, timeout = 1000): Promise<boolean> {
  return ctx.page.locator(selector).first().waitFor({ state: "visible", timeout }).then(() => true, () => false);
}

async function act(ctx: ActionContext, instruction: string): Promise<void> {
  const result = await ctx.ai.act(instruction);
  if (!result.success) throw new Error(result.message || `Could not ${instruction}`);
}

async function afterAction(ctx: ActionContext, previousUrl: string): Promise<void> {
  await ctx.page.waitForURL(url => url.toString() !== previousUrl, { timeout: 5000 }).catch(() => {});
  await ctx.page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
}

async function submit(ctx: ActionContext): Promise<void> {
  const url = ctx.page.url();
  const button = ctx.page.locator('button[type="submit"], input[type="submit"]').first();
  if (await button.waitFor({ state: "visible", timeout: 1500 }).then(() => true, () => false)) {
    await button.click();
  } else {
    await act(ctx, "Click the button to continue or submit the current sign-in form.");
  }
  await afterAction(ctx, url);
}

async function screen(ctx: ActionContext): Promise<Screen> {
  const url = ctx.page.url();
  let parsed: URL;
  try { parsed = new URL(url); } catch { return "unknown"; }
  const path = parsed.pathname.toLowerCase();
  if (parsed.hostname === "myaccount.google.com" && path.startsWith("/security") && !(await visible(ctx, inputs, 500))) return "signed_in";
  if (parsed.hostname === "accounts.google.com") {
    if (/accountchooser|account-chooser/.test(path)) return "chooser";
    if (/challenge\/(pwd|password)/.test(path)) return "password";
    if (/challenge\/(totp|otp)/.test(path)) return "otp";
    if (/challenge\/(pk|wa|passkey)/.test(path)) return "passkey";
    if (/challenge\/selection/.test(path)) return "methods";
    if (/signin\/identifier/.test(path)) return "identifier";
  }
  if (await visible(ctx, 'input[type="password"], input[autocomplete="current-password"]', 500)) return "password";
  if (await visible(ctx, 'input[autocomplete="one-time-code"], input[name="totpPin"]', 500)) return "otp";
  if (await visible(ctx, 'input[type="email"], input[autocomplete="username"]', 500)) return "identifier";
  if (await visible(ctx, 'iframe[src*="recaptcha"], iframe[src*="captcha"]', 500)) return "human";
  const result = await ctx.ai.extract<{ screen: Screen }>(
    "Classify the current Google screen as identifier, chooser, passkey, password, methods (a list of verification methods), otp (an authenticator code input), consent (a consent or stay-signed-in decision), human (captcha, device approval, recovery check, or error requiring a person), signed_in (the Google account is open), or unknown. Do not infer success from a loading page.",
    { type: "object", properties: { screen: { type: "string", enum: ["identifier", "chooser", "passkey", "password", "methods", "otp", "consent", "human", "signed_in", "unknown"] } }, required: ["screen"] }
  );
  return result.screen;
}

// Opens the security check page and checks language-independent session markers.
export async function isSignedIn(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto(securityUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  await ctx.page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
  const url = new URL(ctx.page.url());
  if (url.hostname === "accounts.google.com" || /\/signin|\/challenge/i.test(url.pathname)) return false;
  if (await visible(ctx, inputs, 1500)) return false;
  return url.hostname === "myaccount.google.com" && url.pathname.startsWith("/security");
}

// Opens Google sign-in and gives an explicit passkey choice the first opportunity.
async function openSignInPage(ctx: ActionContext): Promise<void> {
  await ctx.page.goto("https://accounts.google.com/", { waitUntil: "domcontentloaded", timeout: 30000 });
  const choices = await ctx.ai.observe("Find an explicit button or link to sign in with a passkey on this first sign-in screen. Do not select an account, type anything, or submit a form.");
  if (choices.length) {
    const url = ctx.page.url();
    const result = await ctx.ai.act(choices[0]);
    if (!result.success) throw new Error(result.message || "Open Google sign-in: passkey choice failed");
    await afterAction(ctx, url);
  }
}

// Selects the saved account if offered, then enters the Google email.
async function enterEmail(ctx: ActionContext): Promise<void> {
  let current = await screen(ctx);
  if (current === "chooser") {
    const url = ctx.page.url();
    await act(ctx, "Select the Google account matching %google_email%; if it is not listed, choose to use another account.");
    await afterAction(ctx, url);
    current = await screen(ctx);
  }
  if (current !== "identifier") return;
  await act(ctx, "Type %google_email% into the Google email or phone field.");
  await submit(ctx);
  // The site may start WebAuthn automatically after the identifier.
  await ctx.page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
}

// Waits for an automatic passkey attempt, then selects password as the fallback.
async function choosePasswordSignIn(ctx: ActionContext): Promise<void> {
  let current = await screen(ctx);
  if (current === "passkey") {
    const url = ctx.page.url();
    await ctx.page.waitForURL(next => next.toString() !== url, { timeout: 8000 }).catch(() => {});
    current = await screen(ctx);
    if (current === "passkey") {
      await act(ctx, "Choose another sign-in method instead of the passkey.");
      await afterAction(ctx, url);
      current = await screen(ctx);
    }
  }
  if (current === "methods") {
    const url = ctx.page.url();
    await act(ctx, "Choose the option to enter the Google account password.");
    await afterAction(ctx, url);
  }
}

// Enters the password only when Google requests it.
async function enterPassword(ctx: ActionContext): Promise<void> {
  if (await screen(ctx) !== "password") return;
  await act(ctx, "Type %google_password% into the Google password field.");
  await submit(ctx);
}

// A second step Google offers first (passkey, phone prompt, SMS) instead of the Authenticator.
function otherChallenge(url: string): boolean {
  try {
    const { hostname, pathname } = new URL(url);
    return hostname === "accounts.google.com" && /\/challenge\//.test(pathname) && !/\/challenge\/(pwd|password|totp|otp|selection)/.test(pathname);
  } catch {
    return false;
  }
}

// Leaves the offered second step for the list of verification methods.
async function tryAnotherWay(ctx: ActionContext): Promise<void> {
  const url = ctx.page.url();
  await act(ctx, "Click the Try another way button that lists the other verification methods (not Continue).");
  await afterAction(ctx, url);
}

// Selects Authenticator and supplies the saved code when that method is requested.
async function verifyWithAuthenticator(ctx: ActionContext): Promise<void> {
  let current = await screen(ctx);
  if (current === "passkey" || (current !== "otp" && current !== "methods" && current !== "signed_in" && otherChallenge(ctx.page.url()))) {
    await tryAnotherWay(ctx);
    current = await screen(ctx);
  }
  if (current === "methods") {
    const url = ctx.page.url();
    await act(ctx, "Choose to get a verification code from the Google Authenticator app.");
    await afterAction(ctx, url);
    current = await screen(ctx);
  }
  if (current === "otp") {
    await act(ctx, "Type %google_otp% into the authenticator verification code field.");
    await submit(ctx);
  }
}

// Resolves optional consent and person-only checks without guessing their answers.
async function finishSignIn(ctx: ActionContext): Promise<void> {
  for (let i = 0; i < 8; i++) {
    const current = await screen(ctx);
    if (current === "signed_in") return;
    if (current === "consent") {
      const url = ctx.page.url();
      await act(ctx, "Continue through the Google consent or stay-signed-in screen using its affirmative action.");
      await afterAction(ctx, url);
      continue;
    }
    if (current === "passkey") {
      const url = ctx.page.url();
      await ctx.page.waitForURL(next => next.toString() !== url, { timeout: 8000 }).catch(() => {});
      if (await screen(ctx) === "signed_in") return;
    }
    await ctx.human("Complete the Google identity check or correct the sign-in problem in the browser, then continue.");
  }
  throw new Error("Finish Google sign-in: the account did not open after the identity checks.");
}

// Opens the security page and then the recorded passkey settings.
async function openPasskeySettings(ctx: ActionContext): Promise<void> {
  await ctx.page.goto(securityUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  if (await screen(ctx) !== "signed_in") throw new Error("Open passkey settings: Google security settings are not signed in.");
  const url = ctx.page.url();
  await act(ctx, "Open the Google Account passkeys and security keys settings.");
  await afterAction(ctx, url);
}

// Completes any additional identity check before passkey management.
async function verifyIdentityAgain(ctx: ActionContext): Promise<void> {
  let current = await screen(ctx);
  if (current === "passkey") {
    const url = ctx.page.url();
    await ctx.page.waitForURL(next => next.toString() !== url, { timeout: 8000 }).catch(() => {});
    current = await screen(ctx);
    if (current === "passkey") {
      await tryAnotherWay(ctx);
      current = await screen(ctx);
    }
  } else if (current !== "otp" && current !== "methods" && current !== "password" && current !== "signed_in" && otherChallenge(ctx.page.url())) {
    await tryAnotherWay(ctx);
    current = await screen(ctx);
  }
  if (current === "methods") {
    const url = ctx.page.url();
    await act(ctx, "Choose to get a verification code from the Google Authenticator app.");
    await afterAction(ctx, url);
    current = await screen(ctx);
  }
  if (current === "otp") {
    await act(ctx, "Type %google_otp% into the authenticator verification code field.");
    await submit(ctx);
    current = await screen(ctx);
  }
  if (current === "password") {
    await act(ctx, "Type %google_password% into the Google password field.");
    await submit(ctx);
    current = await screen(ctx);
  }
  if (current !== "signed_in") {
    await ctx.human("Complete the additional Google identity verification and open the passkey settings.");
    if (await screen(ctx) !== "signed_in") throw new Error("Verify identity again: passkey settings did not open.");
  }
}

async function readPasskeys(ctx: ActionContext): Promise<Passkey[]> {
  const result = await ctx.ai.extract<{ passkeys: Passkey[] }>(
    "List every existing passkey or security-key entry visible in the Google passkey settings, preserving duplicate names. For each entry return its displayed name and whether it is marked unused or never used. Exclude buttons and headings.",
    { type: "object", properties: { passkeys: { type: "array", items: { type: "object", properties: { name: { type: "string" }, unused: { type: "boolean" } }, required: ["name", "unused"] } } }, required: ["passkeys"] }
  );
  return result.passkeys;
}

// Records existing entries and creates a passkey on this device.
async function createPasskey(ctx: ActionContext): Promise<Passkey[]> {
  const before = await readPasskeys(ctx);
  await act(ctx, "Click the primary Create a passkey button on the passkeys page (not Use a security key).");
  let askedPerson = false;
  let started = false;
  for (let i = 0; i < 10; i++) {
    const { state } = await creationState(ctx);
    if (state === "created") return before;
    if (state === "intro" && !started) {
      // Google first explains passkeys in a dialog: its own Create a passkey button starts the creation
      // (once: the dialog may still show for a moment while the passkey is created).
      await act(ctx, "In the Create a passkey for your Google Account dialog, click its Create a passkey button (not Cancel, not Use another device).");
      started = true;
      await ctx.page.waitForTimeout(3000);
    } else if (state === "blocked") {
      if (askedPerson) break;
      askedPerson = true;
      await ctx.human("Complete passkey creation or resolve the displayed error, then leave the creation confirmation open.");
    } else {
      await ctx.page.waitForTimeout(2000);
    }
  }
  throw new Error("Create passkey: creation was not confirmed.");
}

// Where the passkey creation stands: its introduction dialog, in progress, confirmed, or blocked.
async function creationState(ctx: ActionContext): Promise<{ state: "intro" | "pending" | "created" | "blocked" }> {
  return ctx.ai.extract<{ state: "intro" | "pending" | "created" | "blocked" }>(
    "Classify the passkey creation: intro (a dialog explaining passkeys still offers its Create a passkey button), pending (creation is in progress or loading), created (Google confirms the new passkey was created), or blocked (an error or an action only a person can do prevents creation).",
    { type: "object", properties: { state: { type: "string", enum: ["intro", "pending", "created", "blocked"] } }, required: ["state"] }
  );
}

// Dismisses the confirmation and renames the newly created unused passkey.
async function renamePasskey(ctx: ActionContext): Promise<void> {
  await act(ctx, "Close the passkey registration confirmation dialog.");
  await act(ctx, "Click the edit pencil beside the newly created, unused passkey at the bottom of Your devices, not an older existing entry.");
  await act(ctx, "Replace the entire passkey name with %google_passkey_name% in the rename dialog.");
  await act(ctx, "Click Save in the passkey rename dialog.");
}

// Verifies the new name and preserves every pre-existing passkey entry.
async function verifyPasskey(ctx: ActionContext, before: Passkey[]): Promise<void> {
  const name = await ctx.input("google_passkey_name");
  const after = await readPasskeys(ctx);
  // Names as displayed: case, spaces and dashes may differ from the input.
  const norm = (text: string) => text.toLowerCase().replace(/[‐-―−-]/g, "-").replace(/\s+/g, " ").trim();
  if (!after.some(item => norm(item.name) === norm(name))) {
    throw new Error("Verify passkey: no passkey has the requested name.");
  }
  // Every older entry stays; one unused entry may be the one renamed (the passkey of an earlier Setup of this browser).
  const remaining = [...after];
  const missing = before.filter(entry => {
    const index = remaining.findIndex(item => norm(item.name) === norm(entry.name));
    if (index >= 0) remaining.splice(index, 1);
    return index < 0;
  });
  if (missing.length > 1 || missing.some(entry => !entry.unused)) {
    throw new Error("Verify passkey: a previously existing passkey entry is missing.");
  }
}

export default async function signIn(ctx: ActionContext): Promise<void> {
  // Already signed in (e.g. a Setup run again): straight to the passkey.
  if (!(await isSignedIn(ctx))) {
    ctx.step("Open Google sign-in");
    await openSignInPage(ctx);
    ctx.step("Enter the Google email");
    await enterEmail(ctx);
    ctx.step("Choose password sign-in");
    await choosePasswordSignIn(ctx);
    ctx.step("Enter the password");
    await enterPassword(ctx);
    ctx.step("Verify with Authenticator");
    await verifyWithAuthenticator(ctx);
    await finishSignIn(ctx);
  }
  ctx.step("Open passkey settings");
  await openPasskeySettings(ctx);
  ctx.step("Verify identity again");
  await verifyIdentityAgain(ctx);
  ctx.step("Create a passkey");
  const before = await createPasskey(ctx);
  ctx.step("Rename the new passkey");
  await renamePasskey(ctx);
  ctx.step("Verify the rename");
  await verifyPasskey(ctx, before);
  if (!(await isSignedIn(ctx))) throw new Error("Google sign-in: the security settings session is not active.");
}
