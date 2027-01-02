# Contributing to Commons Console

Bug reports and pull requests are welcome. Open an issue before a larger change and agree on the approach first.

## Stack

TanStack Start and React, strict TypeScript, Bun for tooling, Node for the production server, PostgreSQL with Drizzle, Better Auth with emailed sign-in messages, passwords and second-factor verification, Tailwind CSS 4, shadcn-style components on Base UI, Tabler Icons, Docker Compose. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) describes how the parts fit together.

## Setup

Use the Bun and Node versions in [mise.toml](mise.toml), then follow [local setup](README.md#run-it-locally). Run the development worker alongside Vite for scheduled tasks and queued delivery. Use local mail capture for account setup.

## Checks

| Command | What it does |
| --- | --- |
| `bun run typecheck` | TypeScript |
| `bun run lint` | Biome checks. `bun run format` fixes formatting |
| `bun test` | Unit and integration tests with disposable PostgreSQL. Some fixtures create temporary databases. |
| `bun run capabilities:check` | Capability catalog, contracts and add-on metadata agree |
| `bun run theme:check` | Generated theme files match their source |
| `bun run test:e2e` | Playwright against the product through Vite or `E2E_BASE_URL` |
| `bun run test:fixtures` | Playwright against the isolated integration examples, in a database of their own. Set `FIXTURES_PORT` if port 3011 is taken |
| `bun run check` | Catalog, theme, lint, types, tests and build in one go |

Run checks appropriate to your change. For a focused test, pass a path such as `bun test src/features/access/access.integration.test.ts`. Never point tests or fixtures at a database, directory or mail server that holds real data.

## Rules

- Authorize reads and writes in SQL. Check the [current session, action, scope and effective office](docs/ARCHITECTURE.md#dated-authority) and any record-specific permissions. Check both sides of a link. Recheck authority for downloads and queued actions.
- `src/db` and `src/lib/auth` are server-only. Browser code never imports them.
- Browser features use TanStack server functions. Use native server routes for callbacks and authenticated file delivery.
- Export schema changes through `src/db/schema.ts`, run `bun run db:generate`, review the SQL and commit it with the generated metadata. Never use schema push. Keep foreign keys, indexes and timezone-aware timestamps. Keep the production startup lock around application and queue migrations.
- `drizzle/0000_baseline.sql` makes the whole schema. What Drizzle cannot generate (triggers, functions, some constraints, first rows) stands after the line `Written by hand`. Never edit a migration that a database has applied. Until the first production release the history may be made into a new baseline, on its own and not as part of a feature. The new one has to make the same schema, column order included, and keep the handwritten part, and databases that exist have to be carried over, as `src/db/adopt-baseline.server.ts` does. After that release no migration is replaced, and migrations only add.
- A development database from before the baseline does not migrate. Make a new one.
- Keep installation secrets in the ignored `.env.local` and use the [private installer](docs/SHARED-MAIL.md#connect-the-provider) for shared mailbox credentials. Treat `VITE_` variables as public. Keep credentials, request bodies, mail, ballots, codes and sign-in links out of logs.
- Use the generators for `src/routeTree.gen.ts`, `src/theme.css`, `src/appearance-policy.ts` and `capabilities/*/add-on.json`.
- Keep money in integer USD cents. Use the [journal service](docs/ACCOUNTING.md#integration) to post balanced entries in the source transaction and correct them with linked reversals.
- Store restricted files outside the web root. Preserve record history and audit the acting person and office separately.
- Support light and dark mode, keyboard use, visible focus and phone layouts.
- No real people, addresses, associations or account data in code, tests, fixtures, screenshots or issues. Use invented data.
- Add a dependency only when the platform or an existing one does not do the job, and pin new ones exactly.

## Capabilities

A capability is a reusable integration with its own contract. Domain services and application-specific jobs belong in the application. [docs/CAPABILITIES.md](docs/CAPABILITIES.md) explains the model.

- `capabilities/catalog.json` lists them all. `capabilities/<id>/CAPABILITY.md` is the contract.
- `capabilities/<id>/.add-on/` is the installable source, and `capabilities/<id>/add-on.json` is compiled from it with `bun run add-ons:compile <id>`.
- The same files also run in the application under `src/`, `scripts/` and elsewhere. When you change one copy, change the other, copy `CAPABILITY.md` to `.add-on/assets/capabilities/<id>/`, compile, and run `bun run capabilities:check`.
- `bun run add-ons:test <id>` installs the add-on into a disposable application, checks it, removes it and builds again.
- Until the first production release, removing a feature also drops its tables and code, with a migration that refuses to run while they hold rows. After that release, migrations only add.

## Commits and pull requests

- [Conventional Commits](https://www.conventionalcommits.org): `feat:`, `fix:`, `docs:`, `chore:` and so on, with an optional scope. The subject says what changed.
- Keep a pull request to one topic and say how you checked it.
- `CHANGELOG.md` and `VERSION` are written by the release workflow. Do not edit them.

By contributing you agree that your work is released under the [MIT License](LICENSE).
