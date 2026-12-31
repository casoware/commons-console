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

Choose **Journal** and **New journal entry**. Enter a reference, choose the accounting date, add any other applicable dates and select the exact version of a private document for evidence. A viewer needs current access to the document to see and open that version. Enter debit and credit lines in USD. Each amount accepts up to two decimal places and is stored as integer cents. Calculations that produce fractional cents round to nearest with ties away from zero.

- Add a split for each additional line. Every fund must balance independently. For a transfer between funds, enter both funds’ offsetting lines as well as the cash movements. Use the association’s approved accounts.
- For an accrual, enter the appropriate receivable or payable and its offset on the recognition date. Record settlement separately.
- For a recurring entry, choose a frequency. Review and explicitly post each subsequent occurrence from the original. The next date follows the original day, clamped to the last day of a shorter month. Only the lines, reference and memo repeat. Payment, service and import dates and evidence do not carry forward.
- To correct a manual posting, open **Reverse entry**, enter the reason and choose a date in an open period. The linked entry offsets the original lines. Post the replacement separately. Transactions issued by another module must be corrected through that module to keep their source records in sync.

## Integration

Source modules authorize the originating action and call `postEntry` from `src/features/accounting/journal.server.ts` in the same database transaction. Pass a stable source type and ID for the business event. Repeating an identical request returns its original ID. Reusing the key for different content fails. Use `kind: "source"` for module-owned records and call `reverseEntry` with the matching source type on correction.

Each line specifies a fund, one account ID or mapped purpose, debit or credit and positive integer cents. Pass the property, payer or vendor IDs on control lines when applicable. The service validates access, mappings, balances and periods before committing. The database also checks complete, balanced entries at commit and prevents edits, later additions or deletions.

## Registers and budgets

In **Registers**, assign each checking or savings register to a different asset account. Enter a confirmed zero opening date only when that account actually opened at zero. Otherwise record an opening entry with its offset in the journal. The balance stays unset until an opening is supplied. Enter interest, fees and transfers through the journal. A transfer between bank accounts within a fund credits the sending asset and debits the receiving asset. Add lines for splits. Follow a register reference to review the original posting, or record its cleared date separately. Filtering visible rows preserves the running balance. Choosing a fund recalculates activity for just that fund.

In **Budgets**, select a fund and fiscal year ending date. Record each income or expense allowance with a reason. An amendment keeps the earlier amounts. Copying the preceding year requires an empty destination and carries forward the latest amounts entered for that fund. The prior comparison covers the preceding annual window. Expense variance is budget less actual, and income variance is actual less budget. Positive variance is favorable. A blank budget differs from an explicit zero. Fund activity separates income and designated spending from transfers, opening amounts and equity adjustments.

## Statement review

Use **Statements** with a selected bank register. Import a UTF-8 CSV or a single-account USD OFX statement of at most 2 MB and 2,000 transactions. For CSV, supply the exact column headers, date order and either signed amounts or separate positive debit and credit columns. A status column can distinguish pending and posted rows. Provide the transaction ID column when available. Each confirmed CSV preserves its mapping for reuse. Unrecognized dates, amounts or statuses stop the import.

Check the account, transaction count, signed total and rows before confirming. The original is kept in private storage. Downloading it requires view and export grants. Replaying the same bytes and mapping does not add another import. Related files can update a pending item to posted. Review potential duplicates and choose whether to keep both, mark a duplicate or replace a pending item. No import posts to the journal or marks an entry cleared.

### Optional read-only feed

Check institution support before connecting. In **Statements**, enter a fresh SimpleFIN Bridge setup token and the desired start date. Map each USD account to its register. Daily refresh is off until enabled. The scheduled job rechecks the effective office and grants of the person who saved the mapping. Choose **Refresh now** to retrieve another window. Each fetch covers at most 30 days, including a week of overlap on later requests. A feed more than 48 hours behind is marked out of date.

The connection is encrypted using a key derived from the installation’s authentication secret. A replacement secret requires reconnection. Reconnecting resets the mappings and turns off automatic refresh. Disconnecting removes the local credential and preserves imported records. Revoke access with SimpleFIN Bridge as well. Manual entries and file imports remain available independently.
