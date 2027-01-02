# Reusable capabilities

## Capability model

The application separates its always-present baseline from optional reusable capabilities.

- **Baseline:** framework, TypeScript/Bun/Node tooling, PostgreSQL/Drizzle, Better Auth with emailed sign-in messages, passwords and a second factor for officers, styling/components, containers, and testing.
- **Capability:** an independently installable feature contract with implementation assets, dependencies, operational impact, verification, and removal guidance.
- **Reference application:** the root application in this repository. It enables every capability in the catalog, as listed in `referenceApplication.enabledCapabilities`.
- **Generated consumer:** a clean application scaffold. It receives a capability only when the capability is explicitly selected or installed.

The presence of `capabilities/<id>/.add-on` in this repository means the add-on can be authored and tested here. It does not make that capability part of every generated consumer.

`defaultInstalled` has one definition: whether a clean base/generated consumer receives the capability without explicitly selecting or installing it. It does not describe the root reference application.

## Completed capabilities

The catalog lists the fourteen add-ons the application uses. Each is opt-in for clean consumers.

| ID | TanStack add-on ID | Status | Reference app | Default installed | Official add-on dependencies | Reusable capability requirements | External | Contract |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `jobs` | `postgres-jobs` | Done | Enabled | No | `drizzle` | None | PostgreSQL | [Jobs](https://github.com/casoware/commons-console/blob/main/capabilities/jobs/CAPABILITY.md) |
| `observability` | `observability` | Done | Enabled | No | None | None | Optional OTLP | [Observability](https://github.com/casoware/commons-console/blob/main/capabilities/observability/CAPABILITY.md) |
| `data-table` | `data-table` | Done | Enabled | No | None | None | None | [Data Table](https://github.com/casoware/commons-console/blob/main/capabilities/data-table/CAPABILITY.md) |
| `rich-text` | `rich-text` | Done | Enabled | No | None | None | None | [Rich Text](https://github.com/casoware/commons-console/blob/main/capabilities/rich-text/CAPABILITY.md) |
| `charts-visualization` | `charts-visualization` | Done | Enabled | No | None | None | None | [Charts / Visualization](https://github.com/casoware/commons-console/blob/main/capabilities/charts-visualization/CAPABILITY.md) |
| `email` | `email` | Done | Enabled | No | None | None | SMTP only when used; optional Mailpit | [Email](https://github.com/casoware/commons-console/blob/main/capabilities/email/CAPABILITY.md) |
| `webhooks` | `webhooks` | Done | Enabled | No | `postgres-jobs` | Jobs | Remote endpoints when used | [Webhooks](https://github.com/casoware/commons-console/blob/main/capabilities/webhooks/CAPABILITY.md) |
| `audit-log` | `audit-log` | Done | Enabled | No | `drizzle` | None | PostgreSQL | [Audit Log](https://github.com/casoware/commons-console/blob/main/capabilities/audit-log/CAPABILITY.md) |
| `search` | `search` | Done | Enabled | No | `drizzle` | None | PostgreSQL only | [Search](https://github.com/casoware/commons-console/blob/main/capabilities/search/CAPABILITY.md) |
| `realtime` | `realtime` | Done | Enabled | No | None | None | None | [Realtime](https://github.com/casoware/commons-console/blob/main/capabilities/realtime/CAPABILITY.md) |
| `notifications` | `notifications` | Done | Enabled | No | `postgres-jobs` | Jobs | Optional ntfy; optional Email adapter | [Notifications](https://github.com/casoware/commons-console/blob/main/capabilities/notifications/CAPABILITY.md) |
| `import-export` | `import-export` | Done | Enabled | No | `postgres-jobs` | Jobs | Private local directory | [Import / Export](https://github.com/casoware/commons-console/blob/main/capabilities/import-export/CAPABILITY.md) |
| `stripe` | `stripe` | Done | Enabled | No | `postgres-jobs`, `webhooks` | Jobs, Webhooks | Stripe on use | [Stripe](https://github.com/casoware/commons-console/blob/main/capabilities/stripe/CAPABILITY.md) |
| `authorization` | `authorization` | Done | Enabled | No | `better-auth`, `drizzle` | None | None additional | [Authorization](https://github.com/casoware/commons-console/blob/main/capabilities/authorization/CAPABILITY.md) |

Run `bun run capabilities:status` to render these facts from the catalog and current add-on source.

## Installing a capability

The distributable for each completed capability is the committed `capabilities/<id>/add-on.json`. TanStack CLI consumes custom add-ons by URL. Use a URL for the compiled JSON—such as the raw file in this repository—and run the command in a TanStack CLI scaffold that has `.cta.json` metadata.

To create a clean application with Jobs:

```bash
bunx @tanstack/cli@0.71.0 create my-app \
  --framework React \
  --package-manager bun \
  --add-ons https://raw.githubusercontent.com/casoware/commons-console/main/capabilities/jobs/add-on.json \
  --add-on-config '{"drizzle":{"database":"postgresql"}}' \
  --no-git --no-intent --yes
```

For an existing TanStack CLI-created application, run from its root:

```bash
bunx @tanstack/cli@0.71.0 add https://raw.githubusercontent.com/casoware/commons-console/main/capabilities/jobs/add-on.json
```

Replace the URL to select another capability. Webhooks, Notifications, Import / Export and Stripe need the dependency transport described below. Review the resulting diff, configure its environment, apply any declared migrations, and run its `CAPABILITY.md` verification. Observability has no migrations or database dependency. The repository's `bun run add-ons:test <id>` harness serves the same compiled JSON locally and verifies the clean-create flow in a disposable scaffold.

Official TanStack add-on dependencies are resolved by the CLI:

- Jobs declares `dependsOn: ["drizzle"]` because it needs an actual configured Drizzle integration.
- Observability declares `dependsOn: []`; its clean fixture proves signals and real optional OTLP export without Jobs, authentication, or a database integration.
- Email declares `dependsOn: []`; a backendless fixture types/builds with SMTP absent, tests real Mailpit SMTP/Chaos, then removes runtime/packages and rebuilds. Better Auth and telemetry are root-only integrations, never clean-consumer requirements.
- Webhooks declares `dependsOn: ["postgres-jobs"]`; the generic transport resolves custom Jobs and transitive official Drizzle dependencies.
- Audit Log declares `dependsOn: ["drizzle"]`; the fixture proves real migrations, coupled transactions and retained history on removal.
- Search declares `dependsOn: ["drizzle"]`; it installs only helpers/smoke/docs. Domains define their generated vector/GIN and create a new reviewed migration. Disposable fixture SQL is never a production model.

These IDs are framework add-on dependencies. They are not entries in the reusable capability `requires` graph. Webhooks requires Jobs; optional integrations remain independent.

## Disabling or removing a capability

Removal has two distinct scopes.

### Remove from the application

Remove the runtime/integration files, application-specific package dependencies and scripts, process/container wiring, tests, and shared-file registrations listed in the capability contract. Remove the capability ID from `referenceApplication.enabledCapabilities` because the root-like application no longer integrates it.

In an application with records to keep, retain database tables, schemas, and committed migration history by default. Removing code is not authorization to destroy data. For an already-deployed application, any later database deletion must be a new, explicitly reviewed migration.

Each capability contract lists what to remove.

### Prune add-on authoring source

After the application no longer uses a capability and nobody will reinstall, distribute or develop it here, you may also:

1. Delete `capabilities/<id>/`.
2. Delete its catalog entry and every reference to its ID in other entries, in their contracts and in their `test/clean-install.json`. If a planned capability still needs the ID, keep the entry with status `deferred` and remove implementation-only fields such as scripts, environment, migrations, runtime services, documentation path, and `tanstackAddOn`.
3. Update user-facing docs.
4. Run `bun run capabilities:check`.

This pruning is repository maintenance, not application uninstall behavior.

TanStack CLI currently has no automatic uninstall transaction for custom add-ons. Installing an add-on does not give the CLI enough semantic information to reverse arbitrary later TypeScript edits, so this repository does not pretend otherwise.

## Shared-file caveat

Additive capabilities such as Jobs are comparatively straightforward: they mostly add owned files and scripts around a baseline integration.

Authorization also brings its own copies of `src/lib/auth.ts`, `src/db/schema.ts` and the first migration. Its clean-scaffold installation is tested, but the official custom add-on format copies assets rather than semantically merging TypeScript. Installing it into an already-customized application therefore requires review of those files, migrations, and navigation/route integration. The same review is required during removal.

This caveat is why the repository provides exact manual instructions instead of a brittle general-purpose uninstaller.

Observability owns an initial `src/start.ts` middleware registration. Review/merge any existing Start configuration and preserve explicit CSRF middleware. Its independent assets contain no Jobs imports; optional integrations live only in reference application route/worker wiring. The existing database-backed readiness endpoint retains its status/HTTP contract with additive safe metadata.

## Dependency handling

- **Requires:** a hard dependency on another reusable capability. The capability must not claim to work without it.
- **Integrates with:** an optional enhancement. Its absence must not prevent core operation.
- **External:** infrastructure or a remote service outside the reusable capability catalog.
- **Baseline requirement:** an always-present foundation, not a reusable capability edge.
- **TanStack add-on `dependsOn`:** a framework installation dependency resolved by the CLI, distinct from `requires`.

Hard capability dependencies stay sparse and acyclic. Optional integrations never become hard requirements merely because they are common companions.

## Verification

```bash
bun run capabilities:status
bun run capabilities:check
bun run add-ons:test jobs
bun run add-ons:test observability
bun run add-ons:test webhooks
bun run check
```

Then run the capability-specific database and worker smoke commands described in each `CAPABILITY.md`.

## Webhooks

Webhooks is complete and enabled in the reference application. Its add-on declares `dependsOn: ["postgres-jobs"]`. CLI 0.71 changes custom IDs to URLs, so direct raw JSON cannot resolve the stable custom dependency ID. Run `bun scripts/add-ons.ts serve webhooks`, then use its printed `--add-ons` argument with PostgreSQL Drizzle config. The local transport maps catalog dependency IDs to served URLs without changing retained artifacts. The generic catalog harness handles that ordering for `bun run add-ons:test webhooks`. Review the shared Jobs registry composition in customized applications. See [contract](https://github.com/casoware/commons-console/blob/main/capabilities/webhooks/CAPABILITY.md). No Audit Log or Observability requirement.

## Audit Log

Audit Log is optional and needs only baseline PostgreSQL/Drizzle; Authentication is application actor wiring. Its official add-on declares `dependsOn: ["drizzle"]` and no consumer dependencies. It owns schema/API source, reviewed SQL and a clean install/removal fixture. Application features append safe records in the same transaction as the change. See [the contract](https://github.com/casoware/commons-console/blob/main/capabilities/audit-log/CAPABILITY.md).

The clean scaffold gets a Drizzle config overlay including the baseline and capability schema plus an initial audit migration. Existing customized applications must manually register the owned schema and generate a new reviewed migration in their existing history; do not overwrite config or applied journals. No semantic merger/uninstaller is provided. Code removal retains audit schema/history. Operator destructive removal requires a new explicit migration. Jobs and business consumers remain optional; Audit Log is separate from Observability and supplies no query authorization/UI.

Verification: `bun run add-ons:test audit-log`, `bun run audit-log:smoke`, and real PostgreSQL tests under `src/integrations/audit-log` and `fixtures/projects/audit.integration.test.ts`.

## Shared-file preflight and reviewed composition

Run `bun run add-ons:preflight <id ...>` before combining custom add-ons. It exits nonzero for unreviewed shared files (including journals/config); it never merges files or applies migrations. Webhooks' `installation.json` records its reviewed Jobs registry overlay, permitted only for its hard dependency. Existing customized applications still require manual diff review even when this check passes. `bun run add-ons:test:composition` proves a reviewed Jobs, Audit Log, Search and Notifications clean consumer using this application's unified migration history; it is a fixture, not an installation or upgrade command for a deployed application. Public semantic upgrade/merge support remains deferred.

## Search ownership

Search requires baseline PostgreSQL/Drizzle and no capability. Jobs remains an optional future integration. Application tables own authorization and typed equality filters. Compose owner predicates with explicit `simple` FTS, validate query/page/cursor input, keep descending rank/timestamp/ID order, and retain exact database rank/time for continuation. No generic public table-search function or universal search_documents table is installed. Query text stays out of logs/spans/metric labels; the sample Projects domain uses a session-scoped POST function. See the [contract](https://github.com/casoware/commons-console/blob/main/capabilities/search/CAPABILITY.md) for helpers and defaults.

## Realtime and Notifications

These remain two independent `defaultInstalled: false` add-ons. Realtime has no custom hard dependency; Notifications requires only Jobs (`postgres-jobs` in official add-on metadata). The reference enables both. Realtime uses Node-native Nitro/H3/CrossWS WebSocket and SSE adapters; `REALTIME_TRANSPORTS` defaults to `sse`. Choose SSE, WebSocket or both explicitly, and remove unused route wiring when appropriate. WebSocket v1 has the same server→client event semantics and no generic RPC/client-command protocol.

The reusable Realtime consumer includes reviewed provider-neutral Nitro Vite configuration, both route adapters and a default-deny application authorizer. Adapt the config with existing Vite plugins when installing into a customized app. Supply the existing human cookie session and authorized exact channels before accepting; no arbitrary logged-in subscriptions, query tokens or machine keys. The reference shares its process hub between Nitro and Start module runners; restart development after registry changes.

Notifications owns durable records/read state and uses caller DB/transaction executors. Its independent adapter registry starts empty. Creating a sample Project couples domain write, Audit and notification row in one transaction, then emits only `{notificationId}` after commit; Realtime failure cannot undo persistence. The `/app/notifications` view refetches on connection/reconnection and uses recipient-authorized server functions; rendering escapes plain text. Optional Email delegates to existing Email; optional ntfy is resolved at execution. Jobs stores only notification ID/channel. Delivery completion includes a business outcome and is not an external-delivery guarantee.

`0004_tough_mindworm.sql` is the new additive reviewed root migration; previously applied files remain unchanged. Notifications removal retains schema/validation types, table/data, migrations and Jobs; Realtime removal has no database/external-data effect. See the two contracts for exact limits and removal edits. Generic completed-add-on discovery covers both clean fixtures; root verification additionally tests real cookie auth and Node-worker SMTP/ntfy delivery.

The integrated migration journal retains both original additive SQL files and timestamps: Search is entry 4 (`0004_search`) and Notifications entry 5 (`0004_tough_mindworm`). Snapshot 0004 remains Search; snapshot 0005 combines both schemas and links to snapshot 0004. Applied baseline migrations are unchanged. Branch-specific deployed databases must be reviewed against their recorded migration history before upgrade.

Import / Export is completed: [contract](https://github.com/casoware/commons-console/blob/main/capabilities/import-export/CAPABILITY.md). It requires Jobs and a writable private directory. Notifications and Audit remain optional. Clean consumers remain opt-in.

## Stripe

Stripe is an optional authored/compiled add-on (`stripe`, default installed: No), requiring Jobs and Webhooks. It is completed and reference-enabled after full combined lifecycle, browser, canonical container and worker verification. Local SDK/protocol/persistence fixtures establish the supported contract; no sandbox/live payment or financial certification is implied. Use `bun run add-ons:test stripe` for independent install/runtime/remove/rebuild and see the [Stripe contract](https://github.com/casoware/commons-console/blob/main/capabilities/stripe/CAPABILITY.md) for authorization, immutable write replay, callback durability and retained-data removal.

## Integrated provider migration history

The combined root journal preserves entries 0–7 and their SQL/timestamps. Provider SQL is additive, with contiguous journal indices and cumulative snapshots:

- Index 8: `0009_invoice_ninja_v1.sql`, snapshot `0008_snapshot.json`.
- Indices 9–11: `0011_stripe_v1.sql`, `0012_stripe_recovery.sql`, `0015_stripe_receipt_conflicts.sql`, snapshots `0009_snapshot.json`–`0011_snapshot.json`.
- Indices 12–13: `0013_medusa_v1.sql`, `0014_medusa_receipt_conflicts.sql`, snapshots `0012_snapshot.json`–`0013_snapshot.json`.

Snapshot links continue from `0007_snapshot.json`, retaining every preceding schema at each step. SQL filename prefixes deliberately differ from journal indices; `0008` and `0010` are unused SQL prefixes. Do not reorder by filename, rewrite applied SQL or substitute branch-local metadata. Existing branch-specific deployments require an operator review of recorded migration history before upgrading. Clean add-on consumers retain their own provider-local migration journals. The production application coordinates both migrations at startup. Removal preserves the combined history and data.

- Data Table (`data-table`, done, reference-enabled, optional) has no hard dependencies and uses native v9 controlled or internal state. The reference verification imports the authored component and runs the shared SSR/interactive fixture; clean consumers install the same component through the add-on. Hosted real-browser and full lifecycle verification passed. See the [contract](https://github.com/casoware/commons-console/blob/main/capabilities/data-table/CAPABILITY.md).

Rich Text (`rich-text`): completed, reference-enabled, `defaultInstalled: false`, no hard dependencies/services/migrations. Safe JSON/SSR and caller-owned persistence. [Contract](https://github.com/casoware/commons-console/blob/main/capabilities/rich-text/CAPABILITY.md).

## Sample domain

`fixtures/projects` holds a small Projects domain with owner checks, audit records, search, notifications and CSV transfers. The integration examples and the audit, authorization and search tests use it. It is not part of the application: `bun run test:fixtures` copies it into a temporary project, and container builds leave it out.

## Tables of removed integrations

The application started from a template with more integrations. Their code is gone, and `0062_drop_template_tables` drops their tables. The migration refuses to run while one of them holds rows. The files that created them stay in the migration history.

Until the first production release, a feature that is removed here takes its tables along in the same way. After that release, migrations only add.
