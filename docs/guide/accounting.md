# Accounting

The books by fund: bank review, reconciliation, financial statements, budgets and period close.

![The start page of accounting: balances of the bank accounts, what needs doing with counts, and the money in each fund](../images/accounting-start.png)

**At a glance** lists what needs doing. Each row opens the right list. Below are charts of income and expenses, the budget and the reserve fund, for any period.

## The monthly routine

### 1. Review the bank

![Bank review: each line shows its amount and a suggestion with the reason, and one line is open to choose an entry, record a new one or set it aside](../images/bank-review.png)

Lines that are clear are matched by themselves, and the bank’s own fees and interest are recorded. Press **… matched automatically** to see them with their reasons. **Undo** takes one back, or several if you select them, and they are not matched by themselves again.

**Bank** shows the lines of a bank account that need you, each with a suggestion. The counts above the table show how many have a clear match, several candidates or nothing. Press one to see only those. A framed note such as **8 days earlier** marks an entry that is not close to the bank’s date. For a check without its number, compare it before you accept.

| The suggestion says | Do this |
|---|---|
| Matches a payment, bill or entry | **Accept**, if it is the one. The reason says why it waited for you. To take all clear matches at once, press **Choose the … clear matches**, then accept them. Shift and click chooses a range. |
| Matches several entries that add up | **Accept**, if the line is one deposit or payment for all of them. The row is then matched to each. |
| Several sets add up | **Choose**, then press the set that was deposited or paid together, and **Match**. |
| Several lines match as many entries of the same amount on this day | **Accept all**. Which is which does not matter to the books. |
| Looks like a transfer | **Record transfer**. It answers the lines of both accounts. |
| Bank fee, interest, or a rule | **Record** |
| Unmatched entries near this date | **Choose**, and tick the entries that this line is. Record a new one only if it is something else, or the money counts twice. |
| Several entries have this amount, or nothing found | **Choose**. The row opens in place. Pick the entry, record a new one to an account and fund, split it, or set it aside with a reason. |
| Looks like the pending line of another day | **Same line**, or open it if they are two |

Tick **Do this from now on** while you record a line to make a rule. Later lines with the same text are then recorded by themselves, unless an unmatched entry could be the same money. Lines from before automatic matching was first turned on still wait for you. Choose **Only suggest** to press **Record** yourself. **Rules** lists them, and there you can change what each one does.

**Pending** lines wait until the bank posts them. **Done** shows what each line was matched to, with **Undo**.

### 2. Reconcile against the statement

![Reconciliation: entries ticked beside the bank's statement, with the difference at zero](../images/reconciliation.png)

1. Under **Reconcile**, press **Start with a statement** and add the bank’s PDF. The closing date and balance are read from it when it holds text. Compare them, then start.
2. Entries matched in bank review are ticked already. Tick what else the statement shows.
3. When the difference is zero, press **Finish**. The entries through that date are then locked, and the reconciliation report is ready to print.

You can leave and come back. Your ticks are kept.

### 3. Look at the reports

![A balance sheet with a column for the year before](../images/report.png)

Choose a report, then the period: this year to date, last year, an earlier year, a month, a quarter or other dates. Compare with the period before, the year before or the budget, for all funds, one fund or the funds side by side. The small line **Check** at the end of a statement is zero when the books agree. Press a figure to see the entries behind it. **Print** and **PDF** give the same statement, and **CSV** its figures.

**Control accounts** shows whether the general ledger agrees with the open invoices and bills.

### 4. Close the month

Under **Close and archive**, press **Close a period**. Closing keeps the statements as they are and stops entries in those dates. Then press **Approve for owners** and **Publish to owners** to share the statements that name nobody. Owners find them under **My homes**.

If somebody later enters something in an earlier month that is still open, the period says **Out of date**. Press **Bring up to date**, then approve and publish again.

## Set up once

1. **Chart of accounts** and **Funds**: add what you use, for example an operating and a reserve fund.
2. **Bank accounts and feed**: add each bank account. Connect the read-only feed if your bank supports it. It refreshes by itself every morning. **Match clear lines automatically** is on. Turn it off to accept every line yourself.
3. **Automatic posting**: choose the accounts for invoices, payments, deposits and bills. What a fund lacks is marked. The rest can wait until you need it.
4. **Transactions → New entry**: enter verified opening balances, with the type **Opening balances**.

The fiscal year starts in January unless you change it under **Fiscal year**. Years are added by themselves.

Without a feed, use **Import lines from a file** in the row of the bank account. It reads CSV and OFX downloads, and shows what is new and what is here already before it adds anything. If the file knows check numbers or IDs that lines here lack, it offers to fill them in.

## Who can do what

| Task | Grant |
|---|---|
| Look, without posting | `accounting · view` |
| New entries | `accounting · post` |
| Bank review, reconciliation, accounts, funds, budgets and reversals | `accounting · correct` |
| Record a new entry from a bank line, make a rule automatic, or turn automatic matching on or off | `accounting · post` and `accounting · correct` |
| Print, PDF and CSV | `accounting · export` |
| Close a period | `accounting · correct` and `accounting · approve` |
| Disconnect the bank feed | `accounting · correct` and `access · manage` |

## Limits

- Accrual accounting in US dollars.
- Posted entries cannot be edited or deleted. Open the entry under **Transactions** and press **Reverse**, then post a new one.
- Reversing an entry that billing or vendor payments created is done there, so both stay in step.
- Dating a correction into a closed period means reopening it, with a reason.

More detail: [Accounting and the journal](../ACCOUNTING.md).
