# Accounting and the journal

Open **Accounting** with a current association-wide accounting view grant. A post grant allows ordinary entries. A correction grant allows account, fund, mapping and period changes, accountant adjustments and reversals. A read-only accountant cannot post. The effective office and signed-in person are recorded separately.

## Setup

1. Confirm the fiscal year end in association settings. Add each open period using inclusive civil dates within one fiscal year. Periods cannot overlap. Changing the year end leaves previously recorded boundaries intact.
2. Add assets, liabilities, fund balances, income and expenses under **Accounts**. Add operating, reserve and restricted funds under **Funds**. A fund identifies the purpose of money. A cash account identifies where it is held.
3. Under **Posting mappings**, choose each fund and explicitly map its control and activity accounts. Funds can share a bank account. A source transaction requiring an unmapped purpose cannot post. A mapping alone never activates a charge.
4. Enter verified opening balances with the historical accounting date and corresponding offsets. There are no assumed balances or year-end dates.

A code and name can change. A classification stays fixed. To change classification, create a new account or fund and record any needed adjustment. Before retiring a record, remove or replace its mappings. Posted lines preserve the original names, codes and IDs.

## Posting

The journal uses accrual accounting and groups activity by accounting date. Service, payment and import dates are separate facts. Cash movements use the cash account lines and do not change the recognition date. The journal does not present a cash-basis income statement.

Choose **Journal** and **New journal entry**. Enter a reference, choose the accounting date, add any other applicable dates and add a file as evidence or select one. Everyone who can view accounting can open that file. A document right does not open it. Enter debit and credit lines in USD. Each amount accepts up to two decimal places and is stored as integer cents. Calculations that produce fractional cents round to nearest with ties away from zero.

- Add a split for each additional line. Every fund must balance independently. For a transfer between funds, enter both funds’ offsetting lines as well as the cash movements. Use the association’s approved accounts.
- For an accrual, enter the appropriate receivable or payable and its offset on the recognition date. Record settlement separately.
- For a recurring entry, choose a frequency. Review and explicitly post each subsequent occurrence from the original. The next date follows the original day, clamped to the last day of a shorter month. Only the lines, reference and memo repeat. Payment, service and import dates and evidence do not carry forward.
- To correct a manual posting, open **Reverse entry**, enter the reason and choose a date in an open period. The linked entry offsets the original lines. Post the replacement separately. An entry matched in a completed reconciliation cannot be reversed until that reconciliation is reopened. Any other match is released, and the bank line needs a new explanation. Transactions issued by another module must be corrected through that module to keep their source records in sync.

## Integration

Source modules authorize the originating action and call `postEntry` from `src/features/accounting/journal.server.ts` in the same database transaction. Pass a stable source type and ID for the business event. Repeating an identical request returns its original ID. Reusing the key for different content fails. Use `kind: "source"` for module-owned records and call `reverseEntry` with the matching source type on correction. When the entry moved a bank register, call `releaseBankLines` first.

Each line specifies a fund, one account ID or mapped purpose, debit or credit and positive integer cents. Pass the property, payer or vendor IDs on control lines when applicable. The service validates access, mappings, balances and periods before committing. The database also checks complete, balanced entries at commit and prevents edits, later additions or deletions.

## Registers and budgets

In **Registers**, assign each checking or savings register to a different asset account. The bank’s name and the last three or four digits of the account are optional and help to recognize it. Enter a confirmed zero opening date only when that account actually opened at zero. Otherwise record an opening entry with its offset in the journal. The balance stays unset until an opening is supplied. Record interest, fees and transfers from their bank line, or through the journal. A transfer between bank accounts within a fund credits the sending asset and debits the receiving asset. Add lines for splits. Follow a register reference to review the original posting, or record its cleared date separately. Filtering visible rows preserves the running balance. Choosing a fund recalculates activity for just that fund.

In **Budgets**, select a fund and fiscal year ending date. Record each income or expense allowance with a reason. An amendment keeps the earlier amounts. Copying the preceding year requires an empty destination and carries forward the latest amounts entered for that fund. The prior comparison covers the preceding annual window. Expense variance is budget less actual, and income variance is actual less budget. Positive variance is favorable. A blank budget differs from an explicit zero. Fund activity separates income and designated spending from transfers, opening amounts and equity adjustments.

## Statement review

Use **Statements** with a selected bank register. Import a UTF-8 CSV or a single-account USD OFX statement of at most 2 MB and 2,000 transactions. For CSV, choose the date, description and amount columns from the names in the file, either one signed column or separate positive debit and credit columns. Reference, transaction ID and status columns are optional. Choose the transaction ID when the file has one. The rows appear as they will be read before anything is saved. Each confirmed CSV preserves its mapping, which is offered again for files with the same columns. Unrecognized dates, amounts or statuses stop the import.

Check the account, transaction count, signed total and rows before confirming. The original is kept in private storage. Downloading it requires view and export grants. Replaying the same bytes and mapping does not add another import. A file with no transactions can still be kept as the document for a quiet month.

A line of $0.00 is a memo from the bank. It moves no money, and a journal line needs an amount, so there is nothing to match or record. It is set aside under **Lines that could not be imported** and the other lines are imported. An empty amount is a mistake in the file or in the chosen columns, and refuses the file.

Files and the feed may cover the same days. A row that is already held is recognized by its transaction ID, or by its date, amount and description, and is not added again. A file that lists the same row twice keeps both. Between a file and the feed, which number their rows differently, a posted line is the same when the register, day, amount and wording agree. Equal charges on one day stay as many as the bank lists. Different wording is accepted only if each side has a single line of that amount on that day, the texts share a word and no check numbers differ. Any other similar row from another source, up to three days apart, is proposed as a copy. Confirm that it is the same transaction, choosing which date to keep, or keep two. A copy is counted once and can be split again until its period is reconciled. A pending line becomes posted when the same transaction arrives as posted.

Each bank line then needs one explanation. These actions are available under **Statements** and **Reconcile**:

- **Match** it to one or more register entries whose signed amounts equal it. If a deposit is less than its entries, because a card or ACH service kept the difference, say so to record the [fee](#processing-fees) with the match.
- **Record this** posts a bank fee, interest, a transfer between two registers or another income or expense. It needs both the post and correct grants. The entry uses the bank’s date, respects locked periods and is matched in the same transaction. A transfer also settles the other account’s line when it has arrived, and uses the earlier of the two dates. A line that is matched or recorded cannot be recorded again. When an unmatched entry with the same amount exists, confirm that this is a different event.
- **Set aside** a line that is a copy, belongs to someone else or is a bank mistake, with a reason. It is not counted and can be restored until its period is reconciled.

Undoing a recorded entry posts a reversal. **Add a bank line by hand** enters a line from a paper statement. No import posts to the journal or marks an entry cleared.

### Optional read-only feed

Check institution support before connecting. In **Statements**, enter a fresh SimpleFIN Bridge setup token and the desired start date. The token works once, so the access it buys is saved before anything else is read. If the accounts cannot be read right then, choose **Read accounts** later. That needs no new token. If the token itself fails, the message says whether it can be tried again.

Map each USD account to its register. The bank’s name and the last digits of the account are compared with the ones recorded in **Registers**, and a register that clearly fits is suggested. Nothing is used until you confirm it. Confirming fills in the bank and last digits of a register that has none.

Daily refresh is off until enabled. The scheduled job rechecks the effective office and grants of the person who saved the mapping. Choose **Refresh now** to retrieve another window. Each fetch covers at most 30 days, including a week of overlap on later requests, and goes back further while a line is still pending. Lines outside the requested days are not imported. Each account keeps its own progress. A feed more than 48 hours behind is marked out of date.

| State | Meaning |
|---|---|
| Working | The last refresh was complete. |
| Needs attention, or needs attention at the bank | SimpleFIN sent a message, for example that the bank asks for a new sign-in, or one account could not be read. Everything that did arrive is kept. The missing days are asked for again. |
| Reconnect needed | The stored access no longer works. Use a new setup token. |
| Unreachable | SimpleFIN did not answer. The next refresh reads the same days. |

Whoever saved the mapping is notified when the feed needs attention or a new connection, and also by email if the daily refresh found it. They are told only while they may still manage the feed. The notice names no bank and repeats nothing the provider said. They can turn it off, or only the email, under **Account security**. The state on this screen always shows.

**Lines that could not be imported** lists what the feed set aside, with the reason: an amount of [zero](#import-and-review-statements), an unreadable amount or date, or an ID the bank used twice. The other lines are imported. If one moved money, add it by hand, then mark it as reviewed.

**Lines from before the first day** appear if an earlier version, or a connection with an earlier start date, brought some. Set all of them aside at once, or choose some. Shift and click takes a range. Lines that are matched, recorded, reconciled, decided or also listed by a file are not offered and never change. Each one set aside is in the audit log and can be counted again.

**Pending lines** have their own list. They are not counted, matched or recorded until the bank posts them. The posted line takes the place of the pending one, also when its ID, date or amount changed. A pending line that the bank stops listing is set aside, and counts again if it returns.

**The bank’s balance** is compared with the register on the same day after every refresh. The difference is shown with the unmatched bank lines, the unmatched register entries and the pending lines that explain it. What is left to explain is usually a missing opening balance or an entry on the wrong date. A difference never posts anything.

The connection is encrypted using a key derived from the installation’s authentication secret. After that secret changes, the feed says **Reconnect needed**. Reconnecting resets the mappings and turns off automatic refresh. Imported lines and matches stay. Disconnecting removes the local credential and preserves imported records. Revoke access with SimpleFIN Bridge as well. Manual entries and file imports remain available independently.

## Reconcile bank statements

1. Under **Reconcile**, select the register and enter the statement’s first and last dates and signed opening and closing balances. The next statement starts the day after the last one and opens with its closing balance. Add the bank’s statement as a file, such as its PDF, select an imported file, or leave both out. The added file is evidence for the reconciliation, not a library document. People with the accounting view and export grants can open it. Until the statement is completed, only the person who added it can. The bank lines held for those dates are used whatever their source.
2. Decide every line under **Needs a decision**. Suggestions have the same amount and are listed by how many days away they are, then by reference, counterparty and a verified payout link where present. If two are equally near, neither is highlighted. A suggestion never posts a transaction. Decisions are saved as they are made.
3. Check the differences, deposits in transit, and checks and payments not cleared. Open a count to see its rows. An entry recorded after the last date for a line the bank already shows is listed separately. An entry and its reversal are left out when the bank showed neither. Both stay in the journal. Pending lines are not counted.
4. Complete the statement. This requires:
   - the opening balance to equal the previous closing balance, or the verified opening entry or zero opening for the first statement
   - no gap in dates that contains a bank line
   - every posted bank line to be matched, recorded or set aside with a reason, and no possible copy left undecided
   - the opening balance plus the bank lines to equal the closing balance exactly
   - the register balance, adjusted for outstanding items, to equal the closing balance exactly
5. To correct a statement, reopen the latest reconciliation with approval and a reason. Reopen any overlapping financial lock first. Earlier versions remain available. Reopening restores prior manual clearance dates and keeps the matches, recorded entries and set-aside reasons. Reconcile the corrected period again.

### Processing fees

A card or ACH service often pays out less than the owners paid. Record the payments in full and what the service kept as an expense. Income is then not too low, and the deposit equals the bank to the cent.

First choose the expense account for **Processor fees** of each fund under **Posting mappings**. Then enter the fee in one place:

- with the deposit, under **Billing → Deposits**
- with the bank line, when you match it to deposits that add up to more. The entry carries the date of the bank line. Undoing the match reverses it. So does reversing one of the deposits
- with imported payments, in [Migration](MIGRATION-PREVIEWS.md#processing-fees), also long after the payments were imported

Payments collected through the connected Stripe account bring their own fees and need none of this.

A reconciliation lists **Deposits with a processing fee**: the payments, the fee and what went to the bank, for each deposit and in total. **Reports** has the same list for its dates.

### Settle imported history

Imported ledger rows have no bank lines to match. Under **Reconcile**, **Settle imported history** marks them as cleared together:

1. Enter the date and the balance of a bank statement, and add the statement if you have it.
2. Mark the rows that the bank had not seen by that date. They stay outstanding for the next statement.
3. If the register equals the balance exactly, write what this rests on and settle.

Only imported rows are settled, never entries recorded here. It is refused if bank lines for those dates still need a decision. The settled range appears under **Completed statements** with its reason, and the audit trail keeps it. The next statement starts the day after. To correct it, reopen it like any statement.

An opening balance that was undone in Migration is not counted, and neither is its reversal. While a completed statement starts from an opening balance, that balance cannot be reversed. Reopen the statement first.

## Reports and treasurer review

**Treasurer review** groups current bank exceptions, outstanding and undeposited amounts, overdue balances, returns, missing evidence, approvals and upcoming bills. Open a count and follow the record or the permitted action. Bank status is association-wide. Vendor details require vendor and payable view permissions.

**Reports** uses the selected date range and optional fund. Compare the previous year and drill through to journal lines and evidence. Journal and trial amounts are debit positive and credit negative. Balance-sheet accounts use their natural sides. The income statement uses recognition dates. Cash flows show posted bank-account movements. Aging uses installment due dates and obligations outstanding through the selected date. Annual budgets compare against selected-period activity. PDF and spreadsheet-safe CSV downloads require accounting export authority. CSV amounts are integer USD cents.

## Close and archive

Preview a month end or the configured fiscal year end under **Close and archive**. Review every exception and reconciliation. Saving with correction and approval authority freezes the board packet and locks all posting paths for that range. Accounts carry forward through the continuing ledger. The carry-forward schedule combines accumulated income and expenses by fund without posting duplicate openings. Annual packets preserve the reports for download even if the period is reopened. A viewer needs the applicable vendor and payable permissions for packets containing restricted vendor details.

Only the separate totals shown under **Member summary** can be approved and then published. Publication requires its own accounting permission. Approved households see the released totals in **My homes**. Withdrawal removes that release. Reopening requires correction and approval authority, records the reason and retires the member release. Reopen every covering period before posting a dated correction, then review and close each again.
