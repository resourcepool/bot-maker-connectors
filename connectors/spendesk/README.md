# Spendesk

Signs in to [Spendesk](https://app.spendesk.com/).

## Variants

- **Google** (`google/`): signs in with "Continue with Google", through the [Google](../google) SSO connector. An instance picks the Google instance (the Google account) it signs in with.
- **Email** (`email/`): signs in with the account's email address (`spendesk_email`) and Spendesk password (`spendesk_password`), both read from a vault entry.

Both take `spendesk_otp`: the authenticator app code (TOTP) of the account, e.g. the one-time password field of its 1Password item, for Spendesk's identity check. Without it, a person confirms each new sign-in.

Microsoft and company SSO sign-ins are not covered yet.

## Install

- Google: create an instance with the Google variant and choose its Google instance. Set the Google instance up first (its Setup creates the account's passkey).
- Email: create an instance with the Email variant and fill its two secrets from a vault entry.

## Sign-in

- The Login opens https://app.spendesk.com/auth/login and refuses the optional cookies when the cookie banner shows.
- Google: it clicks Continue with Google; the Google connector signs in on the Google page, then Spendesk opens the app.
- Email: it fills the Email and Spendesk password fields and submits the form.
- Spendesk's identity check ("Confirm your identity on the Spendesk app", on `/auth/login/sca`): the Login clicks Use an alternative authentication method, picks Authentication app and types `spendesk_otp` in the 6 code fields. Without the code (or on a captcha), the run pauses for a person. API runs fail at that point.
- The session is checked on https://app.spendesk.com/app: a redirect to `/auth/login` means signed out. The browser profile keeps the session, so later runs usually skip the sign-in.

## Logout

Opens the user menu, clicks Log out and checks that the Log in page shows again.
