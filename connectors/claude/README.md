# Claude.ai

Signs in to [Claude.ai](https://claude.ai/).

## Variants

- **Google** (`google/`): signs in with "Continue with Google", through the [Google](../google) SSO connector. An instance picks the Google instance (the Google account) it signs in with; it has no inputs of its own.

## Install

Create an instance with the Google variant and choose its Google instance. Set the Google instance up first (its Setup creates the account's passkey).

## Sign-in

- The Login opens https://claude.ai/login and clicks Continue with Google; the Google connector signs in on the Google page, its "Continue to Claude" confirmation included.
- Back on the Claude.ai login page, an hCaptcha may show (mostly on a browser's first sign-in): the run pauses for a person to solve it. API runs fail at that point; run the sign-in once from the app.
- The session is checked on https://claude.ai/new: a redirect to the login page, or a sign-in field, means signed out. The browser profile keeps the session, so later runs usually skip the sign-in (and the hCaptcha).

## Logout

Opens the account menu (bottom left), clicks Log out and checks that the login page shows again.
