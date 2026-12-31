# Limits

What Commons Console does not do, and the sizes it accepts.

## Scope

- One installation holds one association. There is no multi-tenancy.
- Money is US dollars, kept in whole cents. The ledger is accrual only and presents no cash-basis income statement.
- The interface is in English.
- It does not decide what your documents, rules or law require. It supplies no notice deadlines and does not check that a referenced rule is valid.

## Accounts

- A document can be revised and published only by the account that uploaded it.
- There is no public sign-up. Accounts come from a command on the server or from a resident invitation.
- Every sign-in needs a second factor. There is no "trust this device".
- Google and Facebook sign-in are optional, have to be linked first and still need the second factor.
- Grants for owners and residents are entered per property by the property's internal ID, which the property screens do not show.

## Money

- No charge, penalty or automatic payment starts without explicit setup.
- Online payments need your own Stripe account. Manual entry and paper receipts work without it.
- The bank feed uses SimpleFIN and is read-only. Importing statements works without it.
- It does not send money to vendors. You pay by check or through your bank, then record the payment.
- Recording a refund does not move money at a bank.

## Voting

- Recorded votes only. Ballots can be traced to the voter in the database. There are no secret ballots.
- Advisory surveys are identified form submissions, not elections.

## Messages

- No SMS.
- No postal mailing service. You print the packs, mail them yourself and record the date.
- Official email needs the contact's consent.
- The app never retries a delivery whose outcome is uncertain. Check the mail account first.

## Sizes

| What | Limit |
|---|---|
| Document | 16 MiB per file |
| Upload in a public or resident form | 8 MiB per file, 16 MiB per submission |
| Outgoing attachments in shared mail | 5 files, 4.5 MB together |
| Incoming message | 16 MiB |
| Evidence file on a vendor bill | 4.5 MB |
| Bank statement | 2 MB and 2,000 transactions, UTF-8 CSV or single-account USD OFX |
| Association logo | PNG, 256 KB, 2,048 pixels per side |
| Migration table | 5,000 rows and 64 columns per sheet, 4 MiB |

A record export has its own limits, listed under [records custody](MIGRATION-PREVIEWS.md#records-custody).
