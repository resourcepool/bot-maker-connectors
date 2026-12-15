# Airbnb

Signs in to [Airbnb](https://www.airbnb.com/).

## Variants

- **Email** (`email/`): signs in with the account's email address (`airbnb_email`) and password (`airbnb_password`), both read from a vault entry. `airbnb_code` (optional) is the code Airbnb e-mails when it wants to confirm it's you, e.g. a Dynamic Vault reading the mailbox; without it, a person types the code.
- **Google** (`google/`): signs in with "Continue with Google", through the [Google](../google) SSO connector. An instance picks the Google instance (the Google account) it signs in with; it has no inputs of its own.

Phone number, Apple and Facebook sign-ins are not covered.

## Install

- Email: create an instance with the Email variant and fill `airbnb_email` and `airbnb_password` from a vault entry; optionally `airbnb_code` from a Dynamic Vault reading the account's mailbox.
- Google: create an instance with the Google variant and choose its Google instance (set up first).

## Sign-in

- The Login opens https://www.airbnb.com/login and keeps only the necessary cookies when the cookie banner shows.
- Email: it types the email address in "Phone number or email" and continues (on "Welcome back", it clicks Log in when the account shown is this one, else "Not you?"); Airbnb then asks for the password, or e-mails a code ("Confirm it's you"), typed from `airbnb_code`.
- Google: it clicks Continue with Google; the Google connector signs in on the Google page, then Airbnb opens.
- A captcha, or a code without `airbnb_code`, pauses the run for a person. API runs fail at that point.
- The session is checked on https://www.airbnb.com/account-settings: a redirect to `/login` means signed out. The browser profile keeps the session, so later runs usually skip the sign-in.

## Logout

Opens the profile menu (top right) on the home page, clicks Log out and checks that the account settings send to the Log in page.
