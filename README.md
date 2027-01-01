# Commons Console

Commons Console is a self-hosted application for one homeowners association. Residents use **My homes** to manage contact preferences, see balances and follow requests. Volunteers sign in individually and switch to an office to work on association records. The public site shows material released to visitors.

![Treasurer review for a sample association, with fund figures and a list of exceptions to work through](docs/images/treasurer-review.png)

| | |
| --- | --- |
| ![Property list with addresses, owners and occupancy](docs/images/properties.png) | ![My homes for a resident, with the balance, next due date and open votes](docs/images/resident-my-homes.png) |
| ![Activity timeline for a snow removal vendor: service notes, payment, bill, contract and agreement](docs/images/vendor-timeline.png) | ![An open recorded vote with its quorum count and eligible properties](docs/images/recorded-vote.png) |

The screenshots show a made-up association.

## Workflows

| Area | What you can do |
| --- | --- |
| Properties | Register homes, co-owners, residents and representatives with effective dates. Invite a person and approve their claim to a home. |
| [Billing](docs/BILLING.md) | Preview assessments against the active roster, issue invoices, record receipts and deposits, review overdue installments and accept optional online payments. |
| [Accounting](docs/ACCOUNTING.md) | Post balanced entries by fund, compare budgets, import and reconcile statements, review exceptions and close a period. |
| [Vendors](docs/VENDORS.md) | Compare bids, record decisions, track service and renewals, approve bills and trace payments to the bank register. |
| [Shared mail](docs/SHARED-MAIL.md) | Sync Inbox and Sent, assign conversations, record calls or letters and link correspondence to authorized records. |
| [Website and forms](docs/ARCHITECTURE.md#website-and-forms) | Publish sections, collect submissions, route reviews and follow up privately. Handle [fees, closing statements and title changes](docs/CLOSINGS.md) separately. |
| [Meetings](docs/MEETINGS.md) | Publish announcements, manage agendas and minutes, assign annual tasks and run [votes](docs/VOTING.md). |
| [Documents](#document-library) | Preserve revisions, publish to selected audiences and track expiry. |
| [Migration and records custody](docs/MIGRATION-PREVIEWS.md) | Reconcile source files, apply confirmed batches and export scoped records with attachments and checksums. |

**Operating limits.** The ledger uses USD and accrual accounting. Bank feeds and direct Stripe payments are optional. Manual entry, statement imports and paper receipts work independently. Charges, penalties and automatic payments require explicit setup. Binding votes require adopted rules and approval. Ballots cast in the application are attributable in the database. Secret ballots are cast and counted outside it.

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

Open <http://localhost:3000>. In a second terminal, run `bun run jobs:worker` from the same directory for scheduled work and queued delivery. The development database settings are for disposable local use. Keep this Compose project separate from production.

### Sign-in and recovery

Public registration is closed. Provision the superuser from the server. Set up SMTP in `.env.local` before provisioning. For local development, run `bun run email:dev:mailpit`, set `SMTP_HOST=127.0.0.1`, `SMTP_PORT=1025`, `SMTP_SECURITY=opportunistic` and `EMAIL_FROM_ADDRESS=sender@example.test`, then restart the development server and worker.

For the superuser only, verify the name and address and include `"administrator":true` on standard input. For a disposable local account, run

```bash
printf '%s\n' '{"name":"Sample Administrator","email":"member@example.test","administrator":true}' | bun run auth:provision
```

The database accepts one superuser nomination, even if mail delivery fails. Omit the administrator field to resend a setup message or provision an ordinary account. Repeating the ordinary command preserves the existing name and grants. See [first start](docs/DEPLOYMENT.md#first-start) for provisioning in a running container.

Open the email in [local Mailpit](http://127.0.0.1:8025) or the configured mailbox. The link expires in 30 minutes. Setting a password confirms access to that address. Sign in with the new password. A superuser or officer then scans the QR code with an authenticator app, saves the single-use recovery codes separately and verifies a six-digit code. Residents need neither a password nor an authenticator. They sign in with a link or code sent by email. Both need the job worker running in development.

The nominee selects **Accept administration** after signing in and verifies the displayed identity before accepting. Open **Settings** to save the association name, logo, contact and remittance details, notice channels and billing defaults. Use a PNG up to 256 KB and 2048 pixels per side. Leave unconfirmed dates and amounts blank. Saving does not send notices, bill properties or authorize payments. The correspondence directory has no effect on permissions.

**Forgot password?** sends a fresh setup link. Resetting the password revokes existing sessions and keeps the authenticator. Open **Account security** to change the email address, password, authenticator or recovery codes and to sign out other devices. Keep the installation’s authentication secret safe and stable. It protects the stored authenticator data and encrypted provider credentials. [Sign-in and account recovery](docs/ACCOUNT-RECOVERY.md) covers lost authenticators and a server command for when every superuser is locked out.

Google and Facebook are optional sign-in methods. Set both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, or both `FACEBOOK_CLIENT_ID` and `FACEBOOK_CLIENT_SECRET`. Register the callback URL formed from `APP_BASE_URL` plus `/api/auth/callback/google` or `/api/auth/callback/facebook`. Sign in first, then link a matching provider account under Account security. Officers still need their second factor.

## Offices and access

The superuser can manage settings and the access register. Somebody else can [help people with their accounts](docs/guide/offices.md#superuser-and-administrator) as an Administrator, without these rights. Grant operational permissions explicitly under **Offices and access**. Add an officer position or committee, appoint a person with an expected end of the term, then apply a preset to that position or grant individual rights. The presets are examples to review and edit first. Somebody who also owns a home switches between **Board member** and **Homeowner** at the top of the screen. Somebody who also helps with accounts finds **Administrator** there, and a superuser finds **Superuser**. Times are in the time zone of the browser. Access lasts until a person ends it: a term past its expected end stays in force and is listed for a decision. A successor can take over from the present holder. To leave an office vacant, end the term.

A temporary delegate receives one office action until a chosen day. Ending the appointment or permission also stops the delegation. Before transferring the superuser account, verify the successor’s named account and grant it the role **A person, by name** with **access · manage**. The successor can then revoke the previous superuser’s grant. You cannot revoke your own, and the last superuser stays.

Use **Properties** to invite residents. A recipient follows the setup email if needed, then signs in and claims the invitation in **My homes**. An authorized reviewer other than the claimant must approve the claim. Billing contacts and account names alone confer no household access.

## Document library

After sign-in, open **Documents** and select one or more files up to 16 MiB each. Choose a category and optional folder, dates and reminder. Only the office under **Kept by** can open them until they are released. Uploading needs the `documents.correct` right in the office you act in. Open **Versions** to add a revision. Reusing a filename on the main list creates a separate document.

Anyone acting in that office with `documents.publish` can approve a version for an audience, then publish or withdraw it. A successor takes over with the office. A release can name one committee or officer, or all of them. A new draft leaves the previous release available. **Public records** lists effective public releases while visitor access is enabled. **Only due reminders** shows reminders for documents you can manage. An administrator can move documents to another office under **Which office keeps each document**. The checklist tracks current releases by category.

See [Document access](docs/ARCHITECTURE.md#document-access) for publishing permissions, search, previews and exports. Back up the private files and database together.

## Running in production

Production Compose runs the application and PostgreSQL. The app migrates the database and starts its job handlers before accepting requests. Set a new random 64-character hexadecimal `POSTGRES_PASSWORD`, a separate `BETTER_AUTH_SECRET` of at least 32 characters, an HTTPS `APP_BASE_URL` and SMTP settings. Compose builds `DATABASE_URL` from the PostgreSQL settings. Back up PostgreSQL and the private file volume together. Follow [deployment and recovery](docs/DEPLOYMENT.md) to verify a restore and record the result in **Operations**. A records export covers only the selected scope.

## Documentation

**[Documentation site](https://casoware.github.io/commons-console/)**: [install and update](https://casoware.github.io/commons-console/install/), [first setup](https://casoware.github.io/commons-console/first-setup/) and [limits](https://casoware.github.io/commons-console/limits/).

Reference files in this repository:

- [Architecture](docs/ARCHITECTURE.md)
- [Capabilities](docs/CAPABILITIES.md)
- [Appearance and themes](docs/APPEARANCE.md)
- [Container preview](docs/CONTAINER-PREVIEW.md)
- [Keeping the PostgreSQL volume across upgrades](docs/POSTGRES-VOLUME-MIGRATION.md)
- [Contributing](CONTRIBUTING.md)

## License

[MIT](LICENSE)
