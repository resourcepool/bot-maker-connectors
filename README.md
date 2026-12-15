# Bot Maker connectors

Standard Auth Connectors for Browser Bot Maker. This repository is synced into every Bot Maker's global catalog (Admin settings › Repositories).

> **This repository is public.** Never commit a credential, an access key, a vault reference, an email address or any account value. Connectors only name their inputs (`%google_email%`); each user's instance fills them from their own vaults.

## Layout

One folder per connector under `connectors/` (lowercase letters, digits, `-` and `_`):

```
connectors/
  google/
    connector.json   # manifest (required)
    login.ts         # the Login (required)
    setup.ts         # the Setup (with the "setup" action)
    logout.ts        # the Logout (with the "logout" action)
    icon.png         # its icon, 512×512 px (optional: else the favicon of its first domain)
    README.md        # documentation shown to those who create an instance
```

## connector.json

| Field | Description |
| --- | --- |
| `name` | Display name, e.g. `Google`. |
| `domains` | Hosts it signs in on, e.g. `["accounts.google.com", "*.google.com"]`. |
| `actions` | Optional actions besides the Login: `"setup"` (an account's first sign-in, e.g. creating a passkey) and `"logout"`. |
| `sso` | `true` when other connectors sign in through it (e.g. Google). |
| `ssoConnectors` | Folders (in this repository) of the SSO connectors its sign-in goes through, e.g. `["google"]`. |
| `inputs` | `{ "name", "kind": "secret" \| "variable", "description" }`: what an instance fills. **Names and descriptions only, never a value.** |
| `flows` | The learned flows (`login`, `setup`, `loginNoPasskey`, `logout`): steps, `checkUrl` (a page only a signed-in user sees) and `signedIn`. `login` is required for the session check. Every step is described in English, the labels of the site included (as its English version shows them), whatever language the flow was learned in. |
| `look` | Optional `{ "icon", "shape", "color" }`. |

Bot Maker publishes a connector as soon as it is synced, and again whenever its files change. A connector removed from the repository leaves the catalog, unless instances still use it.
