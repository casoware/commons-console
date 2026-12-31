# Architecture

## Request flow

`src/routes` holds the TanStack Router pages and HTTP handlers. Pages call typed server functions in `src/features`. Those functions restore the Better Auth session, validate input, enforce ownership in SQL and then use Drizzle. `src/db` is server-only; browser code never imports `src/db` or `src/lib/auth`.

Operations for external machine clients live under `/api/v1` as ordinary TanStack Start server routes. `src/integrations/api-platform` owns credential checks, the principal, error envelopes, operation metadata and OpenAPI generation; it is not a router. `/api/openapi.json` lists only registered external operations and `/docs/api` renders that document.

Authentication ends at `/api/auth/$`. Better Auth keeps users, accounts and sessions in PostgreSQL. `/app` restores the user in `beforeLoad` and redirects anonymous visitors. That redirect is a convenience: each query still includes the authenticated owner.

## Directories

| Path | Holds |
| --- | --- |
| `src/routes` | Pages and API endpoints |
| `src/features` | One folder per feature: UI, validation and server functions |
| `src/components` | Shared components |
| `src/lib` | Auth clients and small cross-cutting utilities |
| `src/db` | Schema and connection |
| `src/integrations/<name>` | Code of one capability, such as jobs, storage, email, webhooks, audit log, cache, observability |
| `drizzle` | Reviewed, generated migration history |
| `appearance` | Source of the theme; `src/theme.css` is generated from it |
| `capabilities` | Catalog, contracts and installable source of the optional capabilities |
| `scripts` | Operational tools, fixtures and smoke tests; the application does not import them |
| `infrastructure` | Configuration for local development services |
| `e2e` | Playwright tests |
| `fixtures` | Test data |

## Processes

One image runs three roles: the Node web server, the pg-boss worker, and one-shot migration commands. Migrations run explicitly before a release starts; neither the server nor the worker changes the schema. The worker uses the same PostgreSQL database in its own schema by default.

An application write and the job it triggers can commit in the same transaction, and so can an audit record. Realtime messages are sent after commit and only tell a client to fetch again.

`src/start.ts` registers telemetry before CSRF protection. Request bodies, URLs and payloads are not logged.

## Capabilities

The 29 capabilities are optional features that are all enabled in this repository at the moment. Each has a contract in `capabilities/<id>/CAPABILITY.md`; see [Capabilities](CAPABILITIES.md) for the model, dependencies and removal rules. Optional services (S3, SMTP, Valkey, payment and commerce providers) are contacted only when they are configured and used.
