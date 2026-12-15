# SNCF Connect

Signs in to [SNCF Connect](https://www.sncf-connect.com/) with a Mon Identifiant SNCF account (its email address and password).

## Install

Create an instance with:

- `sncf_email` and `sncf_password`: the Mon Identifiant SNCF account, from a vault entry;
- `sncf_code` (optional): the code Mon Identifiant SNCF e-mails to confirm a sign-in, e.g. a Dynamic Vault reading the account's mailbox. Without it, a person types the code.

## Sign-in

- The Login opens SNCF Connect, continues without accepting the cookies, clicks Se connecter (header, then its panel): Mon Identifiant SNCF (`auth.monidentifiant.sncf`) opens.
- It types the email address, then the password; an e-mailed code is typed from `sncf_code`; the offer to set up a passkey is declined (Ne pas activer sur cet appareil). Back on SNCF Connect, the account opens.
- SNCF Connect's bot protection (DataDome captcha) pauses the run for a person. API runs fail at that point.
- The session is checked on https://www.sncf-connect.com/app/account: its header shows the account ("Compte") when signed in, "Se connecter" when signed out. The browser profile keeps the session.

## Logout

Opens the account (Espace perso), clicks Se déconnecter and checks that the header shows Se connecter again.
