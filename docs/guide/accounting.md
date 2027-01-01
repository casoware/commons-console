# Accounting

A journal by fund, with budgets, bank reconciliation, reports and period close.

## Who can do what

| Task | Grant |
|---|---|
| Look, without posting | `accounting · view` |
| Ordinary entries | `accounting · post` |
| Accounts, funds, periods, adjustments and reversals | `accounting · correct` |
| PDF and CSV downloads | `accounting · export` |

## Set up

1. Confirm the fiscal year end in **Settings**, then add periods under **Fiscal periods**.
2. Add accounts under **Accounts** and funds under **Funds**, for example operating and reserve.
3. Under **Posting mappings**, choose the accounts each fund uses.
4. Under **Registers**, add each checking or savings account.
5. Post verified opening balances. None are assumed.

## Day to day

- **Journal** and **Registers** show 20 records per page. Press a heading to sort by it, and a reference to open the record above the table.
- **Journal**: **New journal entry** with a reference, date, lines and optional evidence. Every fund has to balance by itself. To fix a posted entry, use **Reverse entry** and post a new one.
- **Budgets**: record allowances per fund and year. Amendments keep the earlier figures.
- **Statements**: import a CSV or OFX file, or connect the read-only SimpleFIN feed. Pick the columns from the file’s own names. Confirm possible copies, then match each bank line, record it (fee, interest, transfer or other) or set it aside with a reason. An import posts nothing by itself. With the feed, the bank’s balance is compared with the register, pending lines wait in their own list, and messages from the bank appear above the lines. When a payout is less than the payments in it, choose them and record the difference as the [processing fee](../ACCOUNTING.md#processing-fees).

## Month and year end

![A completed bank reconciliation: statement and book balances agree, and each bank line is listed with the ledger entry matched to it](../images/reconciliation.png)

![Bank lines of a statement being decided: one with a suggested match to accept, record or set aside, two already explained including a recorded bank fee, and one set aside with its reason](../images/statement-lines.png)

1. **Reconcile**: pick the register, enter the statement’s dates and balances, and add the bank’s PDF if you have it. Decide every bank line, and complete when the differences are zero. A month without transactions works the same way.
2. **Treasurer review**, which Accounting opens on: work through the open exceptions.
3. **Reports**: run the statements for a date range and fund, and download PDF or CSV.
4. **Close and archive**: preview, review and lock the period with its board packet. A separate member summary can be approved and published to households.

## Limits

- Accrual accounting in US dollars.
- Posted entries cannot be edited or deleted.
- Reversing an entry that billing or vendor payments created is done there, so both stay in step.
- Dating a correction into a closed period means reopening it, with a reason.

More detail: [Accounting and the journal](../ACCOUNTING.md).
