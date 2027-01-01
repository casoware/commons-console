# Architecture

One installation holds one association's records. The public website, personal accounts and office views share a PostgreSQL database. Role selection changes which records the caller may see or change.

## Request flow

TanStack Router pages in `src/routes` call typed Start server functions in `src/features`. Native HTTP routes handle uploads, downloads, provider callbacks and event streams. The database and auth server modules stay out of the browser.

Better Auth handles `/api/auth/$`. Provisioning or a resident invitation starts account setup by email. Each session must separately verify the named account's second factor. `verifiedSession` checks the unexpired PostgreSQL session, confirmed address and factor status. Google and Facebook require explicit linking from a verified session. Password resets revoke sessions and retain the second factor. [Custodian recovery](ACCOUNT-RECOVERY.md) requires independent approval and evidence.

The application checks the caller's authority again in SQL. Public requests have narrow entry points for released content, open forms and time-limited follow-up. Processor callbacks require signature verification.

## Dated authority

Use `requireActor(getRequestHeaders())` from `src/features/access/access.server.ts` to restore the verified user, exact session and selected office. The office comes from the session, never a form. Personal grants and an office's grants apply in separate views. A named position may be vacant. A committee may have simultaneous members. Delegation covers one grant and one source term and cannot outlive either. All intervals include the start and exclude the end.

Include `can(actor, "properties.view", { propertyId: properties.id })` or the corresponding action and scope directly in the SQL predicate. A property check matches that property or association-wide permission. A mailbox always requires an exact match. Omitting scope only checks association-wide permission. Enforce any additional record-level rules in the same operation. For inserts, authorize and audit within the write transaction. Keep the signed-in actor ID and effective office ID distinct. Navigation uses `access.actions` as a display hint only. An action in this list may apply to a single record.

Queue handlers import the SQL helpers from `src/features/access/access-sql.server.ts` without loading Start. Only trusted handlers use `canQueued({userId, officeId}, action, scope)` with the original actor and office persisted by the authorized enqueue operation. Apply it again at execution and before delivery. Never accept a job actor from a public request. For visitors, `publicSiteEnabled()` only enables site access. Public content still requires an approved release.

Register new actions in `src/features/access/permissions.ts` and cover their exact scopes in the domain service. Roles describe why an individual action was granted. They do not imply a bundle of unrelated rights.

### Standard resident rights

Approving a claim grants the standard set for that relationship and home in the same transaction, ending with the relationship. `src/features/access/standard.ts` is the only definition:

| Relationship | Rights for the approved home |
|---|---|
| Owner | `home.view`, `documents.view`, `meetings.view`, `forms.submit`, `voting.cast` and `voting.proxy` as owner. Also `forms.submit` as resident, unless recorded as absentee. |
| Representative | The same actions as resident, plus `forms.submit` as owner |
| Tenant or occupant | `home.view`, `documents.view` and `forms.submit` as resident |

These grants carry no eligibility of their own. Each feature still checks the current approval, and a vote still needs a place in the contest's frozen register. Revoking an approval, ending the relationship or confirming a transfer calls `endRights`, which ends every owner and resident grant the person holds for that home. A right that another current approval for the same home also carries stays until that one ends. Grants for other homes are not touched.

**Apply standard resident rights** in Offices and access brings earlier approvals up to the set. It shows counts first, locks the approved lots, refuses to run if the counts changed and writes one audit event per approval. It skips ended and unapproved relationships, and does not restore a right somebody revoked after the approval. Running it again adds nothing.

A manual grant must name a property in the register. One that adds no time to an existing grant is refused.

## Shared records

| Domain | Boundary |
| --- | --- |
| Households | A person or legal entity can be on the roster without a login. Household access requires the current relationship, approved invitation and its active home grant. [Title transfer](CLOSINGS.md#confirm-title-independently) ends affected access and automatic debit mandates. Unresolved processor attempts require review. |
| Finance | [Billing](BILLING.md) and [payables](VENDORS.md) post to the same [journal](ACCOUNTING.md#integration) in the source transaction. Stable source IDs guard against duplicate posting. PostgreSQL checks balanced entries per fund. Corrections preserve the originals. |
| Settlement | `/api/stripe` verifies the original payload. The transaction records a receipt and queues supported events for a provider refresh. A browser redirect cannot settle a balance. A bank import supplies observations for [reconciliation](ACCOUNTING.md#reconcile-bank-statements). |
| Correspondence | Transactional SMTP handles account mail. [Shared mail](SHARED-MAIL.md) uses per-mailbox IMAP and SMTP connections. Linked mail requires current access to the mailbox and the target record plus `correspondence.view`. Attachments retain their own access checks. |
| Meetings and voting | [Meeting](MEETINGS.md) attendance and [voting](VOTING.md) entitlement are separate records. A contest freezes the register and rules. Paper, online and in-person channels share a transactional check against repeat voting. These are recorded ballots. |
| Migration and custody | [Migration](MIGRATION-PREVIEWS.md) separates immutable originals, reviewed mappings and applied batches. A custody export includes a digest manifest. Download checks current source authority. Holds and disposition apply to saved packages. |

## Private storage

The server creates opaque file names under `private/` outside the web root. The database retains references and metadata. Downloads use domain handlers that check current access. Back up the database, private files and configuration together. [Deployment and recovery](DEPLOYMENT.md) covers the coordinated procedure and isolated restore checks.

## Website and forms

Editors use `site.publish` for the fixed website sections and `forms.manage` for form definitions. Every save creates a revision. Review and publication are separate operations. A scheduled revision replaces the preceding version at its opening time. Closing or withdrawing a replacement leaves the earlier revision in history. Public content requires visitor access. Only a published contact entry can supply a public contact address.

Open forms can target visitors, signed-in accounts or a role with an explicit `forms.submit` grant. Owner and resident roles require a grant for a currently approved home. The server resolves property labels again when accepting the response. It checks conditional fields against earlier answers, rejects hidden or duplicate answers and stores the response against the immutable revision. A typed signature records evidence of what was entered.

The intake endpoint accepts one bounded multipart submission. Each upload is limited to 8 MiB and the complete request to 16 MiB. PDF, JPEG and PNG checks cover extension, declared type and file markers. Keep uploads private and treat them as untrusted. Each submission has a time-limited challenge. Retrying the same challenge yields the same receipt while the form remains available.

A form revision can route submissions to a named reviewer or a managed mailbox. `forms.assign` permits dispatch and due dates. Reading an assigned submission requires `forms.review` and either the named personal account or access to its mailbox. Decisions additionally require `forms.decide`, and record export requires `forms.export`. A submitter can review personal records and download the original response PDF. Assigning a submission confers no account or property access.

Receipts and status changes enqueue transactional email in the submission transaction. Delivery records include uncertain outcomes. A reviewer can explicitly resend a receipt. An external link is limited to one submission and its current version for 24 hours. It can show status and a current question. For a verified closing request, a released [closing statement](CLOSINGS.md) can also be retrieved. Replying invalidates the link. Templates start as editable, unpublished drafts. Advisory surveys record identified responses and have no election behavior.

## Document access

The Documents page calls a server function for paginated listings and version history. SQL restricts filenames, counts, checklist entries, previews and downloads to direct readers or the audience of a current release. Only an effective public release can be read anonymously.

`POST /api/documents` requires the configured origin and an authenticated session. It accepts at most 16 MiB of file bytes within a 60-second transfer window. The client supplies the original filename as encoded metadata and may specify a document ID to append a version. The server generates an opaque key and writes the bytes to `private/` with exclusive creation. PostgreSQL stores the version number, original name, declared type, length, digest, author and timestamp. New documents grant the uploader read and append access. The transaction checks append permission again before assigning the next version number. Prior versions remain available.

`GET /api/documents?version=<id>` checks access to the exact version, verifies the stored length and SHA-256 digest, and rechecks access before delivering the attachment. The response disables caching and content sniffing. The browser never receives a filesystem path.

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

Access to a published version does not grant access to the associated correspondence, property, journal entry or other source records.

## Processes

Production Compose runs the Node application and PostgreSQL. Before accepting requests, `server/plugins/runtime.ts` calls `server/runtime.ts` to migrate the Drizzle and pg-boss schemas under a PostgreSQL advisory lock, check the queue schema and start the in-process worker. Shutdown drains requests and jobs before closing clients. In development, run `bun run db:migrate` and `bun run jobs:migrate` explicitly. Run `bun run dev` and `bun run jobs:worker` in separate terminals.

The registry in `src/integrations/jobs/registry.ts` selects `applicationQueues` for the development worker and the in-process production worker. Schedules cover billing, bank feeds, mailbox sync, reminders and announcements. Jobs also handle payment events and outbound messages. A transaction can write the source record, append an audit event and enqueue its job together. Realtime updates tell clients to refresh after commit.

`src/start.ts` registers telemetry before CSRF protection. Keep credentials, links, addresses, message bodies, ballots and job payloads out of logs. [Operations](DEPLOYMENT.md#operations-and-recovery-ownership) shows handler results, provider observations and manually recorded backup and restore checks. A handler can complete with no work if an integration is disabled.

## Directories

| Path | Holds |
| --- | --- |
| `src/routes` | Pages and API endpoints |
| `src/features` | Feature-specific UI, validation, schema and server functions |
| `src/components` | Shared components |
| `src/lib` | Auth clients and small cross-cutting utilities |
| `src/db` | Schema and connection |
| `src/integrations/<name>` | Code of one capability, such as jobs, email, webhooks, audit log and observability |
| `drizzle` | Reviewed, generated migration history |
| `appearance` | Theme source for generated `src/theme.css` |
| `capabilities` | Catalog, contracts and installable source of the optional capabilities |
| `scripts` | Operational tools, fixtures and smoke tests |
| `e2e` | Playwright tests |
| `fixtures` | Test data |

## Capabilities

The application enables 14 of the 29 reusable [capabilities](CAPABILITIES.md). The catalog keeps the others available for independent installation. Each add-on has a contract in `capabilities/<id>/CAPABILITY.md`.

## Browser fixtures

The product route tree contains only application pages and endpoints. `bun run test:e2e` exercises that tree. With migrated disposable PostgreSQL and a test authentication secret, run `bun run test:fixtures` to test the integration examples separately. The fixture starts a temporary Vite project under `.tanstack` on loopback port 3011. It combines a copy of the application with the examples under `fixtures/browser/overlay` and removes the copy on shutdown. The overlay is excluded from container builds. No runtime flag mounts the sample routes.
