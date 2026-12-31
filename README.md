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
- Documents
- Public site and resident portal

Commons Console serves a single association per installation. The association's name, address and other particulars are settings and data entered at install time, not part of the code.

## What works today

The foundation: passwordless sign-in, PostgreSQL with reviewed migrations, a background worker, and 29 optional [capabilities](docs/CAPABILITIES.md) (jobs, email, file storage, audit log, payments and others) wired into an example application. Many of them will be removed as the real features take shape.

## Requirements

- [Bun](https://bun.sh) and Node.js in the versions pinned in [mise.toml](mise.toml)
- Docker with Compose, for PostgreSQL

## Run it locally

```bash
cp .env.example .env.local
bun install --frozen-lockfile
docker compose up -d postgres
bun run db:migrate
bun run jobs:migrate
bun run dev
```

Open <http://localhost:3000>. The database defaults in `.env.example` match `compose.yaml`.

There is no password login. Configure at least one way to sign in, in `.env.local`:

| Method | Settings |
| --- | --- |
| Link by email | `MAGIC_LINK_ENABLED=true` and the SMTP settings. `bun run email:dev:mailpit` starts a local inbox that never forwards mail. |
| OpenID Connect | `OIDC_DISCOVERY_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`. Callback: `http://localhost:3000/api/auth/callback/oidc` |
| GitHub | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`. Callback: `http://localhost:3000/api/auth/callback/github` |

A production start fails unless `DATABASE_URL`, a `BETTER_AUTH_SECRET` of at least 32 characters and a non-localhost `APP_BASE_URL` are set.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Capabilities](docs/CAPABILITIES.md)
- [Appearance and themes](docs/APPEARANCE.md)
- [Container preview](docs/CONTAINER-PREVIEW.md)
- [Keeping the PostgreSQL volume across upgrades](docs/POSTGRES-VOLUME-MIGRATION.md)
- [Contributing](CONTRIBUTING.md)

## License

[MIT](LICENSE)
