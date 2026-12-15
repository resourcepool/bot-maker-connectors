import type { ActionContext } from "./sdk";

const CHECK_URL = "https://mail.ovh.net/roundcube/?_task=mail&_mbox=INBOX";
const SIGN_IN_FIELDS = 'input[type="email"], input[type="password"], input[autocomplete="username"], input[autocomplete="current-password"], input[autocomplete="one-time-code"], input[name="username" i], input[name="email" i], input[name="code" i]';

type Screen = { state: "signed_in" | "signed_out" | "unknown"; description: string };

async function identifyScreen(ctx: ActionContext): Promise<Screen> {
  const url = new URL(ctx.page.url());
  if (/\/(?:login|log-in|signin|sign-in)(?:\/|$)/i.test(url.pathname) ||
      /^(?:login|signin|sign-in)$/i.test(url.searchParams.get("_task") ?? "")) {
    return { state: "signed_out", description: "The sign-in page is open." };
  }

  const field = ctx.page.locator(SIGN_IN_FIELDS).locator(":visible").first();
  if (await field.waitFor({ state: "visible", timeout: 2000 }).then(() => true, () => false)) {
    return { state: "signed_out", description: "A sign-in field is visible." };
  }

  if (url.searchParams.get("_task") === "mail") {
    return { state: "signed_in", description: "The Roundcube mail page is still open." };
  }

  return await ctx.ai.extract<Screen>(
    "Classify the current page as signed_out only if it visibly shows a sign-in screen or a signed-out confirmation, signed_in only if it visibly shows an authenticated mailbox, otherwise unknown. Briefly describe the screen without including personal information.",
    {
      type: "object",
      properties: {
        state: { type: "string", enum: ["signed_in", "signed_out", "unknown"] },
        description: { type: "string" }
      },
      required: ["state", "description"]
    }
  );
}

// Opens the mailbox check page to determine whether a session exists.
async function openCheckPage(ctx: ActionContext): Promise<Screen> {
  await ctx.page.goto(CHECK_URL, { waitUntil: "domcontentloaded", timeout: 15000 });
  return await identifyScreen(ctx);
}

// Clicks Log out in the Roundcube top navigation bar.
async function signOutRoundcube(ctx: ActionContext): Promise<void> {
  const oldUrl = ctx.page.url();
  const logout = ctx.page.locator('a[href*="logout" i]:visible, a[href*="signout" i]:visible, a[href*="sign-out" i]:visible').first();
  if (await logout.waitFor({ state: "visible", timeout: 2000 }).then(() => true, () => false)) {
    await logout.click({ timeout: 5000 });
  } else {
    const result = await ctx.ai.act("Click the Log out button in the Roundcube top navigation bar.");
    if (!result.success) throw new Error(`Sign out of Roundcube: ${result.message}`);
  }

  await ctx.page.waitForFunction(
    ({ oldUrl, fields }) => location.href !== oldUrl || !!document.querySelector(fields),
    { oldUrl, fields: SIGN_IN_FIELDS },
    { timeout: 5000 }
  ).catch(() => {});
}

// Checks the resulting screen and, if it is inconclusive, the mailbox check page.
async function verifySignOut(ctx: ActionContext): Promise<Screen> {
  const screen = await identifyScreen(ctx);
  if (screen.state !== "unknown") return screen;
  return await openCheckPage(ctx);
}

export default async function signOut(ctx: ActionContext): Promise<{ success: boolean; error?: string }> {
  try {
    ctx.step("Check the current session");
    const initial = await openCheckPage(ctx);
    if (initial.state === "signed_out") return { success: true };
    if (initial.state === "unknown") {
      return { success: false, error: `Check current session: ${initial.description}` };
    }

    ctx.step("Sign out of Roundcube");
    await signOutRoundcube(ctx);

    ctx.step("Verify sign out");
    const result = await verifySignOut(ctx);
    if (result.state === "signed_out") return { success: true };
    return { success: false, error: `Verify sign out: ${result.description}` };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}
