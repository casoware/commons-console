# Architecture

One installation holds one association's records. The public website, personal accounts and office views share a PostgreSQL database. The choice between board member and homeowner changes which records the caller may see or change.

## Request flow

TanStack Router pages in `src/routes` call typed Start server functions in `src/features`. Native HTTP routes handle uploads, downloads, provider callbacks and event streams. The database and auth server modules stay out of the browser.

Better Auth handles `/api/auth/$`. Provisioning or a resident invitation starts account setup by email. Residents can sign in with an emailed message alone. It holds one code of the email one-time-code plugin twice: to type, and in a link that opens `/sign-in` with the code filled in. Both reach the same endpoint, so they share their use, expiry, limits and the rule that a newer message replaces an older one. Opening the link changes nothing until the person presses the button. The code travels in the query, which the page clears: a proxy may record it, but it works once and for ten minutes. `signedIn` in `src/features/access/access-sql.server.ts` requires a second factor in the exact session as soon as the account holds an office, a delegation or a grant other than owner or resident. It is part of every access check, so new authority closes an open session until a factor is confirmed: the authenticator or a recovery code, never an emailed code. Call `hasConfirmed` from `src/features/account/step-up.server.ts` inside the transaction of a sensitive change and refuse with `confirmFirst`. In the browser, wrap the call in `confirmed`. Account mail goes through the job queue with its content encrypted. Google and Facebook require explicit linking from a verified session. Password resets revoke sessions and retain the second factor. [Custodian recovery](ACCOUNT-RECOVERY.md) requires independent approval and evidence.

The application checks the caller's authority again in SQL. Public requests have narrow entry points for released content, open forms and time-limited follow-up. Processor callbacks require signature verification.

The application’s connections run with PostgreSQL’s `jit` off (`src/db/index.ts`). The access checks make queries long, and on tables of this size compiling one took longer than running it.

### Refusals and faults

A refusal is a sentence written for the person who made the request, such as "Someone changed this record. Reload before saving." Throw it as a `PublicError` from `src/lib/public-error.ts` or as one of its subclasses (`AccountingError`, `RegisterError` and others). It reaches the caller word for word, also through another domain. Every other error is a fault. The caller gets a fixed text, and the log gets the error's type, code, table, constraint and places in the source, without its message.

A server function that answers with an error text uses `refusalText(error, "...")`. One that throws uses `refused(error, "...")`. Anything a visitor without an account can call shows only refusals written for visitors. Never test a message to decide whether it may be shown.

## Screens of the signed-in application

`src/features/shell/shell.tsx` draws the top bar and `menu.tsx` the menu. The menu comes from `src/features/navigation.ts`: groups by kind of work, the screens of each group and the pages of each screen. Counts come from `menuCounts`, which asks for them in SQL with the rights of the caller. Add a screen or a page there and it is in the menu and under **Search or jump**.

**The pages of a screen are nested under it in the menu.** They fold, and the way to the open page shows. What somebody opens or closes stays in their browser. With icons only, a section opens beside its icon, and on a phone the menu is a drawer. A screen has a sidebar of its own only when it has many items of its own: the inbox with its mailboxes, folders, tags and searches, and the documents with their tree of folders. Something that only narrows a list, such as a state or a kind, is a `Filter` in the toolbar of the page and neither in the menu nor in a sidebar.

`inside` in `navigation.ts` has the address of each page, its label, its heading and the rights it needs. Only somebody who has these rights sees it. Where only the data can tell, the page is marked with `asks`, and it appears when the screen has said so. That is a display rule. The server decides again for every query.

A route builds its page from these parts:

| Part | Use |
|---|---|
| `Section` in `src/components/section.tsx` | The main area. It tells the menu which page is open (`at`), what waits on the pages (`counts`) and which pages this person does not have (`without`). `nav` draws a sidebar of its own, for the two screens above. `flush` lets the page run to the edges. `wide` gives names in that sidebar more room. |
| `SectionGroup`, `SectionLink`, `SectionButton` | Entries of such a sidebar, with an icon and a count |
| `PageHeader`, `Toolbar` | The heading with the actions for the whole page, and one compact row of controls above a list. Without a title the heading names the open page. `hint` holds an explanation that somebody can ask for. |
| `Search`, `Filter` | Find words, and narrow what the page lists, with the number of each choice. The choice is in the address. |
| `Tabs`, `TabLink` | A few views of one record or list, each with an address |
| `Listing` in `src/components/listing.tsx` | Records as a sorted table. The chosen one opens under its row. `pick` adds boxes to choose several, also a range with Shift. |
| `DialogButton`, `DialogForm`, `Actions`, `Dialog` in `src/components/dialog.tsx` | A button that opens its form in a window, the form, and its buttons. See [Adding and changing](#adding-and-changing). |
| `Setting`, `SaveBar` in `src/components/settings.tsx` | One line of a settings page with its control at the right, and the button that saves the group |
| `Hint` in `src/components/hint.tsx` | A question mark with an explanation, in place of a paragraph on the page |
| `SplitView`, `Pane`, `useKeys` in `src/components/split-view.tsx` | A list beside the open record, and keys for next and previous. On a narrow screen the record replaces the list. |
| `Frame` in `src/components/frame.tsx` | The decorated frame, for one thing on a screen that must not be missed |
| `RecordLink`, `RowLink`, `Reference` in `src/features/references/reference.tsx` | A link that opens one record on its screen, the same as a whole row, and the reference with its copy buttons |

Parts that are not about the layout stand in `src/components/ui`. They started as components of other projects, which [THIRD-PARTY-NOTICES.md](../THIRD-PARTY-NOTICES.md) names, and take every color, line and corner from the theme. Use the one that fits before you write or add another:

| Need | Use |
|---|---|
| A figure that leads to a screen | `StatRow` with `Stat` in `stat.tsx`. `NumberTicker` is for headline totals only. |
| The parts of one whole, or how far an upload is | `SegmentBar`, `Progress` in `progress.tsx` |
| Values over time or side by side | `Chart` in `src/integrations/charts`, loaded with `lazy`. `series` draws several, `stacked` adds them up, and the same values follow as a table. |
| How one total becomes another, such as budget against actual | `BridgeChart` beside it |
| What happened | `Timeline` |
| Dates to look at | `MonthView` and `AgendaView` in `event-calendar.tsx` |
| A period | `DateSelector`, with the quarters and years of the fiscal year. With `asOf` it takes the last day of one, for a report about a single day. A day in a form stays a native date field. |
| Records by their state, where moving one is the change | `Kanban`, beside the list and never in place of it |
| Things inside things | `Tree` with `useTree` of Headless Tree |
| Files on their way | The parts of `file-upload.tsx`. The queue and the request belong to the screen. |
| A few choices or details beside a control | `Popover`. A form opens in place or in a dialog. |
| Records as a table | `Listing`, which draws the `DataTable` of `src/components/data-table.tsx` |

A chart needs a question it answers and stands beside the number it explains. Series have one order of colors, so neighbors stay apart for people who see fewer colors, and a legend names them. Nothing moves for somebody who asks for less motion. There is no second chart, table or icon library.

A route that uses `Section` itself sets `staticData: { section: true }`. The shell puts every other page into one. `app.inbox.tsx` and `src/features/mail` are the example for a list with records, `app.vendors.tsx` for a screen with pages and tables, `app.index.tsx` for a page of short lists.

A page is an address: `validateSearch` reads it from `view`. Put no internal identifier in an address or on the screen. A record has an address of its own, see [Addresses and references](#addresses-and-references).

### Adding and changing

The top of a page belongs to what the page lists. No form stands open there, and none is folded up there either.

- **A new record** has a button in the `PageHeader`. Its form opens in a window.
- **An open record** shows its facts under its row, then one row of buttons. What fits in the row changes there. A longer form opens in a window.
- **A settings page** is a list of `Setting` lines. Each group saves by itself.
- **Filters** stand in one `Toolbar` directly above the list.
- **A change to several records** appears in a bar over the list once some are chosen.

A `DialogForm` closes once its `save` answers that it went through, and cannot be sent twice meanwhile. A refusal stays in the window: put the notice of the page in `SaidContext`. Escape and **Cancel** leave without saving, and a wide window asks first when something was entered. The first field has the focus, which goes back to the button afterwards. `DialogButton` keeps the record as it was when the window opened, so the server refuses a change to a record that somebody else changed meanwhile. A form with steps uses `Dialog` with its own state.

Put nothing in a menu or sidebar that changes data. The folders of the library are the exception, because they take what is dropped on them. Set parts of a page apart with space, a heading and a divider: the class `surface` does that, see [Appearance](APPEARANCE.md#surfaces).

## Addresses and references

Every record that somebody can open has a reference, such as `MAT-K7Q42`, and an address made from it: `/app/matters/MAT-K7Q42`. The address opens the record in any browser, after a reload and for everybody who may see it. Some say more for the reader, such as `/app/properties/HOME-T4XRB/12-maple-way`. Only the reference counts, so a new name or street leaves the address working. The words are a street, a date or a code. They are never the name, the email address or the phone number of a person.

`record_reference` holds one line for each record, and the database makes it: a trigger calls `give_reference` with every insert. The code comes from the ID of the record, so a restored database gives the same one. It says nothing of how many records there are or which came first. The line stays when the record is deleted, so no reference is used twice. Only an invoice goes by its number, which the payer has on paper.

| Part | Where |
| --- | --- |
| Kinds, screens and how an address is written | `places`, `addressOf`, `pathOf` and `filePath` in `src/features/references/kinds.ts` |
| Who may open what | `rule` in `open.server.ts`. It names the access rule of the list that shows the record. A reference that somebody may not open gives the answer of one that does not exist, on every path |
| What the browser needs | `referenceMiddleware` adds the references of all records in an answer. `nameOf(id)` and `fileOf(route, id)` read them |
| The open record | `useOpenRecord()` in `record.ts` |

To give a new kind of record an address:

1. Add its prefix and screen to `places`, and its access rule to `rule`.
2. Write a migration with a trigger on its table, like those at the end of `drizzle/0000_baseline.sql`, and a call of `give_reference` for the records that exist.
3. Add one to `fixtures/browser/e2e/references.e2e.ts`.

A download takes `?ref=`. On the server, `askedFor(db, request, "FILE")` turns it into the ID for the query, which then checks access as always. Mail, notices, file names and printed pages use `referenceFor`. A superuser can copy the internal identifier beside the reference, and it is shown to nobody.

Two links from messages that were sent before this keep working: `/app/inbox?threadId=` and `/app/matters?matter=`. They lead to the address with the reference, or to the answer for a record that does not exist. `addresses.test.ts` fails for any other address, link or download that carries an internal identifier.

## Dated authority

Use `requireActor(getRequestHeaders())` from `src/features/access/access.server.ts` to restore the verified user, exact session and the offices it acts for. They come from the session, never a form. Personal grants and office grants apply in separate views. A named position may be vacant. A committee may have simultaneous members. Delegation covers one grant and one source term and ends with either. All intervals include the start and exclude the end.

**A session works in one of two contexts**: as board member, for every office its person holds, or with the rights of the person, for their homes or with what else was granted to them. `src/features/access/contexts.ts` names them and `contexts.server.ts` finds which ones a person has. `session_office` has a row without an office for the first and no row for the second. `can()` then asks in SQL for a grant to any office whose term or delegation is in force at that moment, so the rights are the union of these offices and lose an office the moment its term ends. A session that has no office left acts for the person. Homeowner and administrator are the same session to every access check. `session.as_homeowner` only decides which menu and overview somebody sees who has both. `startsAs` in `contexts.server.ts` decides what a new session begins with: the choice of the person while they have that context, otherwise superuser, then board member, then homeowner. It gives no right.

Each record still names one office. Call `under(actor, action, scope, named)` before writing: it returns the same person under the office that gives the right. An office that the record belongs to goes first, then a grant for exactly this scope, then a fixed order. It decides what is recorded, never whether something is allowed. For a record of one office use `within()` or `reaches()`, which check that the right comes from that office. Compare `userId`, never the office, in a rule that needs two people.

**Only a person ends access.** `ends_at`, `ends_on` and `revoked_at` say that somebody did, or chose an end on purpose, and every check follows them. `expected_end` says when somebody expects a term or a relationship to end. No check of access, membership or eligibility reads it.

| Date | Set by | When the day comes |
|---|---|---|
| `office_term.expected_end`, and the same column on a grant to a board member | Appointing a person, or granting a right for a board term | Nothing ends. The register and the overview list it, and superusers are reminded. |
| `property_relationship.expected_end` | Recording a relationship with a later end date, or **Expected end** | Nothing ends. The overview lists it for everybody who manages properties, and they are reminded. |
| `office_term.ends_at` | A successor who takes over from this term | The term ends when the successor’s begins. |
| `property_relationship.ends_on` | **End relationship** with today or an earlier day, or a transfer | It has come. The rights for that home end in the same transaction. |
| `access_grant.ends_at` | **Stops by itself** on a grant, a preset or an invitation | The right stops. The form says so with the date. |
| `delegation.ends_at` | The person who delegates. Required. | The delegation stops. |
| `expected_end` on any other grant | Only the earlier upgrade that introduced the column | Nothing. The grant is listed for review until somebody keeps or ends it. |

`src/features/access/review.server.ts` finds what is due. The hourly job `access.review` sends one notification with email when something falls due and again every 30 days while it waits, without names. Compare terms and grants through `active()`, or `inForce()` in raw SQL. Both treat an empty end as in force. A question about a past day, such as who held an office when a document was released, uses the same intervals, so a term past its expected end was in force on that day.

Include `can(actor, "properties.view", { propertyId: properties.id })` or the corresponding action and scope directly in the SQL predicate. A property check matches that property or association-wide permission. A mailbox always requires an exact match. Omitting scope only checks association-wide permission. Enforce any additional record-level rules in the same operation. For inserts, authorize and audit within the write transaction. Keep the signed-in actor ID and effective office ID distinct. Navigation uses `access.actions` as a display hint only. An action in this list may apply to a single record.

Queue handlers import the SQL helpers from `src/features/access/access-sql.server.ts` without loading Start. Only trusted handlers use `canQueued({userId, officeId}, action, scope)` with the original actor and office persisted by the authorized enqueue operation. The work stops when the person leaves that office. Until then any of their offices may give the right. Apply it again at execution and before delivery. Never accept a job actor from a public request. For visitors, `publicSiteEnabled()` only enables site access. Public content still requires an approved release.

Register new actions in `src/features/access/permissions.ts` and cover their exact scopes in the domain service. Roles describe why an individual action was granted. They do not imply a bundle of unrelated rights. Give each new action its words and area in `src/features/access/rights.ts`. The type check fails without them.

An office preset (`office_preset`) is only a list of actions to copy. Applying one writes ordinary grants through the same checks, so changing or deleting a preset changes no access. The review returns a digest of the preset, the office and its grants. Applying locks the register and refuses if the digest no longer matches. A grant adds only the time that no live grant covers yet.

### Superuser and Administrator

Two levels administer an installation. Both are personal grants with the role `administrator`, without an end, and a check on `access_grant` keeps both away from offices, mailboxes and homes.

| Level | Grants | Given by |
| --- | --- | --- |
| Superuser | `access.manage` | Accepting the nomination, **Grant rights**, or `restore-administrator` on the server |
| Administrator | The seven `accounts.*` rights together, from `administratorRights` in `src/features/access/levels.ts` | `level` in `register.apply`, for a superuser only. `grantError` refuses a single one |

What neither ever does: set, read or receive a password, link, code, authenticator secret or recovery codes of somebody else, or read mail, documents or money without a right for it. Every step is an audit event of the account with `as`, and the account history shows it.

`helps(actor, right, person)` in `levels.server.ts` is the one rule for acting on somebody’s account, and every query and change asks it in SQL. A superuser passes. An Administrator passes unless the person

- is a superuser, will be one, or is nominated;
- is another Administrator, for everything but the personal settings;
- holds an office or a right without an authenticator yet, for a change of address. Whoever opened the link could set one up and use the office.

`stillHelps` asks the same again when a change of address is confirmed. An Administrator also gets no message to sign in with sent to an address of a shared mailbox, because they may read it.

Help to sign in goes through Better Auth: `changeAccount` checks, counts the message against the limit of the address, writes the audit event, and after the commit calls the sign-in page’s own `requestPasswordReset` or `sendVerificationOTP` inside `withMail(…, true)`. That queues the message like one the person asked for, through the same mail gate, and says in it who sent it. Nothing of it comes back to the caller. An account that never signed in gets its invitation instead (`invite.server.ts`).

`keepSuperuser` runs under the register lock before a grant of `access.manage` ends. Another open account with a verified address and an authenticator has to hold it already. Nothing limits how many do. **Accounts** counts them and warns.

`access.administration` in the access context is `superuser`, `administrator` or null: the level the person holds in their own name, whatever they act for. Use it for display only. `contextName` takes it to call the rights of the person Superuser, Administrator or Personal rights.

### Standard resident rights

Approving a claim grants the standard set for that relationship and home in the same transaction. It lasts until somebody ends the relationship. `src/features/access/standard.ts` is the only definition:

| Relationship | Rights for the approved home |
|---|---|
| Owner | `home.view`, `documents.view`, `meetings.view`, `forms.submit`, `voting.cast` and `voting.proxy` as owner. Also `forms.submit` as resident, unless recorded as absentee. |
| Representative | The same actions as resident, plus `forms.submit` as owner |
| Tenant or occupant | `home.view`, `documents.view` and `forms.submit` as resident |

These grants carry no eligibility of their own. Each feature still checks the current approval, and a vote still needs a place in the contest's frozen register. Revoking an approval, ending the relationship or confirming a transfer calls `endRights`, which ends every owner and resident grant the person holds for that home. A right that another current approval for the same home also carries stays until that one ends. Grants for other homes are not touched.

**Apply standard resident rights** in Offices and access brings earlier approvals up to the set. It shows counts first, locks the approved lots, refuses to run if the counts changed and writes one audit event per approval. It skips ended and unapproved relationships, and does not restore a right somebody revoked after the approval. Running it again adds nothing.

A manual grant must name a property in the register. One that adds no time to an existing grant is refused.

### Settings of a person

`settings` in `src/features/personal/model.ts` lists everything a person can set. The account screen, the same screen for somebody who helps and the server all follow it, so a new entry needs a field, a writer and a sample in the test, and is then manageable for somebody else too. A setting that not everybody has names its condition in `conditions`: `signature` needs `mailbox.reply` on a mailbox in use. Both screens leave it out otherwise, and every writer refuses it. `src/features/notifications/catalog.ts` does the same for notices. Whoever sends one asks `wants` in `choices.server.ts`, which looks at the choice for the mailbox, the choice in general and what the notice starts with.

| Who | May change |
| --- | --- |
| The person | All of their own |
| `access.manage`, held personally | All of anybody else with an open account |
| `accounts.settings`, held personally | The same, but nothing of a superuser |
| `mailbox.manage` | The signature, and the notices of that mailbox, of people who hold a right on it |

`reach` in `personal.server.ts` is this table in SQL. Every change is an audit event `account.settings` of the account, with the person who did it and never the text of a name or signature. The account history reads these events.

Not manageable for somebody else: the address, which has its own reviewed path, password, linked sign-ins, authenticator, recovery codes and the list of devices (`kept`), and ballots, proxies, the communication choice and payment authority (`keptElsewhere`). Nothing in this feature writes to their tables. `personal.test.ts` fails when a table or column about an account is neither a setting nor on its list of exceptions.

`notice_default` holds what an installation starts people with. `startNotices` copies it into a new account, so a later change never reaches anybody who is here already.

## People and communication

- `currentPerson` in `src/features/properties/access.server.ts` is the one definition of who belongs to the association today: a relationship to an active home that has started and not ended. Invitations, recipients of announcements and released held mail use it in SQL. `standing` in `people.ts` is the same for the lists on the screen, and a test compares the two.
- `mayRegister` guards adding a home and changing its status. It needs the personal grant `access.manage` with `properties.view`.
- `contact_choice` is append-only. `electronic` in the latest record of a person is the answer: true, false, or null when they were never asked. Null leaves the older columns in force, so an upgrade changes nobody's delivery. `communication.server.ts` writes every answer and keeps `email_notice`, `optional_news` and `postal` in step with it, as the delivery code reads those. Each answer is an audit event `household.communication`.
- `asksCommunication` in the access context puts the question before the application. A person without a current home, without an address on file or with an answer is not asked.
- Account mail never reads the choice.

## Shared records

| Domain | Boundary |
| --- | --- |
| Households | A person or legal entity can be on the roster without a login. Household access requires the current relationship, approved invitation and its active home grant. `claimWaits`, `correctionWaits` and `mayApprove` in `src/features/properties/requests.server.ts` say what waits and for whom; the list, the counts and the notices all use them. [Title transfer](CLOSINGS.md#confirm-title-independently) ends affected access and automatic debit mandates. Unresolved processor attempts require review. |
| Finance | [Billing](BILLING.md) and [payables](VENDORS.md) post to the same [journal](ACCOUNTING.md#integration) in the source transaction. Stable source IDs guard against duplicate posting. PostgreSQL checks balanced entries per fund. Corrections preserve the originals. |
| Settlement | `/api/stripe` verifies the original payload. The transaction records a receipt and queues supported events for a provider refresh. A browser redirect cannot settle a balance. A bank import supplies observations for [reconciliation](ACCOUNTING.md#reconcile-bank-statements). |
| Correspondence | Transactional SMTP handles account mail. [Shared mail](SHARED-MAIL.md) uses per-mailbox IMAP and SMTP connections. Linked mail requires current access to the mailbox and the target record plus `correspondence.view`. Attachments retain their own access checks. |
| Meetings and voting | [Meeting](MEETINGS.md) attendance and [voting](VOTING.md) entitlement are separate records. A contest freezes the register and rules. Paper, online and in-person channels share a transactional check against repeat voting. Ballots cast here are recorded. A contest counted outside keeps participation and a certificate that two people entered and confirmed. Composite foreign keys on the method of the contest make a stored choice impossible there. |
| Migration and custody | [Migration](MIGRATION-PREVIEWS.md) separates immutable originals, reviewed mappings and applied batches. A custody export includes a digest manifest. Download checks current source authority. Holds and disposition apply to saved packages. |

### Two records of one person

`src/features/properties/merge.server.ts` lists every column that refers to a person. A merge points them at the record that stays, folds the rows that would collide, deletes the other record and writes `person_merge`, all in one transaction. A column missing from the list makes the database refuse the deletion, so a new reference to `person` needs a line there. `person_merge.moved` holds the IDs by column and `kept` the rows that were folded. The undo puts exactly these back and refuses when a later record depends on the merge.

A posted `journal_line` cannot change, with one exception in its trigger: in the transaction that records a merge or its undo, `payer_id` may change between these two records. Snapshots inside issued invoices, receipts and notices keep the original ID and name.

## Private storage

The server creates opaque file names under `private/` outside the web root. The database retains references and metadata. Downloads use domain handlers that check current access. Back up the database, private files and configuration together. [Deployment and recovery](DEPLOYMENT.md) covers the coordinated procedure and isolated restore checks.

## Website and forms

Editors use `site.publish` for the website and `forms.manage` for form definitions.

The website has seven pages with fixed addresses, and a menu with a footer. Each keeps its versions in `site_revision`. The newest published version is live, and at most one draft waits beside it. A page holds sections of a fixed set of kinds. List sections store only what to list. Each page view asks the meetings, announcements, documents and forms features for those lists as a visitor, so their access rules in SQL decide what appears, in the preview too. Going back to an earlier version publishes a copy of it. Every change is in the audit history.

Photos are private files. A visitor can read one only while a live page shows it. The server takes only JPEG files without camera data, which the browser makes before it sends them.

News, FAQ, board contacts, closing information, urgent alerts and forms are publications. Every save creates a revision. Review and publication are separate operations. A scheduled revision replaces the preceding version at its opening time. Closing or withdrawing a replacement leaves the earlier revision in history. Public content requires visitor access. Only a published contact entry can supply a public contact address.

Open forms can target visitors, signed-in accounts or a role with an explicit `forms.submit` grant. Owner and resident roles require a grant for a currently approved home. The server resolves property labels again when accepting the response. It checks conditional fields against earlier answers, rejects hidden or duplicate answers and stores the response against the immutable revision. A typed signature records evidence of what was entered.

The intake endpoint accepts one bounded multipart submission. Each upload is limited to 8 MiB and the complete request to 16 MiB. PDF, JPEG and PNG checks cover extension, declared type and file markers. Keep uploads private and treat them as untrusted. Each opened form has a signed ticket, valid for two hours and only with the session or the visitor cookie it was made for. Sending the same ticket again yields the same receipt while the form remains available.

`abuse.ts` decides whether a visitor's submission looks like a robot's. Such a one goes to `form_quarantine`, a table that no list, review, receipt or link reads. A release inserts it as a submission under the same reference, queues the receipt and the alerts and deletes the row in one transaction. Access follows the form's route, as for submissions.

A form revision routes submissions to a named reviewer, a managed mailbox, an office or everyone who may review. `forms.assign` permits dispatch and due dates. Reading an assigned submission requires `forms.review` and one of these: the named personal account, access to the mailbox, the right through that office, or for the last route nothing more. `routing.server.ts` holds the one rule for lists, answers, files and the emails. `handler_id` names who took a submission. It informs and gives or limits no access. A new route clears it. Decisions additionally require `forms.decide`, and record export requires `forms.export`. A submitter can review personal records and download the original response PDF. Assigning a submission confers no account or property access.

Receipts and status changes enqueue transactional email in the submission transaction. Delivery records include uncertain outcomes. A reviewer can explicitly resend a receipt. An external link is limited to one submission and its current version for 24 hours. It can show status and a current question. For a verified closing request, a released [closing statement](CLOSINGS.md) can also be retrieved. Replying invalidates the link. Templates start as editable, unpublished drafts. Advisory surveys record identified responses and have no election behavior.

A closing that [the board records](CLOSINGS.md#closings-the-board-records) is a submission without an account or answers. What was reported is in `home_closing`, with the account and office that entered it. A request from the form gets a row there only once somebody changes its date or outcome; until then both come from its answers, and its home from the verification or the address given. `closings.server.ts` reads and writes both kinds, for the calendar, the overview, the home and the list. The row has its own revision, so a new date leaves the private link of a requester valid.

## Document access

The library is a tree of folders in `document_folder`. Each document has one folder, a name and a slug. SQL decides who can open a version, in `src/features/documents/publications.server.ts`. The same rule covers folders, names, counts, search, the checklist, previews, downloads and exports. [Evidence for a record](#evidence-for-a-record) follows its record instead. A session can open a library version when one of these holds at that moment:

- It belongs to the board: an association-wide `documents.view` grant of an officer or board member, or `documents.correct` or `documents.publish` of an officer, board member or administrator. The board opens every version.
- It acts for a committee with `documents.correct` or `documents.publish`, and the committee added the document.
- The version is within its dates and has a published, unwithdrawn release that reaches the session. Only a public release can be read anonymously.

Uploading a file gives the uploader's account nothing. Access ends with the term, delegation or grant, and a successor has it from the first day.

| Right | Allows, for documents within reach |
|---|---|
| `documents.correct` | Upload documents and add versions. On the board also make, rename, order, move and remove folders. |
| `documents.publish` | Change audiences, share with a home, withdraw |
| `documents.view` | On the board, open everything |
| `documents.export` | Export the index of the versions the session can open |

### Audiences

`src/features/documents/audience.ts` holds the three audiences in order: `board`, `member`, `public`. A folder stores its audience. That of a document is the widest of its releases in force, or `board` without one, so there is no second value that could differ from what delivery checks.

**A document takes nothing from its folder.** The audience of a folder decides who knows its name and is the yardstick for what is in it. That makes these rules hold without a special case:

- Upload, move, rename and reorder never change who can open something. None of them writes a release.
- Widening is always the separate step `changeAudience`. It needs the digest from `reviewAudience`, which covers the exact documents, versions and releases on the screen. Anything that changed in between is refused and reviewed again.
- With a folder go the folders and documents that have its present audience, when the person asks for that. Folders set apart stop the walk, with all they hold.
- Opening to members or the public releases the newest version. A document that already has a release keeps the version that is open when it becomes narrower. A later version stays with the board until `renew`.

To add an audience, such as one committee, add the value with its width in `audience.ts` and to the folder, and a branch to `reaches`. The tree, the list and the confirmation read both.

`arrange.ts` builds the tree for a reader. A folder they may not know about is left out, and a document in it that they can open moves up to the nearest folder they see. Folders with nothing for the reader are left out, except for the board. Counts cover only what the reader can open.

### Share with one home

A release with the audience `household` names a `property_id`. It reaches people with an owner or resident `documents.view` grant and a current approved relationship for that property, acting as themselves. It ends with a withdrawal, and for everybody when a title change for the home is recorded after the release. Only Board documents can be shared. The document appears under **Shared with my home** without its folder.

Releases to the board, all officers, one committee or one person come from before the tree. They stay in force and can be withdrawn, but not made.

### Addresses

`/app/documents/<path>` and `/records/<path>` name folders and documents by their slugs. After a rename or a move only the new address works. A path that leads to something the reader may not open gives the same answer as one that never existed. `GET /api/documents?file=<path>&v=<version>` delivers a file. Records name the exact version they were given by its [reference](#addresses-and-references), as in `?ref=FILE-K7Q42`, because evidence has no address in the library.

Every change writes an audit event with the person and the office: `document-folder.*` for the tree, `document.move`, `document.rename` and `document.details`, and one `document.publish` or `document.withdraw` for each release. File names and contents are never logged.

### Evidence for a record

A file added as evidence belongs to one kind of record, not to the library. `documents.correct` and `documents.publish` do not open it. It appears in no library list, search, count, checklist or documents export, and it cannot be released or revised.

| Evidence for | Who can open it | Who can add it |
|---|---|---|
| An account recovery | `account.recover`, held personally | The same |
| A property record | `properties.view` for that property | `properties.correct` |
| A journal entry | `accounting.view` | `accounting.post` or `accounting.correct` |
| A bank reconciliation | `accounting.view` and `accounting.export`, as for an imported statement | `accounting.correct` |
| An invoice | `accounting.view`. Residents see the invoice, not its attachment. | `accounting.post` |
| A proxy | `voting.register` | The same |
| An election certificate | `voting.count` or `voting.certify` | `voting.count` |
| A logged call or letter | `correspondence.view` and the right to see the linked record | `correspondence.manage` |
| A checklist update | `checklists.manage`, or `checklists.work` in the office that has the task. For the next action of a matter, also the right to read the matter. | `checklists.manage` or `checklists.work` |
| An entry in a matter | The right to read that matter | `matters.manage`, or a person added to a matter who may write |

Until a record refers to the file, only its author can open it, while they can still add such evidence. Recovery evidence is open to every current custodian from the start. Records other than a recovery can also refer to a library document that is already released to the person. That document stays under library rules. A meeting always refers to a library document.

### Starting folders and earlier evidence

A new installation starts with six folders for the board.

Evidence from before it followed its record opens only for its uploader, who also needs the right to see the record. An account with `access.manage` can let it follow its records under **Earlier evidence**, one kind at a time, which writes a `document.open-evidence` audit event for each file.

### Transfer and delivery

`POST /api/documents` requires a configured origin and a session that currently holds `documents.correct`, or the right to add that kind of evidence. An account without it is refused before the file is read. It accepts at most 16 MiB of file bytes within a 60-second transfer window. The client supplies the original filename as encoded metadata, and the folder, the kind of record it is evidence for, or a document ID to append a version. A name that is taken in the folder gives status 409 without a change. The server generates an opaque key and writes the bytes to `private/` with exclusive creation. PostgreSQL stores the version number, original name, declared type, length, digest, author, acting office and timestamp. The transaction locks the grant and checks the right again before assigning the next version number. Prior versions remain available.

`GET /api/documents` checks access to the exact version, verifies the stored length and SHA-256 digest, and rechecks access before delivering the attachment. The response disables caching and content sniffing. The browser never receives a filesystem path.

### Dates and search

Each version has its own kind, dates and file. Search uses a PostgreSQL full-text index over the name of the document, the file name and the kind, and gives the 100 best matches. Each reader searches the latest version they can open. PDF previews render locally in a canvas. Text previews show up to 128 KiB. Exporting the visible page index as JSON also requires `documents.export`.

The start date is inclusive and the expiration date exclusive in the association timezone. An hourly queue job records due reminders once. Only those who can open every version of the document see reminders.

Access to a published version does not grant access to the associated correspondence, property, journal entry or other source records.

## Processes

Production Compose runs the Node application and PostgreSQL. Before accepting requests, `server/plugins/runtime.ts` calls `server/runtime.ts` to migrate the Drizzle and pg-boss schemas under a PostgreSQL advisory lock, check the queue schema and start the in-process worker. Shutdown drains requests and jobs before closing clients. In development, run `bun run db:migrate` and `bun run jobs:migrate` explicitly. Run `bun run dev` and `bun run jobs:worker` in separate terminals.

The registry in `src/integrations/jobs/registry.ts` selects `applicationQueues` for the development worker and the in-process production worker. Schedules cover billing, bank feeds, mailbox sync, reminders and announcements. Jobs also handle payment events and outbound messages. A transaction can write the source record, append an audit event and enqueue its job together. Realtime updates tell clients to refresh after commit.

Mailings in `src/features/communications/mailings.server.ts` run under a rule in `mailing_rule`, which keeps every revision. The job `mailings.schedule` acts as the system under that revision, like the billing cycle, so the access of the person who saved it no longer matters. A row of `mailing` is unique for its kind, its meeting or year, and its issue, and concurrent runs lock it, so each goes out once. It creates an `announcement` with its deliveries: one for each person by email, and one for each home and address on paper, which carries `property_id`. The queue that sends announcements sends these emails too, and adds the PDF through `sendSmtp` with the same gate.

Mail leaves through two functions: `getApplicationEmail().sendEmail` in `src/lib/email.server.ts` for the account mail server and `sendSmtp` in `src/features/mail/smtp.server.ts` for the shared mailboxes and for association mail with a file. Each asks `admit` in `src/features/outbound/gate.server.ts` right before it connects and passes the kind of message and the record that sends it. While mail is limited, a message to anybody who is not allowed is held there. A new kind of message needs an entry in `src/features/outbound/model.ts` and, if it can be released, a case in `held.server.ts`. A test fails when other code imports a mail library.

A shared conversation counts twice. `version` changes with everything and guards edits. `message_version` counts messages in and out, and `thread_version` of a draft is the count its author had read. `sendDraft` compares the two. `signature.ts` builds the text that the composer previews, `outgoing.server.ts` sends and the Sent copy repeats. `people.server.ts` decides who can read or work in a mailbox for lists and notices. Who has a conversation open lives in memory in `presence.server.ts`, and the realtime event about it carries only the conversation ID.

Requests from strangers pass these places:

- `src/lib/client-address.server.ts` decides the visitor's address from `TRUSTED_PROXY_HOPS`. Every limit, the audit record and the session list use it. Never read a forwarded header anywhere else.
- `server/middleware/requests.ts` bounds the size and the transfer time of a body, by path and by whether a session cookie is present.
- `src/features/protection` counts in `account_attempt` with one atomic statement. A route asks `admit`, a server function asks `gate`, and account code asks `count`. A new public route or function needs one of them. `model.ts` holds the limits and their bounds, and the settings screen follows it. The job `protection.prune` removes counts that ended and submissions to check after 30 days.
- `handleAuth` counts per network, passes only the address it decided to Better Auth and answers requests that could reveal an account in steps of 250 ms.
- `src/features/protection/middleware.ts` gives each page a nonce and its policy, and [hides faults](#refusals-and-faults). `server/plugins/headers.ts` completes the headers of every response, files and errors included.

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
| `drizzle` | The baseline, which makes the whole schema, and the reviewed migrations after it |
| `appearance` | Theme source for generated `src/theme.css` |
| `capabilities` | Catalog, contracts and installable source of the capabilities |
| `scripts` | Operational tools, fixtures and smoke tests |
| `e2e` | Playwright tests |
| `fixtures` | Test data and the sample Projects domain of the integration examples |

## Capabilities

The application uses 14 reusable [capabilities](CAPABILITIES.md), all of them in the catalog. Each add-on has a contract in `capabilities/<id>/CAPABILITY.md`.

## Browser fixtures

The product route tree contains only application pages and endpoints. `bun run test:e2e` exercises that tree. With disposable PostgreSQL and a test authentication secret, run `bun run test:fixtures` to test the integration examples separately. Each run makes, migrates and removes a database of its own on the server in `DATABASE_URL`, so the role there must be able to create one. The fixture starts a temporary Vite project under `.tanstack` on loopback port 3011, or on `FIXTURES_PORT`. Runs side by side need different ports. It combines a copy of the application with the examples under `fixtures/browser/overlay` and `fixtures/projects` and removes the copy on shutdown. Both are excluded from container builds. No runtime flag mounts the sample routes.
