# Commons Console

A self-hosted application for one homeowners association. It is meant to run the association's records, money, mail and meetings in one place, on a server the association controls.

> **Early and under construction.** The features below are planned. What the repository contains today is the technical foundation they will be built on. Do not use it for real association data yet.

## Planned

- Roster of homes, owners and residents
- Assessments and invoices
- Payments
- Accounting
- Vendors
- Shared mail
- Forms
- Meetings and voting
- Public site and resident portal

Commons Console serves a single association per installation. The association's name, address and other particulars are settings and data entered at install time, not part of the code.

## What works today

Sign in with a password and a second factor. The overview shows the records and actions available in your current role. Switch to your personal account for resident invitations and home details. The application uses private local files, PostgreSQL migrations, background jobs, email and audit logs. Integration examples run in a separate browser fixture. The [capability catalog](docs/CAPABILITIES.md) distinguishes active integrations from standalone add-ons.

### Document library

After sign-in, open **Documents** and select one or more files up to 16 MiB each. Choose a category and optional folder, dates and reminder. Files start private. Open **Versions** to add a revision. Reusing a filename on the main list creates a separate document.

A publisher with append permission can approve a version for an audience, then publish or withdraw it. A new draft leaves the previous release available. **Public records** lists effective public releases while visitor access is enabled. **Only due reminders** shows reminders for versions you can update. The checklist tracks current releases by category.

See [Document access](docs/ARCHITECTURE.md#document-access) for publishing permissions, search, previews and exports. Back up the private files and database together.

## Requirements

- [Bun](https://bun.sh) and Node.js in the versions pinned in [mise.toml](mise.toml)
- Docker with Compose, for PostgreSQL

## Run it locally

```bash
cp .env.example .env.local
bun install --frozen-lockfile
docker compose --env-file .env.local -p commons-console-dev up -d --wait postgres
bun run db:migrate
bun run jobs:migrate
bun run dev
```

Open <http://localhost:3000>. The database defaults in `.env.example` match `compose.yaml`.

### Sign-in and recovery

Public registration is closed. Provision each named account from the server. Set up SMTP in `.env.local` before provisioning. For local development, run `bun run email:dev:mailpit`, set `SMTP_HOST=127.0.0.1`, `SMTP_PORT=1025`, `SMTP_SECURITY=opportunistic` and `EMAIL_FROM_ADDRESS=sender@example.test`, then restart the development server.

Supply a name and email on standard input. For example, to create a development account, run

```bash
printf '%s\n' '{"name":"Sample Member","email":"member@example.test"}' | bun run auth:provision
```

In a running application container use `docker compose --env-file .env.local exec -T app node .output/provision-account.mjs` with the same input. Repeating the ordinary command sends a new setup email without changing the existing name or granting any role.

To nominate the first administrator, confirm the recipient’s identity and add `"administrator":true` to that account’s input object. An existing account must match both name and email. The database accepts one nomination per installation, even if delivery fails. Resend without the administrator field.

Open the email in [local Mailpit](http://127.0.0.1:8025) or the configured mailbox. The link expires in 30 minutes. Setting a password confirms access to that address. Sign in with the new password, enter the setup key into a time-based authenticator app, save the single-use recovery codes separately and verify a six-digit code.

The nominee selects **Accept administration** after signing in and verifies the displayed identity before accepting. Open **Settings** to save the association name, logo, contact and remittance details, notice channels and billing defaults. Use a PNG up to 256 KB and 2048 pixels per side. Leave unconfirmed dates and amounts blank. Saving does not send notices, bill properties or authorize payments. The correspondence directory has no effect on permissions.

**Forgot password?** sends a fresh setup link. Resetting the password revokes existing sessions and keeps the authenticator requirement. Select your email in the application header to sign out other devices or replace recovery codes. Keep the installation’s authentication secret safe and stable. It protects the stored authenticator data.

Google and Facebook are optional sign-in methods. Set both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, or both `FACEBOOK_CLIENT_ID` and `FACEBOOK_CLIENT_SECRET`. Register the callback URL formed from `APP_BASE_URL` plus `/api/auth/callback/google` or `/api/auth/callback/facebook`. Sign in with a password and a second factor first, then link a matching provider account under Account security. Social sign-in still requires a second factor.

## Running in production

Production Compose runs the application and PostgreSQL. The app migrates the database and starts its job handlers before accepting requests. Set a new random hexadecimal `POSTGRES_PASSWORD`, a separate `BETTER_AUTH_SECRET` of at least 32 characters, an HTTPS `APP_BASE_URL` and SMTP settings. Compose builds `DATABASE_URL` from the PostgreSQL settings. Keep both named volumes and follow the [deployment and recovery instructions](docs/DEPLOYMENT.md).

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Capabilities](docs/CAPABILITIES.md)
- [Appearance and themes](docs/APPEARANCE.md)
- [Container preview](docs/CONTAINER-PREVIEW.md)
- [Keeping the PostgreSQL volume across upgrades](docs/POSTGRES-VOLUME-MIGRATION.md)
- [Contributing](CONTRIBUTING.md)

## License

[MIT](LICENSE)

## Offices and access

The first administrator can manage settings and the access register. Grant operational permissions explicitly under **Offices and access**. Add an officer position or committee, appoint a person with a dated term, then grant individual actions to that position. Use **Acting as** to switch between the personal account and a current position. Times in the register are UTC. A new term can start at the exact end of its predecessor. To leave an office vacant, let the term end or revoke it.

A temporary delegate receives one office action within its existing term. Ending the appointment or permission also stops the delegation. Before transferring administration, verify the successor’s named account and grant it **administrator** with **access · manage**. The successor can then revoke the previous administrator’s grant. You cannot revoke your own administration.
