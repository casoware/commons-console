# Casoware Commons Console

Run one homeowners association's records, money and resident portal on your own server.

!!! warning "In development"

    No version has been released.

One installation holds one association. It serves three kinds of people:

| Who | What they get |
|---|---|
| Residents and owners | **My homes**: balances, invoices, receipts, contact preferences, notices and requests |
| Volunteer officers | Their own sign-in, and an office view with only the actions granted to that office |
| Public visitors | The website pages, forms, meetings and documents that somebody released to the public |

![Treasurer review for a sample association: assets, liabilities, income and expenses above a list of exceptions such as new bank withdrawals, missing receipts and overdue balances](images/treasurer-review.png)

## What it covers

| Area | What you do there |
|---|---|
| [Properties and people](guide/properties.md) | Register homes, owners and residents with dates, invite people, record a sale |
| [Billing](guide/billing.md) | Issue assessments and invoices, record payments and deposits, follow up on overdue balances |
| [Accounting](guide/accounting.md) | Post by fund, budget, reconcile bank statements, close a period |
| [Vendors](guide/vendors.md) | Compare bids, track service and renewals, approve bills, record payments |
| [Documents](guide/documents.md) | Folders that show who can open each file |
| [Shared mail](guide/mail.md) | Work a common mailbox, assign conversations, record calls and letters |
| [Website and forms](guide/website-forms.md) | Publish pages, collect requests, review them and follow up |
| [Meetings and voting](guide/meetings-voting.md) | Agendas, minutes, notices and votes |
| [Handover and records](guide/handover.md) | Change officers, bring in old records, export them, check backups |

## Point somebody to a record

Every record has a reference, such as `MAT-K7Q42` for a matter or `BILL-T4XRB` for a bill. It stands beside the open record, with a button to copy it and one to copy a link. The link opens the record for everybody who may see it. To others it says the same as a link to nothing. A reference stays the same when the record gets a new name, and no other record gets it later.

## Before you decide

- Ballots cast here can be traced to the home in the database. A secret vote is cast and counted outside, and you enter the signed result.
- Nothing is charged by default. Charges, penalties and automatic payments stay off until you set them up.
- The bank feed and online payments are optional. Manual entry, statement imports and paper receipts work without them.
- The ledger uses US dollars and accrual accounting. The interface is in English.

The full list is in [Limits](limits.md).

## Where to start

1. [Install and update](install.md)
2. [First setup](first-setup.md)
3. [Limits](limits.md)

For developers: [architecture](ARCHITECTURE.md) and [reusable capabilities](CAPABILITIES.md).
