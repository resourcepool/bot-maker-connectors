# Google

Signs in to a Google account (accounts.google.com). An SSO connector: other connectors sign in with Google through it.

## Install

1. Create an instance with the account's email, password and Google Authenticator (TOTP) secret.
2. Run the **Setup** once: it signs in with the password and the authenticator code, then creates a passkey named **BotMaker**.
3. **Activate the passkey by hand**: Google holds back a new passkey for a security delay. Open [Google Account › Security › Passkeys](https://myaccount.google.com/signinoptions/passkeys) from a device you already trust and confirm the **BotMaker** passkey. Until then the Login signs in without it (password + authenticator code).

## Sign-in

- **With the passkey**: the email is entered (or picked), the passkey signs in, no password.
- **Without passkey** (none in the browser, or refused): email, password, then the Google Authenticator code.
