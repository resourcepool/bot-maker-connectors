# Uber

Signs in to [Uber](https://riders.uber.com/) (the rider account).

## Variants

- **Google** (`google/`): signs in with "Continue with Google", through the [Google](../google) SSO connector. An instance picks the Google instance (the Google account) it signs in with.
  - `uber_otp`: the Authenticator code (TOTP field) of the Uber account, for its two-step verification.
  - `uber_code`: when Uber then asks for a password, the connector asks for a code by e-mail instead: a Dynamic Vault field that reads it from the latest e-mail of the account's mailbox (e.g. a Gmail Dynamic Vault signed in with the same Google instance).
- **Email** (`email/`): signs in with the account's email address and the 4-digit code Uber e-mails at each sign-in.
  - `uber_email`: the email address of the Uber account (a vault field).
  - `uber_code`: a Dynamic Vault field that reads the code from the latest e-mail of that mailbox (e.g. a Dynamic Vault built on the [OVH Mail](../ovh-mail) connector). It is read only once the code fields show, so the e-mail just sent is the one read.
  - `uber_otp`: as for Google.

## Install

- Google: create an instance with the Google variant and choose its Google instance. Set the Google instance up first.
- Email: create a Dynamic Vault that returns the code of the mailbox's latest e-mail, then create an instance with the Email variant: map `uber_email` to the mailbox address and `uber_code` to the Dynamic Vault's code field.

## Sign-in

- The Login opens https://auth.uber.com/v2/ (back to https://riders.uber.com/trips once signed in).
- Google: clicks Continue with Google (a popup); the Google connector signs in there.
- Email: types the email address and continues, then types the e-mailed code. If Uber first asks how to receive a code, the e-mail option is chosen. On a password screen, More options then Email address makes Uber e-mail a code instead: this variant never types a password.
- Two-step verification: Uber first tries a passkey; when it cannot use one, its message is dismissed (Retour) and the Authenticator code (`uber_otp`) is typed in the 6 code fields. Without a code, the run pauses for a person to type it.
- Uber may show a captcha or an extra check: the run pauses for a person to pass it. API runs fail at that point; run the sign-in once from the app.
- The session is checked on https://riders.uber.com/trips: a redirect away from riders.uber.com means signed out. The browser profile keeps the session, so later runs usually skip the sign-in.

## Logout

Opens the profile menu (top right), clicks Se déconnecter (Sign out), confirms in Uber's dialog and checks that the trips page no longer opens.
