# Accounting and the journal

Open **Accounting** with a current association-wide accounting view grant. A post grant allows ordinary entries. A correction grant allows bank review, reconciliation, changes to accounts, funds, budgets and setup, accountant adjustments and reversals. A read-only accountant cannot post. The effective office and signed-in person are recorded separately.

## Setup

**Set up the books** lists what is still missing, on **At a glance** and on the setup pages, and is gone once nothing is. Only people who may change the setup see it.

1. Add assets, liabilities, fund balances, income and expenses under **Chart of accounts**. An empty chart offers a standard one for a homeowners association, with an operating and a reserve fund, as a table to adjust before it is saved. **Edit as a table** changes many accounts or funds at once. A table is saved as a whole or not at all, and two rows can trade their codes. Mark an asset as held at the bank to give it a register at once. Add operating, reserve and restricted funds under **Funds**. A fund identifies the purpose of money. A bank account identifies where it is held.
2. Under **Bank accounts and feed**, add each bank account. Each one uses an asset account of its own.
3. Under **Automatic posting**, choose the accounts of each fund. One table holds the accounts of all funds and is saved together. **Fill in what fits** chooses the account that another fund uses for the same purpose, or the only one with a fitting name, and saves nothing by itself. Below, the page lists each event that the application posts by itself, what it debits and credits, and the newest example. Any active account of the right type fits, except that only cash can be a bank account. Funds can share accounts. An event whose account is missing cannot post. The page marks the accounts that a fund lacks for what it does: invoices and payments, and vendor bills, which the first operating fund is expected to do, and transfers once there are two funds. The others say **Not needed yet**. Choosing an account never activates a charge. A change counts for later entries only, so move a balance left in the old account with an entry.
4. Enter verified opening balances with the historical accounting date. From the list of what is missing, the entry has a line for each bank account, and the fund balance takes the difference. There are no assumed balances.

### Fiscal years

The fiscal year starts on January 1 unless another month is chosen under **Fiscal year**. Years are added by the application, never by hand: the current one at start and by a daily job, the next one 60 days before it begins or when its budget is started, and earlier ones when an entry or an import needs them. Each is added once, and the database refuses two that share a day. Periods that were entered by hand in an earlier version stay as they are. After a change of the start month, years that hold anything keep their dates, and a shorter or longer year closes the gap.

A code and name can change. A classification stays fixed. To change classification, create a new account or fund and record any needed adjustment. Before retiring a record, replace it under **Automatic posting**. Posted lines preserve the original names, codes and IDs.

## Posting

The journal uses accrual accounting and groups activity by accounting date. Service, payment and import dates are separate facts. Cash movements use the cash account lines and do not change the recognition date. The journal does not present a cash-basis income statement.

Choose **Transactions** and **New entry**. Enter a reference, choose the accounting date, add any other applicable dates and add a file as evidence or select one. Everyone who can view accounting can open that file. A document right does not open it. Enter debit and credit lines in USD. Each amount accepts up to two decimal places and is stored as integer cents. Calculations that produce fractional cents round to nearest with ties away from zero.

**Quick entry**, on **At a glance**, **Bank** and **Transactions**, posts a bank fee, interest or a transfer from an amount and a date. The server writes the lines: the account of the last fee or interest, the fund that the bank account mostly holds, and for a transfer between funds the lines that keep each fund in balance. It takes the same right as any new entry, and a request that is sent twice posts once. Money can change its fund and stay in one bank account. Such an entry is no bank activity, so bank review leaves it out. In a reconciliation its two lines cancel out: tick both.

- Add a split for each additional line. Every fund must balance independently. For a transfer between funds, enter both funds’ offsetting lines as well as the cash movements. Use the association’s approved accounts. [Transfers](#transfers) says what counts as one.
- For an accrual, enter the appropriate receivable or payable and its offset on the recognition date. Record settlement separately.
- For a recurring entry, choose a frequency. Review and explicitly post each subsequent occurrence from the original. The next date follows the original day, clamped to the last day of a shorter month. Only the lines, reference and memo repeat. Payment, service and import dates and evidence do not carry forward.
- To correct a manual posting, open the entry, choose **Reverse**, enter the reason and choose a date in an open period. The linked entry offsets the original lines. Post the replacement separately. An entry matched in a completed reconciliation cannot be reversed until that reconciliation is reopened. Any other match is released, and the bank line needs a new explanation. Transactions issued by another module must be corrected through that module to keep their source records in sync.

## Integration

Source modules authorize the originating action and call `postEntry` from `src/features/accounting/journal.server.ts` in the same database transaction. Pass a stable source type and ID for the business event. Repeating an identical request returns its original ID. Reusing the key for different content fails. Use `kind: "source"` for module-owned records and call `reverseEntry` with the matching source type on correction. When the entry moved a bank register, call `releaseBankLines` first.

Each line specifies a fund, one account ID or a purpose from automatic posting, debit or credit and positive integer cents. Pass the property, payer or vendor IDs on control lines when applicable. The service validates access, accounts, balances and periods before committing, and adds the fiscal year if it is missing. The database also checks complete, balanced entries at commit and prevents edits, later additions or deletions.

## Registers and budgets

**Transactions** lists every entry. Choose an account for its register with a running balance, and a fund or dates to narrow it. Rows open in place. For a bank account, the register shows which entries are reconciled and which are not at the bank yet. An open entry, bank line, reconciliation or archive shows its reference, with buttons to copy it or a link that opens the same record.

The bank’s name and the last three or four digits of an account are optional and help to recognize it. Enter a confirmed zero opening date only when the account actually opened at zero. Otherwise post an opening entry with its offset. The balance stays unset until then. A transfer between bank accounts within a fund credits the sending asset and debits the receiving asset.

In **Budgets**, select a fund and fiscal year, and type the amounts into the table. An amendment keeps the earlier amounts. Copying the preceding year requires an empty destination and carries forward the latest amounts entered for that fund. The prior comparison covers the preceding annual window. Expense variance is budget less actual, and income variance is actual less budget. Positive variance is favorable. A blank budget differs from an explicit zero. Fund activity separates income and designated spending from transfers, opening amounts and equity adjustments.

## Bank review

The application matches what is clear by itself. **Bank** lists the lines of one bank account that need a person, newest first. Each has one suggestion with its reason, in this order: a payment, bill or entry of the same amount, several entries that add up to it, a rule, a transfer to another bank account, and a bank fee or interest. A check number decides first: a line with a number suggests the entry that names it, and never one that names another. Entries are then ordered by what fits the line best: the same day first, then the payer’s or payee’s name in the bank’s wording, then the nearest day. Words such as “deposit” or “payment” are no name. A line without a description is compared by amount, date and check number.

A match is **clear** when one entry leads in that order and no other entry has the same amount on its day, unless the check number decides. An entry that leads for two lines is clear for neither, unless it fits one of them better. When as many lines as entries have the same amount on the same day, as with dues, they are paired one to one and can be accepted together: which is which does not matter to the books. With one line or entry more, somebody has to choose. For a check, the number decides: without one, an entry more than 3 days away is a possible match and never a clear one. An entry more than 3 days away shows how far it is. Above the table, the lines are counted by what was found, and each count filters the list.

Accepting twice, or from two browsers, gives one match. Clear matches that are left to a person, and lines of the same amount and day, can be accepted together.

### Automatic matching

**Match clear lines automatically**, under **Bank accounts and feed**, is on unless somebody turns it off, which takes the post and correct grants. It runs right after a file, a feed refresh or an entry arrives, and otherwise within a minute of any payment, deposit or bill. Turned off, every line waits until somebody accepts it.

To act without anybody looking takes more than to suggest. A clear match is made only when all of this is true:

- The next best entry is clearly worse: it lacks the check number or the name, or is more than 3 days further away. The same goes for any other line that the entry could belong to, including pending lines and possible copies.
- The entry is at most 10 days before the bank’s date and 3 days after it. With the number of the check it can be 120 days before. A check without its number needs an entry within 3 days.
- The line matches everything that the entry did in this account, and no line of another bank account looks like the other side, unless the entry is a transfer.
- Several entries are the only set that adds up, and there were few enough ways to try that it is no coincidence, or they are all of one day.
- Neither date is in a locked or closed period, or before the end of a completed reconciliation.
- Nobody undid a match of this line or entry before.

A posted line takes the place of its pending one when the amount is the same, the texts fit and no third line could be meant.

**Recorded by itself.** A line becomes a new entry only if the bank itself calls it a fee or interest and names nobody else, or if a rule says so. No unmatched entry near the date may explain it in whole or in part. “Management fee” with a name is a bill and waits. The entry goes to the account of the rule, or to the one used for the same text before, or to the only account whose name fits, such as “Bank fees” or “Interest”. Otherwise it waits once, and later lines follow. A transfer that is not in the books is never recorded by itself. Nothing dated before the day automatic matching was first turned on is recorded, since imported history may hold it already. Such a line is matched if it is clear, and otherwise waits with its suggestion.

**Undo.** The page says how many lines were matched automatically in the last 30 days and leads to **Done**, where each shows the reason. Undo one, or select several. The line waits again as before, an entry that was recorded for it is reversed, and the application leaves that line and its entries to people from then on. The audit log names the system and the reason.

A bank line is compared with the accounting date of the entry that moved the bank account: for a deposit its own date, not the day a payment was received or posted. Undoing an import releases the matches that the application made with its entries. Matches that a person made stop it.

**Several entries for one line.** A deposit can cover several payments, and one withdrawal several bills. When no entry near the date has the amount of a line, the unmatched entries of its side are put together, from its own day back to 5 days before it. That covers the business days a processor takes, with a weekend between. Entries of the line’s day go first, then the fewest entries, then the nearest days. The match is clear when no other set adds up within the same days, no other line could be one of the entries, and no line of another bank account looks like the other side of a transfer. Otherwise the sets are listed to choose from. An entry that is the clear match of another line is in no set. Checks with different numbers are never one withdrawal, and entries that all name the number of the line’s check go with it. The search puts up to 4 entries together, from the 60 nearest counted in whole days, and also tries everything that was recorded on one day, up to 20 register lines. Accepting matches the line to all entries of the set at once, or to none.

When the sets differ only in entries of the same amount, day, accounts and funds, any of them gives the same books. The first ones are taken, and the match is clear as long as there are enough of them for every line.

If nothing adds up for money in, the search also takes off entries of the other direction near the date, one or all of a day. That is a payout whose fee is in the books as an entry of its own. It is clear when it is the only set and at most 10 percent was kept.

**Nothing of this amount, but unmatched entries near the date.** From 5 days before a line to 3 days after it, entries that nobody has matched may explain it in part. The line says how many there are, before any rule or earlier choice, and offers no recording with one click. Opening the line still allows it, with a warning when those entries come to at least the amount of the line. A line that the bank itself calls a fee or interest can be recorded as before.

Opening a line shows every choice in place:

- **Match** it to one or more entries whose signed amounts equal it. If a deposit is less than its entries, because a card or ACH service kept the difference, say so to record the [fee](#processing-fees) with the match. If an unmatched entry near the date has exactly this amount, it is the fee, and it is matched instead of recorded again.
- **Record a new entry** posts a bank fee, interest, a transfer or another income or expense, to one account or split between several. It needs both the post and correct grants. The entry uses the bank’s date, respects locked periods and is matched in the same transaction. A transfer also settles the other account’s line when it has arrived, and uses the earlier of the two dates. When an unmatched entry with the same amount exists, confirm that this is a different event.
- **Set it aside** when it is a copy, belongs to someone else or is a bank mistake, with a reason. It is not counted and can be restored until its period is reconciled.

**Rules** hold a text, an account and a fund, for one bank account or for all. They are made while recording a line, with **Do this from now on**. A rule records its lines automatically or only suggests, which can be changed for each under **Rules**. If two rules with texts of the same length disagree, a person decides. Undoing a recorded entry posts a reversal. **Add a line** enters a line from a paper statement.

### Transfers

An entry that only moves money between the association’s own bank accounts or funds is a transfer, whoever entered it and whatever its type says. It can hold both sides, or be one of two entries through an account between them: one takes the money out of a bank account, and another puts the same amount into a second one at most 10 days apart. An entry with income, an expense, an owner or a vendor is none, and neither is an opening balance.

A transfer is neither received nor paid. The **Statement of cash flows** has a part of its own for it, with a line for each fund, and the changes of each fund have the line **Transfers between funds**. For all funds together it is zero, unless one side falls outside the period. The line stays with its zero when transfers cancel out, and its tooltip says why. Other lines without an amount are left out.

Two lines of different bank accounts look like a transfer when their amounts are opposite and they are at most 3 days apart, or 10 days if the bank’s wording says transfer, and no other line is as near. If an entry of that amount is in the books already, the line says so, and nothing is recorded with one click.

### Import lines from a file

Under **Bank accounts and feed**, choose **Import lines from a file** in the row of the account. It takes a UTF-8 CSV or a single-account USD OFX file of at most 2 MB and 2,000 transactions. PDF statements are used under **Reconcile** instead. For CSV, choose the day, description and amount columns from the names in the file, either one signed column or separate positive debit and credit columns. When the file has several day columns, such as posting and effective date, each shows how many of its rows fit lines that are here. The posting date is the default. Check number, reference number, transaction ID, status and running balance are optional, and each is kept in its own field. Each column can be one of them. A column chosen twice is refused by name. Each confirmed CSV preserves its mapping, which is offered again for files with the same columns. A column that an earlier file was read without is suggested. Unrecognized dates, amounts or statuses stop the import.

Before anything is added, the preview counts the rows that are new, here already, possible copies, and the posting of a pending line. If the file has a running balance, the preview checks it against the amounts and counts the disagreements. When all agree, its balance at each month end is offered as the closing balance under **Reconcile**, and its last balance is the bank’s figure on the **Bank** page until the feed reports one of that day or a later one. For a CSV file that was added before balances were kept, the figure is read from the original, if a column is named as a balance and agrees with every amount. If the original cannot be read, or has a column of amounts that nobody named, the **Bank** page asks to add the file again.

Check the account, transaction count, signed total and rows before confirming. The original is kept in private storage. Downloading it requires view and export grants. Adding the same file again adds no line.

A file can know more than the lines that are here. The preview then offers to fill in the check number, reference number and transaction ID where a line has none, and counts them. Nothing else about a line changes: not its amount, date, description or match. The audit log names each line and what was filled in. So a file that was first read without these columns can be added again with them.

If check numbers stand only in the description of lines, the **Bank** page offers once to keep them in their own field, after showing the list. **Undo** takes that back.

A file with no transactions can still be kept as the document for a quiet month.

A line of $0.00 is a memo from the bank. It moves no money, and a journal line needs an amount, so there is nothing to match or record. It is set aside and the other lines are imported. An empty amount is a mistake in the file or in the chosen columns, and refuses the file.

Files and the feed may cover the same days. A row that is already held is recognized by its transaction ID, or by its date, amount and description, and is not added again. That also holds when only one of the two was read with transaction IDs. A file that lists the same row twice keeps both. Between a file and the feed, which number their rows differently, a posted line is the same when the register, day, amount and wording agree. Equal charges on one day stay as many as the bank lists. Different wording is accepted only if each side has a single line of that amount on that day, the texts share a word and no check numbers differ. Any other similar row from another source, up to three days apart, is proposed as a copy. Confirm that it is the same transaction, choosing which date to keep, or keep two. A copy is counted once and can be split again until its period is reconciled. A pending line becomes posted when the same transaction arrives as posted.

When a file holds the posting of a line the feed still lists as pending, and the texts differ, **Bank** shows one row: **Same line** joins them, and opening it offers to keep two.

### Optional read-only feed

Check institution support before connecting. Under **Bank accounts and feed**, choose **Connect the feed** and enter a fresh SimpleFIN Bridge setup token and the desired start date. The token works once, so the access it buys is saved before anything else is read. If the accounts cannot be read right then, choose **Read the list of accounts** later. That needs no new token. If the token itself fails, the message says whether it can be tried again.

Choose the bank account for each USD account of the feed. The bank’s name and the last digits are compared, and one that clearly fits is suggested. Nothing is used until you confirm it. Confirming fills in the bank and last digits where there are none.

The feed refreshes by itself every morning unless this is turned off. The scheduled job rechecks the effective office and grants of the person who saved the accounts. **Refresh now** is only on this page. The provider allows 24 requests a day, and too many can end the connection, so the application counts all of them and stops there. By hand it asks at most 6 times in 24 hours, and once an hour when the feed is up to date. That leaves the larger part for the morning refresh, which may need several requests to catch up. The page shows how many were used and when the last automatic refresh ran.

Each fetch covers at most 30 days, including a week of overlap on later requests, and goes back further while a line is still pending. Lines outside the requested days are not imported. Each account keeps its own progress. A feed more than 48 hours behind is marked out of date.

| State | Meaning |
|---|---|
| Working | The last refresh was complete. |
| Needs attention, or needs attention at the bank | SimpleFIN sent a message, for example that the bank asks for a new sign-in, or one account could not be read. Everything that did arrive is kept. The missing days are asked for again. |
| Reconnect needed | The stored access no longer works. Use a new setup token. |
| Unreachable | SimpleFIN did not answer. The next refresh reads the same days. |

Whoever saved the mapping is notified when the feed needs attention or a new connection, and also by email if the daily refresh found it. They are told only while they may still manage the feed. The notice names no bank and repeats nothing the provider said. They can turn it off, or only the email, under **Account security**. The working pages show a short state that links here.

**Lines that could not be read**, above the lines under **Bank**, holds what was set aside, with the reason: an amount of zero, an unreadable amount or date, or an ID the bank used twice. The other lines are imported. If one moved money, add it by hand, then mark it as reviewed.

**Lines from before the first day** appear if an earlier version, or a connection with an earlier start date, brought some. Set all of them aside at once, or choose some. Shift and click takes a range. Lines that are matched, recorded, reconciled, decided or also listed by a file are not offered and never change. Each one set aside is in the audit log and can be counted again.

**Pending lines** have their own list. They are not counted, matched or recorded until the bank posts them. The posted line takes the place of the pending one, also when its ID, date or amount changed. A pending line that the bank stops listing is set aside, and counts again if it returns.

**The bank’s balance** is compared with the books on the same day after every refresh. Without a newer one from the feed, the running balance at the end of a file stands in, and says so. Its tooltip names what explains the difference. What is left to explain is usually a missing opening balance or an entry on the wrong date. A difference never posts anything.

The connection is encrypted using a key derived from the installation’s authentication secret. After that secret changes, the feed says **Reconnect needed**. Reconnecting asks for the accounts again. Imported lines and matches stay. Disconnecting needs the right to manage access and the typed name of a bank account. It removes the local credential and preserves imported records. Revoke access with SimpleFIN Bridge as well. Manual entries and file imports remain available independently.

## Reconcile bank statements

1. Under **Reconcile**, choose the bank account and **Start with a statement**. Add the bank’s PDF. If the file holds text, the closing date and balance are read from it in the browser, for you to compare. A scanned page has none, so type them. The next statement starts the day after the last one and opens with its closing balance. The file is evidence for the reconciliation, not a library document. People with the accounting view and export grants can open it. Until the statement is finished, only the person who added it can.
2. The entries of the period and older ones that are still open are listed beside the statement. Those matched to a bank line are ticked, and that is changed under **Bank**. Tick the others that the statement shows, singly or as a range. This works without any bank lines too. Ticks are saved as you make them and change nothing in the books.
3. The figures on top follow: opening, cleared in and out, closing, and the difference.
4. Finish when the difference is zero. This requires:
   - the opening balance to equal the previous closing balance, or the verified opening entry or zero opening for the first statement
   - no gap in dates that contains a bank line
   - every posted bank line of the period to have its answer under **Bank**, and no possible copy left undecided
   - the opening balance plus the cleared entries to equal the closing balance exactly
   - the register balance, adjusted for outstanding items, to equal the closing balance exactly
5. A finished statement gives a reconciliation report, and its entries cannot be changed. To correct it, reopen the latest reconciliation with approval and a reason. Reopen any overlapping financial lock first. Earlier versions remain available. Reopening restores prior manual clearance dates and keeps the matches, recorded entries and set-aside reasons. Reconcile the corrected period again.

### Processing fees

A card or ACH service often pays out less than the owners paid. Record the payments in full and what the service kept as an expense. Income is then not too low, and the deposit equals the bank to the cent.

First choose the expense account for **Processor fees** of each fund under **Automatic posting**. Then enter the fee in one place:

- with the deposit, under **Billing → Deposits**
- with the bank line under **Bank**, when you match it to deposits that add up to more. The entry carries the date of the bank line. Undoing the match reverses it. So does reversing one of the deposits
- with imported payments, in [Migration](MIGRATION-PREVIEWS.md#processing-fees), also long after the payments were imported

Payments collected through the connected Stripe account bring their own fees and need none of this.

The report **Processor fees** lists what was collected, what was kept and what was deposited, with the total of each. An entry made by hand or imported counts when it holds both the deposit and the fee. What else is in the fee account, such as a fee without its deposit, is listed below, so that the last total is the one of the general ledger for the same dates and fund.

### Settle imported history

Imported ledger rows have no bank lines to match. Under **Reconcile**, **Settle imported entries** marks them as cleared together:

1. Enter the date and the balance of a bank statement, and add the statement if you have it.
2. Mark the rows that the bank had not seen by that date. They stay outstanding for the next statement.
3. If the register equals the balance exactly, write what this rests on and settle.

Only imported rows are settled, never entries recorded here. It is refused if bank lines for those dates still need a decision. The settled range appears among the statements with its reason, and the audit trail keeps it. The next statement starts the day after. To correct it, reopen it like any statement.

An opening balance that was undone in Migration is not counted, and neither is its reversal. While a completed statement starts from an opening balance, that balance cannot be reversed. Reopen the statement first.

## Reports

**At a glance** counts what needs doing: bank lines, statements to reconcile, missing accounts for automatic posting, overdue balances, undeposited payments, missing evidence, approvals, upcoming bills, control accounts that differ and closed periods that are out of date. Bank lines are only those that need a person. Above them is when lines were last matched automatically. Vendor details require vendor and payable view permissions.

The charts under it show income and expenses by month, each account against its budget, and the balance of the reserve funds at the end of each month. They take their amounts from **Income and expenses** and **Reserve fund activity**, so they show what the reports show. The budget is for the fiscal year in which the period ends, and is compared with that year up to the end of the period. Without a budget for the year, whoever may enter one sees a link to **Budgets** there.

| Report | About | Shows |
|---|---|---|
| Balance sheet | A day | Cash at bank and other assets, liabilities and fund balances, with the results of earlier years and of this one |
| Income and expenses | A period | By account, with the fund balances at the start and the end. With the budget it is **Budget against actual** |
| Statement of cash flows | A period | What was received and paid, for operating and for reserve and investing activities, the transfers between funds, and the cash at the start and the end |
| Reserve fund activity | A period | Balance at the start, what was added and spent, and where the money is |
| Owed by owners, owed to vendors | A day | By days past the due date, compared with the general ledger. What owners owe has a subtotal for each home, one line for each, or only the ages without names. It follows the posted dates, and lists payments received by that day and posted later below the total |
| Control accounts | A day | What the general ledger holds as owed by owners, paid ahead and owed to vendors, beside the open invoices and bills, and the entries made there by hand |
| Trial balance | A day | Debits and credits, with income and expenses since the start of the fiscal year |
| General ledger | A period | Every line by account with its balance |
| Bank reconciliation | A statement | The bank’s side, the books, what cleared and what is outstanding |

The funds can stand side by side, also with an earlier period beside their total. Each statement ends with a check line that has to be zero, and is red when it is not: the balance sheet balances, the fund balances equal assets less liabilities, and the cash at the end is what the bank accounts hold.

The statement of cash flows uses the direct method. What an operating fund receives and pays is an operating activity. What any other fund receives and pays belongs to reserve and investing activities. The account names play no part in it.

Lists of payments, deposits, assessments, processor fees and payments to vendors are beside them. What is owed or paid to vendors also needs the rights to see vendors and bills. Without them the list of reports says so, and the report names the missing rights. **Paid to vendors** adds up the payments of vendor bills. Expense entries without a bill name no vendor, so the report gives only their number and links to the general ledger for the same period. That number leaves out entries undone by the end of the period and what a payment processor kept, which is in the list of processor fees. Income and expenses use recognition dates. Aging uses installment due dates and what was outstanding through the chosen day.

The screen, the PDF, the printed page and the CSV come from one statement, so they cannot differ. Every day and time, including the year an entry falls in when it is recorded late on the last evening, is the one at the association, whatever the zone of the server or the reader. Negative amounts are in parentheses. In the CSV, amounts are decimal numbers with a minus sign, and text that a spreadsheet could run is made harmless. Print, PDF and CSV require accounting export authority.

### Control accounts

The accounts chosen under **Automatic posting** for what owners owe, what they paid ahead and what vendors are owed have to equal the open invoices and bills. Billing and Vendors post to them. **Control accounts** compares them for each fund, and lists what was entered there by hand. Without the rights to vendors and bills it leaves out what vendors are owed and says so. **At a glance** shows each difference.

A manual entry that uses such an account says so before it is posted. It is not stopped, because it can be the correction of a difference.

## Close and archive

Choose a month or a fiscal year under **Close and archive** and compare its figures. Closing with correction and approval authority keeps the statements of the period and locks all posting paths for that range. Accounts carry forward through the continuing ledger. Income and expenses of a past year show as the results of earlier years, without a posted closing entry. The kept statements stay available even if the period is reopened. A period closed by an earlier version keeps its totals only. A viewer needs the applicable vendor and payable permissions for packets containing restricted vendor details.

The first statements are also for owners, and name none of them: balance sheet, income and expenses, budget against actual, cash flows, reserve fund activity, and what owners owe in total by age. There is no page for a budget or a reserve fund that does not exist. **PDF for owners** has only these. Once they are approved and then published, approved households read them in **My homes** and get the same PDF. Publication requires its own accounting permission. Withdrawal removes that release.

Closing a month leaves earlier open months open. An entry dated in one of them changes what the closed period says. The kept statements do not change by themselves, as the board approved them. Instead the period, its statements and its files say that they are **out of date**, with the number of later entries, to the board and to owners. **Bring up to date** closes the period again with the books as they are now. It needs correction and approval authority. The new statements have to be approved and published again, and until then owners see none for that period. A period that an earlier version closed is out of date as well. Changes to a budget or to the name of an account do not count.

Reopening requires correction and approval authority, records the reason and retires the member release. Reopen every covering period before posting a dated correction, then review and close each again.
