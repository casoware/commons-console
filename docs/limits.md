# Limits

What Commons Console does not do, and the sizes it accepts.

## Scope

- One installation holds one association. There is no multi-tenancy.
- Money is US dollars, kept in whole cents. The ledger is accrual only and presents no cash-basis income statement.
- The interface is in English.
- It does not decide what your documents, rules or law require. It supplies no notice deadlines and does not check that a referenced rule is valid.

## Accounts

- The board opens every library document. A document is for the board, for all members or public, and can be shared with single homes. There is no audience for one committee or one officer.
- There is no public sign-up. Accounts come from a command on the server or from an invitation.
- Everybody with an office or a right beyond their own home needs a second factor at every sign-in: an authenticator app or a recovery code. There is no "trust this device".
- Google and Facebook sign-in are optional and have to be linked first.
- Passkeys are not supported.

## Money

- No charge or automatic payment starts without explicit setup. Once a late charge rule is set, charges follow it without further approval.
- An online payment covers what one home owes in one fund. Two funds take two payments. Unapplied credit is not taken off the amount: an officer applies it first.
- Online payments need your own Stripe account. Manual entry and paper receipts work without it.
- The bank feed uses SimpleFIN and is read-only. Importing statements works without it.
- It does not send money to vendors. You pay by check or through your bank, then record the payment.
- Recording a refund does not move money at a bank.

## Voting

- Ballots cast in the application are recorded and can be traced to the home in the database.
- It does not cast secret ballots. Tellers count those outside, and you enter their signed certificate. The [pilot with a separate election server](guide/secret-ballot-pilot.md) has not been independently reviewed and is for invented elections only.
- It does not know your voting rules. Votes per home, quorum, proxies, deadlines, cumulative voting and the effect of a past-due balance are settings you supply.
- Advisory surveys are identified form submissions, not elections.

## Messages

- No SMS.
- No postal mailing service. You print the packs, mail them yourself and record the date.
- Communication from the association is all by email or not at all. A person cannot choose by topic.
- Email from the association needs the person's consent. Messages about the account do not.
- The app never retries a delivery whose outcome is uncertain. Check the mail account first.

## Sizes

| What | Limit |
|---|---|
| Document | 16 MiB per file |
| Requests | [Request limits](guide/settings.md#request-limits), which a superuser can change |
| Upload in a public or resident form | 8 MiB per file, 16 MiB per submission |
| Outgoing attachments in shared mail | 5 new files, 4.5 MB together, per save. 20 files, 12 MB per message |
| Incoming message | 16 MiB. Only the headers of a larger one are imported |
| Evidence file on a vendor bill | 4.5 MB |
| Bank statement | 2 MB and 2,000 transactions, UTF-8 CSV or single-account USD OFX |
| Association logo | PNG, 256 KB, 2,048 pixels per side |
| Migration table | 5,000 rows and 64 columns per sheet, 4 MiB |

A record export has its own limits, listed under [export](MIGRATION-PREVIEWS.md#export).
