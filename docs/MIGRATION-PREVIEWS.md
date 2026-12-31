# Migration and records custody

Open Migration with association-wide migration.manage and properties.view in the same context. Only operators with both grants can see or download originals, row details and decisions. These grants cover every staged source, including financial originals. Limit them to named migration staff.

1. Stage each original with its source label. UTF-8 CSV and XLSX tables can be mapped. Preserve PDFs, unconverted exports and other supporting files as references. Keep a reference copy of any original you need to convert. The private store verifies the SHA-256 digest. Uploading identical content of the same kind returns the same record.
2. Choose the sheet, header and last row. Check the suggested columns. Map stable person, lot and source row IDs wherever available and store IDs as text to retain leading zeroes. Review addresses, co-owners and source totals. Each mapping retains its original.
3. Resolve each conflict explicitly. Compare normalized names and addresses to the current roster. Link a known person, correct the proposed identity or exclude a duplicate with a reason. Preserve separate identities for co-owners. Decisions have a revision, actor and office context.
4. Independently enter counts for source records, distinct lots, distinct people and exclusions. Include the control amount if mapped. Resolve disagreements and refresh if the roster changed. Confirming the preview records the comparison. It never applies roster changes, creates accounts, posts balances or sends messages.

A table can contain up to 5,000 rows and 64 columns per sheet, 4,096 characters per cell, and 4 MiB of input. Workbooks support up to 32 sheets, 200,000 cells, 384 archive entries and 16 MiB expanded. Reference files can be up to 16 MiB. Split larger exports into labeled parts and reconcile the parts to the source.

## Apply the migration

Choose an agreed cutover date and cite the approval or source reference. The first applied batch fixes the date and strategy for this installation. Prepare and reconcile a disposable rehearsal before importing live records.

1. Under **Import and archive**, select a confirmed roster mapping, the kind of new legal parties and an effective start for missing dates. Split distinct party kinds into separate batches. Include all co-owners together. Use a stable source row ID and person ID across files. Applying requires `properties.correct` as well as both migration grants. The application rechecks the roster snapshot and creates people, lots and dated ownership links. It preserves existing contacts when linking a known person. Confirm the billing recipient, delivery preferences, contact permissions and invitation eligibility separately.
2. Map historical sheets using the original column headings. Include a category, stable ID unique within category, ISO date through cutover, and label. Put narrative content in details. Attach a staged reference file by its SHA-256 digest in the attachment column. The server verifies attachments before applying, up to 256 MiB per batch. Use gap rows to record omissions.
3. Combine all money postings into **one worksheet**, with an active fund code, debit and credit account codes and positive whole USD cents per pair. The posting period must be open. An existing entry on or before cutover blocks this import. Obtain `accounting.view` and `accounting.post`. Confirm the association name, remittance, billing policy and posting mappings first.
4. Compare preview counts and each side of the journal to independent source totals. Confirm included rows, debit cents and distinct attachments. The server rechecks the source, permissions, current setup and totals. Each batch commits together. If interrupted, reopen the source and retry the same settings. A saved receipt identifies completed work.

| Category | Treatment |
| --- | --- |
| invoice | Open amount only. Match lot and person IDs from the roster. Supply original date and due date. Debit mapped receivables and credit equity for opening balances or income for history. |
| credit | Unapplied credit for the matched person and lot. Debit equity for opening balances or the source asset for history. Credit mapped unapplied payments. |
| opening | Opening strategy only. Enter the bank and other agreed balances at cutover against equity. Exclude separately imported open balances. |
| journal | Full history only. Enter remaining historical postings as balanced pairs, excluding the amounts already represented by invoice, credit and payment rows. |
| payment | Settled payments. Under full history, post each pair. Under opening balances, omit the account and fund codes to preserve payment history in the archive. |
| vendor | The label becomes the legal and display name. Details become vendor notes. Requires vendors.view and vendors.correct. Keep private banking information out of notes. |
| budget, statement, document, notice | Searchable private records, optionally with original evidence. No publication or notification. |
| request, gap | Track open work and record a resolution, or explain a missing part of the source. |

Under opening balances, the ledger uses the cutover date while preserving original billing dates. Under full history the date is the posting date. Use dedicated rows for open receivables and held credit controls. Imported invoices have private balance copies, retain the original reference and can be settled in Billing. Scheduled reminders, automatic penalties, recurrence and autopay enrollment are disabled for them. Imported credits cannot be deposited a second time.

## Records custody

Grant `custody.export` and the applicable source actions in the same context. Choose an inclusive range in **Records custody**. Each ZIP contains JSON tables, a manifest with row counts and SHA-256 digests, and attachments by record ID. Match each attachment to its name through the manifest. Export dates for timestamps use UTC. Split ranges exceeding 20,000 rows, 1,000 messages, 1,000 attachments or 64 MiB.

| Scope | Additional authority and content |
| --- | --- |
| Journal and billing | accounting.view and accounting.export. Posted entries, journal lines, billing records and PDFs, payments, bank transactions and statements, budgets and current chart. |
| Document versions | documents.export and current visibility of each revision, including any applicable publication controls. Withdrawal of access to one version blocks the saved copy. |
| Mailbox | mailbox.view and mailbox.export for the same mailbox. Received, sent and partially delivered correspondence with attachments. |
| Migration | migration.manage and properties.view. Applied batches in the range with original sources, attachments, mappings and decisions. |
| Office history | access.manage. Offices, terms starting in the range and access and custody audit events. Excludes ballots, participation, credentials and audit payloads. |

Every download rechecks current authority. A successor with equivalent authority can retrieve a retained copy. The original officer attribution stays in the manifest. Store downloaded copies securely and account for them outside the application.

Board members or administrators with `custody.manage` can record an adopted retention period in days from package creation, disable disposition and place or release holds. A hold covers all saved ZIP copies in that scope. Before an adopted period elapses, or while any hold remains, disposition is unavailable. Deletion requires a separate decision and reason. It removes only the saved package. The audit trail, original association records and independently stored backups remain intact.
