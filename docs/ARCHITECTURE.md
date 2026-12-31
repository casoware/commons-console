# Architecture

## Request flow

`src/routes` holds the TanStack Router pages and HTTP handlers. Pages call typed server functions in `src/features`. Those functions restore the Better Auth session, validate input, enforce ownership in SQL and then use Drizzle. `src/db` is server-only; browser code never imports `src/db` or `src/lib/auth`.

The application uses native server routes for callbacks and service endpoints. It has no machine credentials or public project API.

Better Auth handles `/api/auth/$`. An operator provisions a named account. The emailed setup link proves control of its address before password sign-in. Only authenticated users who verified their second factor can explicitly link Google or Facebook.

The application checks `verifiedSession` for every protected server function, document delivery and realtime connection. PostgreSQL records second-factor verification on each session separately. Signing in through a social provider or finishing enrollment on another device cannot grant access. Protected operations still check resource ownership in SQL.

## Directories

| Path | Holds |
| --- | --- |
| `src/routes` | Pages and API endpoints |
| `src/features` | One folder per feature: UI, validation and server functions |
| `src/components` | Shared components |
| `src/lib` | Auth clients and small cross-cutting utilities |
| `src/db` | Schema and connection |
| `src/integrations/<name>` | Code of one capability, such as jobs, email, webhooks, audit log and observability |
| `drizzle` | Reviewed, generated migration history |
| `appearance` | Source of the theme; `src/theme.css` is generated from it |
| `capabilities` | Catalog, contracts and installable source of the optional capabilities |
| `scripts` | Operational tools, fixtures and smoke tests; the application does not import them |
| `e2e` | Playwright tests |
| `fixtures` | Test data |

## Processes

Production Compose runs the Node application and PostgreSQL. At startup, `server/plugins/runtime.ts` waits for `server/runtime.ts` to acquire a PostgreSQL advisory lock, migrate both Drizzle and pg-boss schemas, verify the queue schema and start the worker. HTTP requests are accepted only after these steps succeed. Shutdown drains the worker and active HTTP requests before closing database clients and telemetry. Development uses the explicit migration and worker commands. Both application workers consume only `applicationQueues`. The standalone test worker also handles the integration examples.

The application keeps private files on a dedicated volume. See [Deployment](DEPLOYMENT.md) for startup, backup and restore instructions.

An application write and the job it triggers can commit in the same transaction, and so can an audit record. Realtime messages are sent after commit and only tell a client to fetch again.

`src/start.ts` registers telemetry before CSRF protection. Request bodies, URLs and payloads are not logged.

## Document access

The Documents page calls a server function for paginated listings and version history. SQL checks the exact second-factor session and direct document permission or a matching active release before returning filenames, search counts, checklist entries, previews or downloads.

`POST /api/documents` requires the configured origin and an authenticated session. It accepts at most 16 MiB of file bytes within a 60-second transfer window. The client supplies the original filename as encoded metadata and may specify a document ID to append a version. The server generates an opaque key and writes the bytes to `private/` with exclusive creation. PostgreSQL stores the version number, original name, declared type, length, digest, author and timestamp. New documents grant the uploader read and append access. The transaction checks append permission again before assigning the next version number. Prior versions remain available.

`GET /api/documents?version=<id>` checks read access to the requested version's document, verifies the stored length and SHA-256 digest, and rechecks access before delivering the attachment. The response disables caching and content sniffing. The browser never receives a filesystem path.

### Release controls

Each upload freezes the category, folder, dates and original file. Search uses a PostgreSQL full-text index over filename, category and folder. The latest visible version is selected before filtering. **Versions** shows all accessible revisions. PDF previews render locally in a canvas. Text previews show up to 128 KiB. Exporting the visible page index as JSON also requires `documents.export`.

Approval and publication are separate actions. Both require append permission and `documents.publish`. Each approval records the exact version, approver, audience and dates. Withdrawal retains the history for editors. Publishing a new version leaves older releases available until their own expiry or withdrawal. The start date is inclusive and the expiration date exclusive in the association timezone. An hourly queue job records due reminders once. Only current editors see reminders.

| Audience | Additional condition for released versions |
|---|---|
| Public | Active visitor `site.view` grant. The public listing is at `/records`. |
| Member | An owner or resident `documents.view` grant for a specific property and a current approved home relationship and grant for the same property |
| Board | Active association-wide board `documents.view` grant |
| Committee or officer | Matching effective office with an active association-wide `documents.view` grant and current term or delegation |
| Individual | The verified personal account selected at approval |

A linked evidence version still requires direct document permission and property access. Releasing a document does not release associated correspondence.

## Capabilities

The application enables 14 of the 29 reusable [capabilities](CAPABILITIES.md). The catalog keeps the others available for independent installation. Each add-on has a contract in `capabilities/<id>/CAPABILITY.md`.

Import and export files live in `private/`, outside the web root. Only an authenticated, authorized request can download an export. File paths never come from the browser. Back up this directory with the database.

## Dated authority

Use `requireActor(getRequestHeaders())` from `src/features/access/access.server.ts` to restore the verified user, exact session and selected office. The office comes from the session, never a form. Personal grants and an office's grants apply in separate views. A named position may be vacant. A committee may have simultaneous members. Delegation covers one grant and one source term and cannot outlive either. All intervals include the start and exclude the end.

Include `can(actor, "properties.view", { propertyId: properties.id })` or the corresponding action and scope directly in the SQL predicate. A property check matches that property or association-wide permission. A mailbox always requires an exact match. Omitting scope only checks association-wide permission. Enforce any additional record-level rules in the same operation. For inserts, authorize and audit within the write transaction. Keep the signed-in actor ID and effective office ID distinct. Navigation uses `access.actions` as a display hint only. An action in this list may apply to a single record.

Only trusted queue handlers use `canQueued({userId, officeId}, action, scope)` with the original actor and office persisted by the authorized enqueue operation. Apply it again at execution and before delivery. Never accept a job actor from a public request. For visitors, `publicSiteEnabled()` only enables site access. Public content still requires an approved release.

Register new actions in `src/features/access/permissions.ts` and cover their exact scopes in the domain service. Roles describe why an individual action was granted. They do not imply a bundle of unrelated rights.

## Browser fixtures

The product route tree contains only application pages and endpoints. `bun run test:e2e` exercises that tree. With migrated disposable PostgreSQL and a test authentication secret, run `bun run test:fixtures` to test the integration examples separately. The fixture starts a temporary Vite project under `.tanstack` on loopback port 3011. It combines a copy of the application with the examples under `fixtures/browser/overlay` and removes the copy on shutdown. The overlay is excluded from container builds. No runtime flag mounts the sample routes.

## Website and forms

Editors use `site.publish` for the fixed website sections and `forms.manage` for form definitions. Every save creates a revision. Review and publication are separate operations. A scheduled revision replaces the preceding version at its opening time. Closing or withdrawing a replacement leaves the earlier revision in history. Public content requires visitor access. Only a published contact entry can supply a public contact address.

Open forms can target visitors, signed-in accounts or a role with an explicit `forms.submit` grant. Owner and resident roles require a grant for a currently approved home. The server resolves property labels again when accepting the response. It checks conditional fields against earlier answers, rejects hidden or duplicate answers and stores the response against the immutable revision. A typed signature records evidence of what was entered.

The intake endpoint accepts one bounded multipart submission. Each upload is limited to 8 MiB and the complete request to 16 MiB. PDF, JPEG and PNG checks cover extension, declared type and file markers. Keep uploads private and treat them as untrusted. Each submission has a time-limited challenge. Retrying the same challenge yields the same receipt while the form remains available.

A form revision can route submissions to a named reviewer or a managed mailbox. `forms.assign` permits dispatch and due dates. Reading an assigned submission requires `forms.review` and either the named personal account or access to its mailbox. Decisions additionally require `forms.decide`, and record export requires `forms.export`. A submitter can review personal records and download the original response PDF. Assigning a submission confers no account or property access.

Receipts and status changes enqueue transactional email in the submission transaction. Delivery records include uncertain outcomes. A reviewer can explicitly resend a receipt. An external link is limited to one submission and its current version for 24 hours. It reveals status and the current question only. Replying invalidates that link. Templates start as editable, unpublished drafts. Advisory surveys record identified responses and have no election behavior.
