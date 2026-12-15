# OVH Mail

Signs in to an OVH mailbox (MX Plan / Email Pro) in its webmail, Roundcube at [mail.ovh.net](https://mail.ovh.net/).

## Install

Create an instance with the mailbox's email address (`ovh_email`) and password (`ovh_password`), both read from a vault entry. No Setup is needed: the mailbox has no second factor.

## Sign-in

- The Login opens https://mail.ovh.net/, types the email address and the password, then submits with Enter (the sign-in button may not submit the form). The Roundcube inbox opens.
- The session is checked on the inbox (`/roundcube/?_task=mail&_mbox=INBOX`): a sign-in form there means signed out.
- A captcha or an identity check pauses the run for a person.

## Logout

Clicks Log out in the Roundcube top bar and checks that the sign-in form shows again.
