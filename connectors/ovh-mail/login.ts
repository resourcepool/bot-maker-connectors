import type { ActionContext } from "./sdk";

const checkUrl = "https://mail.ovh.net/roundcube/?_task=mail&_mbox=INBOX";
const loginInputs = 'input[type="email"], input[type="password"], input[autocomplete="username"], input[autocomplete="current-password"], input[name="username"], input[name="email"]';
const challengeInputs = 'input[autocomplete="one-time-code"], input[name="otp"], input[name="code"], iframe[src*="recaptcha/api2/bframe"], iframe[src*="hcaptcha.com/captcha"]';

type Screen = "signed_in" | "sign_in" | "challenge" | "other";

async function visible(ctx: ActionContext, selector: string): Promise<boolean> {
  return ctx.page.locator(selector).first().isVisible().catch(() => false);
}

function isChallengeUrl(url: URL): boolean {
  return /\/(challenge|verify|verification|mfa|2fa|two-factor)(?:\/|$)/i.test(url.pathname);
}

function isSignInUrl(url: URL): boolean {
  return /\/(login|signin|sign-in|auth)(?:\/|$)/i.test(url.pathname) ||
    url.searchParams.get("_task") === "login" ||
    (url.hostname === "mail.ovh.net" && url.pathname === "/");
}

async function screen(ctx: ActionContext): Promise<Screen> {
  const url = new URL(ctx.page.url());
  if (isChallengeUrl(url) || await visible(ctx, challengeInputs)) return "challenge";
  if (isSignInUrl(url)) return "sign_in";
  if (await visible(ctx, loginInputs)) return "sign_in";
  if (url.hostname === "mail.ovh.net" && url.pathname.startsWith("/roundcube/")) {
    return "signed_in";
  }
  return "other";
}

async function classifyUnknownScreen(ctx: ActionContext): Promise<Screen> {
  const result = await ctx.ai.extract<{ screen: Screen }>(
    "Classify the current page as signed_in, sign_in, challenge (a captcha, verification code, or identity check requiring a person), or other. Ignore the page language.",
    {
      type: "object",
      properties: { screen: { type: "string", enum: ["signed_in", "sign_in", "challenge", "other"] } },
      required: ["screen"]
    }
  );
  return result.screen;
}

async function act(ctx: ActionContext, instruction: string, step: string): Promise<void> {
  const result = await ctx.ai.act(instruction);
  if (!result.success) throw new Error(`${step}: ${result.message}`);
}

async function waitForResult(ctx: ActionContext): Promise<void> {
  await Promise.race([
    ctx.page.waitForURL(url =>
      (url.hostname === "mail.ovh.net" && url.pathname.startsWith("/roundcube/") && url.searchParams.get("_task") !== "login") || isChallengeUrl(url),
      { timeout: 8000 }
    ).catch(() => {}),
    ctx.page.locator(challengeInputs).first().waitFor({ state: "visible", timeout: 8000 }).catch(() => {})
  ]);
  await ctx.page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
}

export async function isSignedIn(ctx: ActionContext): Promise<boolean> {
  await ctx.page.goto(checkUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  return (await screen(ctx)) === "signed_in";
}

// Open the recorded OVH Webmail sign-in page.
async function openSignInPage(ctx: ActionContext): Promise<void> {
  await ctx.page.goto("https://mail.ovh.net/", { waitUntil: "domcontentloaded", timeout: 30000 });
}

// Enter the recorded credentials and submit the Webmail form.
async function signInToWebmail(ctx: ActionContext): Promise<void> {
  let current = await screen(ctx);
  if (current === "other") current = await classifyUnknownScreen(ctx);
  if (current === "signed_in") return;
  if (current === "challenge") {
    await ctx.human("Complete the Webmail captcha or identity verification in the browser.");
    current = await screen(ctx);
    if (current === "other") current = await classifyUnknownScreen(ctx);
    if (current === "signed_in") return;
  }
  if (current !== "sign_in") throw new Error("Sign in to Webmail: expected the sign-in form.");

  await act(ctx, "Replace the contents of the Your email address field in the Webmail sign-in form with %ovh_email%.", "Sign in to Webmail");
  await act(ctx, "Replace the contents of the Password field in the Webmail sign-in form with %ovh_password%.", "Sign in to Webmail");
  await act(ctx, "Press Enter in the Password field of the Webmail sign-in form.", "Sign in to Webmail");
  await waitForResult(ctx);

  current = await screen(ctx);
  if (current === "other") current = await classifyUnknownScreen(ctx);
  for (let i = 0; current === "challenge" && i < 3; i++) {
    await ctx.human("Complete the Webmail verification, captcha, or code prompt in the browser.");
    await waitForResult(ctx);
    current = await screen(ctx);
    if (current === "other") current = await classifyUnknownScreen(ctx);
  }
  if (current !== "signed_in") throw new Error("Sign in to Webmail: the mailbox did not open after submitting the form.");
}

export default async function signIn(ctx: ActionContext): Promise<void> {
  if (await isSignedIn(ctx)) return;
  ctx.step("Open OVH Webmail");
  await openSignInPage(ctx);
  ctx.step("Sign in to Webmail");
  await signInToWebmail(ctx);
  if (!(await isSignedIn(ctx))) throw new Error("Sign in to Webmail: the session is not active.");
}
