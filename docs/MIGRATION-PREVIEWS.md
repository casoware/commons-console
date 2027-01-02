# Migration and export

Open **Migration** with association-wide migration.manage and properties.view in the same context. Only operators with both grants can see or download originals, row details and decisions. These grants cover every staged source, including financial originals. Limit them to named migration staff.

The order that works: homes and people, the chart of accounts, open charges and balances, then history. Public records can come at any time after the homes. Each file goes through the same steps: add it, choose the columns, rehearse, apply.

## Add files

Add the exports as the earlier system wrote them. Tables are UTF-8 CSV or XLSX. Everything else, such as PDF statements, is kept as a supporting file. Give files that belong together the same source, and add supporting files with the export that names them. The private store records a SHA-256 digest. Adding identical content of the same kind returns the same record.

A table can contain up to 5,000 rows and 512 columns per sheet, 4,096 characters per cell, and 4 MiB of input. Workbooks support up to 32 sheets, 200,000 cells, 384 archive entries and 16 MiB expanded. Supporting files can be up to 16 MiB. Columns without a field are ignored. A file over a limit is refused with the reason. Split larger exports into labeled parts and compare the parts with the source.

## Choose the columns

Common headings are recognized, whatever their case and with spaces, periods, hyphens or underscores. For each field, choose one of these:

- a column
- several columns combined, such as first and last name or street, city, state and ZIP
- a part of a column, before or after a separator
- the same value for every row, such as a fund or a start date

A date or a choice can also have a value for blank cells. Fields with fixed choices, such as relationship or record type, list every word in the file so that you can say what it means. Choose the order of day and month for the file. Dates with the year first are always read.

Below each field are values as the import will read them and the number of rows that fail. A warning appears if rows have more values than headings, which usually means that the headings are one column off.

## Homes and people

1. Map the street address. A row without a name adds the home without an owner, and the home stays in **Homes with no current owner** until it has one.
2. Map the relationship (owner, tenant, other resident, former owner) and the party type (individual, trust, company or other entity), or leave them out if every row is an individual owner. One row can hold up to four people.
3. Map an end date to bring in former owners. An owner whose end date has passed joins the ownership history of the home and gets no access, bill or vote. The start date may be blank. Equal start and end dates mean an owner for one day.
4. People know a home by its address. The lot ID is an internal key. Map it if the file has one. Otherwise homes are numbered in the order of the file, from the number you choose.
5. Review the rows. A row that is already on record adds nothing. One more owner for a home that has an owner needs a decision for that row. So does a name that appears twice, in the file or on the roster: say whether it is one person with several homes or different people. Link the person, correct the row, or leave it out with a reason. Each decision keeps its actor and office.
6. Count the rows, homes, people, homes with no owner and rows left out in the source, and enter them. Include the control amount if you mapped one. Confirming saves the comparison and adds nothing to the roster.
7. Rehearse and apply the batch. This needs `properties.correct`. If the roster changed after you confirmed, review the rows again first.

The batch can make the first owner of each home its billing contact and record contact preferences: email, paper mail, phone call or text message. It never creates an account, an invitation, a charge or a message.

## Chart of accounts

Map the name and type of each account. Accounts without a code get a suggested one. An account that others name as their parent is a heading and is left out, and so is a name that is already in the chart. This needs `accounting.view` and `accounting.correct`.

## Charges, payments and other records

First set up the association's name and remittance address, funds, accounts, automatic posting and billing settings. Fiscal years of earlier rows are added by themselves. Rows that post need `accounting.view` and `accounting.post`.

Choose **Agreed opening balances** or **Full history**, and the cutover, which is the last day kept in the earlier system. Batches with money must agree on both. Homes, people and documents fix neither. You can import as many worksheets as you need until you declare the opening complete. Other postings on or before the cutover block the import.

Every row needs a record type and a date through the cutover. Map the record ID if the file has one. It must be unique within the type. Without it, a row is known by its place in the file. Use the due date if the file has no other. Amounts can have a currency sign and separators. Homes are matched by address or lot ID. An open charge goes to the person named in the row, else to the billing contact, else to the only owner. If a home has several owners, you can choose the first one listed.

| Record type | Treatment |
| --- | --- |
| Open charge | The open amount only, or the billed amount under full history (see below). Debits receivables and credits equity for opening balances or income for full history. |
| Credit held for an owner | Debits equity for opening balances. For full history, debits the source asset, or the income account the ledger used when the money arrived. Credits unapplied payments. |
| Bank or ledger row | Full history only. One movement of a bank account, by category. See below. |
| Opening balance | Opening balances only. Bank and other agreed balances against equity. Leave out receivables and credits that you import as their own rows. |
| Past journal posting | Full history only. The remaining postings as balanced pairs, without amounts already in charges, credits and payments. |
| Payment received | Under opening balances, it is kept as history and posts nothing. Under full history, say whether the imported ledger already holds the money. See below. |
| Vendor | The description becomes the name and the details become notes. Needs `vendors.view` and `vendors.correct`. Keep bank details out of notes. |
| Budget, statement, document, notice | Private records you can search, with an optional supporting file. Nothing is published or sent. |
| Request, gap | Open work with a recorded resolution, or an explanation of a missing part of the source. |

A charge can be split into assessment, late fees and legal cost, from columns or for one row in the rehearsal. Each part becomes its own line on the invoice. Late fees and legal cost post to the income accounts you choose for the batch, under opening balances too. Without a choice, late fees use the account under automatic posting. Under opening balances, those income accounts are then among the balances you declare. A row with a zero amount, or a word you marked **Leave out**, is left out and counted.

Map **Invoice number or period** to put several charge rows on one invoice. Rows of the same home with the same value become one invoice with a line for each row. A full date counts as its year. The earliest charge date is the invoice date and, under full history, the posting date. Each due date stays as an installment. Rows that bill different people or funds are refused.

If the file says which invoice a late fee was charged on, map **Invoice a late fee is for**. The value is the number or period of that invoice. The fee still imports as its own charge, and the name is kept for [late charges on imported balances](#late-charges-on-imported-balances). The rehearsal warns when the home has no such invoice.

A charge can be older than the ownership of the person it would bill. The rehearsal lists these charges so that you can decide who owes them. If you apply them, the person billed can see the invoice. If someone else owes a charge, leave its row out.

To attach a supporting file, map the column with its name. A batch can attach up to 256 MiB.

Under opening balances the ledger uses the cutover date and the invoice keeps its original dates. Under full history the original date is the posting date. Imported invoices can be paid in Billing. They get no reminders, recurrence or automatic payment, and no late charges unless the rule includes them or you [bring them under it](#late-charges-on-imported-balances). Imported credits cannot be deposited again.

Imported payments appear in **Billing**, under **Payments**, and on the home in **Properties**, marked as imported. The list can show only the payments that are not matched to the ledger, or those without a payer. With `accounting.correct`, record the payer later: a present or past owner of the home. This posts nothing and is kept in the audit trail. Residents with approved access see their own payments and those of their home that name nobody. They do not see a payment that names someone else.

### Bank and ledger rows

Use this for the bank activity of the earlier system. The file needs no debit and credit codes.

- **Amount**: one column with a minus sign or parentheses for money out, or separate columns for money in and money out.
- **Bank account** and **Category or other account**: choose an account for each word in the file, or one for every row. Money in debits the bank account and credits the other account. Money out does the reverse.
- **Fund**: from a column or one for every row.

- **Processing fee**: what a payment service kept before the money reached the bank, if the file has it. The entry then debits the bank with the amount, processor fees with the fee, and credits the other account with both.

If the file lists both sides of a transfer, choose the same transfer account for both. It then returns to zero. The rehearsal points out rows that post straight between two bank registers, and rows that repeat an imported row.

### Payments that the ledger already holds

Under full history, the deposits in the ledger and the list of payments per home are the same money. To count it once, import in this order:

1. Add the bank registers in Accounting. Import the ledger.
2. Import the charges with their billed amounts and select **The amounts are as billed, and imported payments reduce them**. Map **Still open** if the file has it.
3. Import the payments and choose **Already in the imported ledger**.

Each payment is matched to a deposit by the ledger row ID, if the file has one. Otherwise it is matched by amount and date: first all payments of a day against one deposit, then each payment. The deposit may be up to 3 days before or 10 days after the payment.

The payment is applied to the charges of its home: the invoice it names, else the earliest due. It debits the account that the deposit credited and credits receivables. No cash moves, and income is counted once. A payment never reduces a charge below the open amount of the source. What is left over is kept as history and is not a credit.

The rehearsal shows the ledger row of each payment. It lists payments without one, and invoices that differ from the open amount of the source. For a payment that is not matched but applies to a charge, choose the account the ledger used for owner payments.

### Processing fees

A card or ACH service often deposits less than the payments of a batch. Choose the expense account for **Processor fees** of each fund under **Accounting → Automatic posting**. Then map **Processing fee** for the payments. If the file has no fee column but names the ledger row of each payment, select that the difference is the processing fee. Each deposit then shares its difference among its payments by amount.

The payments of a deposit, less their fees, must equal it to the cent. One balanced entry applies the payments to the charges, debits the fee as an expense and leaves the bank as imported. Income comes out at what the owners paid. A deposit that the ledger split between assessments and late fees keeps that split.

The rehearsal shows the total of the fees to compare with the report of the service, each deposit whose payments do not tie to it, and the largest difference that counts as a fee.

**Payments imported earlier without their fees.** They stay as they are, and nothing posted is changed.

1. Map **Processor fees** to an expense account, and keep an accounting period open that covers the deposits.
2. Open the file of the payments in **Migration** and choose **Processing fees of imported payments**.
3. Map the record ID of the payment, and the processing fee, the ledger row ID of its deposit, or both. Without a record ID in the earlier batch, use the same file.
4. Rehearse, compare the total, enter the totals and apply. This needs `accounting.view`, `accounting.post` and `accounting.correct`.

Each deposit gets one linked entry on its own date. It debits processor fees and credits the accounts the deposit had credited. Payments that were not matched before are tied to their deposit in the same entry. A payment that already has its fee is left out, so applying the file again records nothing twice. This also works after the opening is declared complete, as long as no asset or liability account changes. A reconciled statement stays as it is, since the bank account does not move.

Payments imported as **Not in the ledger** have no deposit to tie to. Undo that batch and import it again with the fee.

### Money that is not in the ledger

Choose **Not in the ledger** only if the ledger does not hold the money. Each payment then posts to the debit and credit accounts you map. It does not reduce a charge.

## Public records

Files from an assessor, a recording office or a state register go through the same steps. Applying them needs `properties.correct`. They add no person, charge, access or vote. [Ownership and public records](guide/ownership.md) is the guide for the office that does this.

| Type | One row is | Needed fields |
| --- | --- | --- |
| Assessment roll | One parcel in one year | Parcel number, owner, roll year |
| Deeds and sales | One deed or sale | Buyer, a recording, closing or deed date, and a parcel number, address or lot |
| Recorded documents | One document, or one name on it | Document type, recording date |
| State filings | One filing | Filing date, type |

**Homes.** The parcel number decides, then the street address, then the lot. An assessment roll ties a parcel number to the home whose address it gives. A row that matches no home blocks the batch until somebody chooses the home, marks association land or leaves the row out. **Leave out every row that matches no home** does this for a file that covers a wider area, and the rehearsal counts those rows. An address that differs only in the ending of the street matches if exactly one home fits, with a note to check it. A choice for one row can be applied to every row of the same parcel or document.

**One transfer, several sources.** Two rows are the same transfer if they give the same reference, whether a file calls it an instrument number or a book and page. Without a shared reference they need the same home, a buyer in common and close dates: the same date within 7 days, or a recording up to 120 days after the closing. If the references differ but everything else agrees, the row needs a decision. Every source row is kept with its file and row number. An index of deeds decides the recording date and the names, and a list of sales the closing date, deed date, contract date and price. The four dates are separate fields, each with its source. A kind that a person chose comes first, then one that a file states, then a suggestion. A blank never replaces a value.

**Order.** Transfers are ordered by date. On one day the order a person set comes first, then the chain from seller to buyer, a correction after the deed it corrects, instrument numbers or book and page, and closing dates. If the order is still open and matters, the home gets no suggestion until somebody with `properties.correct` sets it. The audit trail keeps that.

**Names.** Names are compared without capitals, punctuation, order and middle initials. Names that are close but not equal become a question, and the answer is kept for the home. Another name of an organization holds for every home.

**The next file.** A row that says nothing new is counted as already recorded. A row that differs is added as a newer source, and the rehearsal names the fields that changed. A new roll also says which owners and values changed since the earlier year. The register of recorded documents keeps its own values and points out the differences.

**What a deed did** is suggested from the words in the file, the names and the price: a sale, into a trust, between relatives or co-owners, a correction, or another transfer. A mortgage or another paper that conveys nothing is left out. A row whose buyer looks like a lender needs a decision if the file does not say what the document is. Change it for a row in the rehearsal, or later on the home.

**Saved mappings** keep the columns by heading, the date order and the type of list under a name you choose. Loading one on a file without one of its headings asks for that field again.

**Roster changes** are their own batch, applied from **Ownership**. They need `properties.correct` and `properties.transfer` too. Each ended or new relationship keeps the deed behind it. Ending an ownership does what a completed sale does: access to that home, billing contacts and automatic payments end. The same batch can add former owners whom an older deed names, as ownership that has already ended, and correct the first day of a present owner. Neither touches access, bills or votes. Undoing the batch restores the relationships, first days and billing contacts, but not sign-in access or automatic payments.

**Together.** Many homes can be included at once only if their changes add former owners or correct first days. The server refuses anything else in that form: a present owner who ends or starts, a home with an open order or an open question about a name.

**Reading a sheet again.** A public record sheet that is already applied can be applied once more with other columns. Its rows replace what the same rows said before.

**One deed typed in** on a home becomes a file with one row and follows the same steps.

## Rehearse and apply

A rehearsal runs the whole batch and then discards it. It shows the records it would add, the postings by fund and account, and the outcome of every row. Problems are listed by row. You can leave a row out with a reason and rehearse again. **Points to check** do not block the batch, but you must accept them to apply it. The batch and the audit trail keep that.

To apply, enter the totals of your source. The server checks the source, permissions, setup and totals again. A batch is applied completely or not at all. If the connection breaks, try the same step again: a batch is applied only once.

## Undo a batch

Only the latest batch can be undone, with a reason, by a person who may correct the records it added. Each posting gets its own reversal on the original date, and the invoices are voided. Nothing posted is changed or removed. Records that were never posted are removed, and the audit trail keeps what was undone.

Undo is refused, with the reason, in these cases:

- a later batch exists
- an invoice of it came under the late charge rule
- a payment is applied to an invoice, or a credit is used
- a person matched an entry to the bank, or it is settled. Matches that the application made are released with the batch
- a completed reconciliation starts from an opening balance of the batch
- the accounting period is closed
- the opening is declared complete and the batch posted, unless it only added processing fees that change no asset or liability
- something else uses a record of the batch

Posted history names its homes and people. After a batch with charges, the homes batch before it therefore stays, even if the charges are undone.

## Declare the opening complete

Press **Declare the opening complete** under **Import history** and enter the balance of each account in each fund at the cutover, from bank statements and the reports of the earlier system. Under opening balances, equity is the offset and is not asked for. Under full history only assets and liabilities are asked for. Income and expense are shown by fiscal year to compare with the earlier reports. Every balance must equal the ledger.

Each bank account also needs the date of its statement. If that is before the cutover, you must accept the older balance. The declaration keeps the date.

After this, [settle the imported bank history](ACCOUNTING.md#settle-imported-history) in Accounting. This needs `accounting.view` and `accounting.post`. Afterwards no batch can post, except for [processing fees](#processing-fees) that change no asset or liability. Record corrections in Billing or Accounting.

## Late charges on imported balances

An earlier system often billed late fees as charges of their own, without saying which assessment they belong to. This command moves each one to its assessment and brings that assessment under the [late charge rule](BILLING.md). The person who runs the server uses it once, after the import. There is no screen for it. Imported balances stay as they are until then.

Nobody owes more or less afterwards, except for the months that you list yourself.

[Back up](DEPLOYMENT.md#back-up) first. Then write the sheet, in the name of an account that may view, post, correct and approve in Accounting:

```sh
docker compose --env-file .env.local exec -T app \
  node .output/earlier-balances.mjs --as treasurer@example.test --export > balances.csv
```

The sheet has a row for each home with an open imported balance, and below it a row for each invoice and each late fee. It names homes, invoices and matters by reference only. It holds what owners owe, so keep it private.

| `type` | What it is | What to fill in |
|---|---|---|
| `home` | The home, its balance and, if the account may see them, its matters | `rule`: `yes` brings its assessments under the rule, `no` or nothing leaves them as they are. `hold`: a reason puts the home on hold, and nothing is charged until somebody ends that in Billing |
| `assessment` | An invoice that comes under the rule when the home says `yes` | Delete the row to leave one out. `note` lists the months that were late and have no late fee |
| `fee` | One line of an imported late fee invoice | `into`: the assessment it belongs to. `month`: the month it was charged for, such as `2026-03` |
| `catchup` | A late charge to add. The export has none | `invoice`: the assessment. `month`: the month to charge for, at the amount of the rule. Each month is a row of its own |
| `other` | Another imported charge, such as legal cost | Nothing. It stays as it is |

`into` is filled in only when one assessment is possible: the import named it, or only one was unpaid then. Otherwise `note` lists those to choose from. The other columns are there to read, and changes to them have no effect.

Check the completed sheet with `--dry-run`, then give it again without that:

```sh
docker compose --env-file .env.local exec -T app \
  node .output/earlier-balances.mjs --as treasurer@example.test --dry-run < balances.csv
```

It prints for each home what is owed before and after, what moves, what is added and when the rule charges next.

- Each late fee becomes a dated late charge on its assessment. Its old invoice is voided on the same day, and both postings go to the same accounts. Payments on the old invoice move to the late fees that they paid.
- From that day the assessment gets reminders, statements, online payment and late charges like any other invoice. The rule charges nothing for an earlier day or for a month that was carried over. Carried late fees count toward the most that the rule allows.
- One wrong row stops the whole sheet before anything changes. It refuses an unknown reference, a late fee that is named twice or has no assessment, an old invoice of which only some lines are named, an assessment of another home, person or fund, and a month to add that the rule does not ask for or that has its late fee already.
- Each home is changed by itself, and only if the ledger and the home's balance come out the same but for the months you added. Giving the same sheet again skips homes that are done.

## Export

Grant `custody.export` and the applicable source actions in the same context. Press **Prepare a package** under **Administration → Export** and choose an inclusive range. Each ZIP contains JSON tables, a manifest with row counts and SHA-256 digests, and attachments by record ID. Match each attachment to its name through the manifest. A day runs from midnight to midnight in the time zone of the association, so something recorded on the evening of December 31 is in that year's package. Times inside the files are in UTC. The scope for votes needs `voting.certify` and [leaves every choice out](VOTING.md#what-goes-into-a-records-package). Split ranges exceeding 20,000 rows, 1,000 messages, 1,000 attachments or 64 MiB.

| Scope | Additional authority and content |
| --- | --- |
| Journal and billing | accounting.view and accounting.export. Posted entries, journal lines, billing records and PDFs, payments, bank transactions and statements, budgets and current chart. |
| Document versions | documents.export and current visibility of each revision, including any applicable publication controls. `places.json` names the folder path and audience of each document. Withdrawal of access to one version blocks the saved copy. |
| Mailbox | mailbox.view and mailbox.export for the same mailbox. Received, sent and partially delivered correspondence with attachments. |
| Migration | migration.manage and properties.view. Applied batches in the range with original sources, attachments, mappings and decisions. |
| Ownership and public records | properties.view for all properties. Transfers with their sources, roster decisions, recorded documents and state filings dated in the range, assessments of its roll years, and every home, parcel and the association record. Copies of documents belong to their own scope, and original files to the migration scope. |
| Matters with their logs and files | matters.view, or being added to a matter. Matters opened or logged in the range that the person can open, each with its whole log, people, actions and the files they can open. Linked email stays in the mailbox scope. Losing access to one matter or file blocks the saved copy. |
| Office history | access.manage. Offices, terms starting in the range and access and custody audit events. Excludes ballots, participation, credentials and audit payloads. |

Every download rechecks current authority. A successor with equivalent authority can retrieve a retained copy. The original officer attribution stays in the manifest. Store downloaded copies securely and account for them outside the application.

Board members or administrators with `custody.manage` can record an adopted retention period in days from package creation, disable disposition and place or release holds. A hold covers all saved ZIP copies in that scope. Before an adopted period elapses, or while any hold remains, disposition is unavailable. Deletion requires a separate decision and reason. It removes only the saved package. The audit trail, original association records and independently stored backups remain intact.
