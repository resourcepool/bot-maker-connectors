# AWS

Signs in to the [AWS Management Console](https://console.aws.amazon.com/) as the **root user** of an account (its email address).

## Install

Create an instance with:

- `aws_email`: the root user email address;
- `aws_password`: the root user password;
- `aws_otp`: the root user MFA code from the authenticator app, e.g. the one-time password field of the account's 1Password item. Without it, a person types the code.

IAM users (account ID, user name) are not covered yet.

## Sign-in

- The Login opens the console, which sends to the AWS sign-in; it clicks "Sign in using root user email", types the email address, then the password, then the MFA code.
- AWS's security check ("Making sure it's you": Verify and a puzzle, or the characters of an image) pauses the run for a person. API runs fail at that point.
- The session is checked on https://console.aws.amazon.com/console/home: a redirect to `signin.aws.amazon.com` means signed out. The browser profile keeps the session (AWS ends a root session after some hours).

## Logout

Opens the account menu (top right of the console), clicks Sign out and checks that the console sends to the sign-in.
