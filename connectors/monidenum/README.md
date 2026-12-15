# MonIdenum

Signs in to [MonIdenum](https://monidenum.fr/), the digital identity of Infogreffe and the Conseil national des greffiers des tribunaux de commerce (used by the Tribunal Digital and Infogreffe's partner sites).

## Install

Create an instance with:

- `monidenum_email` and `monidenum_password`: the MonIdenum account, from a vault entry;
- `monidenum_otp`: the 6-digit code of the authenticator app set up for MonIdenum, e.g. the one-time password field of the account's 1Password item. Without it, a person types the code.

## Sign-in

- The Login opens https://monidenum.fr/login, which sends to the MonIdenum sign-in (`oauth.monidenum.fr`, Keycloak). It types the email address and the password, clicks Connexion, then types the authenticator code and clicks Connexion again.
- A step it does not know (e.g. another 2FA method) pauses the run for a person.
- The session is checked on https://monidenum.fr/mon-espace/: signed out, it sends to the sign-in; signed in, the header shows Se déconnecter. The browser profile keeps the session.

## Logout

Clicks Se déconnecter in the header and checks that Mon espace sends to the sign-in.
