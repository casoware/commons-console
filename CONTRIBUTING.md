# Contributing to Commons Console

Bug reports and pull requests are welcome. The project is at an early stage, so open an issue before a larger change and agree on the approach first.

## Stack

TanStack Start and React, strict TypeScript, Bun for tooling, Node for the production server, PostgreSQL with Drizzle, Better Auth without passwords, Tailwind CSS 4, shadcn-style components on Base UI, Tabler Icons, Docker Compose. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) describes how the parts fit together.

## Setup

Use the Bun and Node versions in [mise.toml](mise.toml), then follow "Run it locally" in the [README](README.md).

## Checks

| Command | What it does |
| --- | --- |
| `bun run typecheck` | TypeScript |
| `bun run lint` | Biome; `bun run format` fixes formatting |
| `bun test` | Unit and integration tests; the integration tests need a migrated PostgreSQL |
| `bun run capabilities:check` | Capability catalog, contracts and add-on metadata agree |
| `bun run theme:check` | Generated theme files match their source |
| `bun run test:e2e` | Playwright against a running application |
| `bun run check` | Catalog, theme, lint, types, tests and build in one go |

Run the checks that apply to your change; CI runs all of them. Never point tests or fixtures at a database, bucket or mail server that holds real data.

## Rules

- Authorize on the server. Every query and mutation enforces ownership in SQL; a protected route is not authorization.
- `src/db` and `src/lib/auth` are server-only. Browser code never imports them.
- Browser features use TanStack server functions. External machine clients use the versioned routes under `/api/v1`, which share their Zod schemas with the OpenAPI document.
- Change the schema in `src/db/schema.ts`, run `bun run db:generate`, review the SQL and commit it. Never edit a migration that has been applied, never use schema push, and never migrate during application start.
- Secrets stay in the ignored `.env.local`. Only `VITE_`-prefixed settings reach the browser. Never log credentials, request bodies, message contents or sign-in links.
- Do not edit generated files by hand: `src/routeTree.gen.ts`, `src/theme.css`, `src/appearance-policy.ts`, `capabilities/*/add-on.json`.
- Support light and dark mode, keyboard use and visible focus.
- No real people, addresses, associations or account data in code, tests, fixtures, screenshots or issues. Use invented data.
- Add a dependency only when the platform or an existing one does not do the job, and pin new ones exactly.

## Capabilities

A capability is an optional feature with its own contract. [docs/CAPABILITIES.md](docs/CAPABILITIES.md) explains the model.

- `capabilities/catalog.json` lists them all. `capabilities/<id>/CAPABILITY.md` is the contract.
- `capabilities/<id>/.add-on/` is the installable source, and `capabilities/<id>/add-on.json` is compiled from it with `bun run add-ons:compile <id>`.
- For enabled capabilities, the same files also run in the application under `src/`, `scripts/` and elsewhere. When you change one copy, change the other, copy `CAPABILITY.md` to `.add-on/assets/capabilities/<id>/`, compile, and run `bun run capabilities:check`.
- `bun run add-ons:test <id>` installs the add-on into a disposable application, checks it, removes it and builds again.
- Removing a capability from the application never drops its tables or deletes applied migrations.

## Commits and pull requests

- [Conventional Commits](https://www.conventionalcommits.org): `feat:`, `fix:`, `docs:`, `chore:` and so on, with an optional scope. The subject says what changed.
- Keep a pull request to one topic and say how you checked it.
- `CHANGELOG.md` and `VERSION` are written by the release workflow. Do not edit them.

By contributing you agree that your work is released under the [MIT License](LICENSE).
