# Properties and people

The register of homes and of the people and organizations connected to them, with dates, so you can see who owned or lived where on any day.

## Who can do what

| Task | Grant |
|---|---|
| See the register | `properties · view`, for all properties or one |
| Add and change records | `properties · correct` |
| Invite residents | `properties · invite` |
| Merge two records of one person | `properties · view`, and `properties · correct` or `access · manage` |
| Decide who gets access to a home, or revoke access | `properties · view` and `approve` |
| Decide about a change of contact details | `properties · view` and `correct`, for all properties |
| Record a sale | `properties · view`, `correct`, `transfer` and `invite`, plus `accounting · view` |

## Add records

![The property list: address, phase and lot ID, current owners and whether each home is occupied or vacant, with search and an as-of date](../images/properties.png)

1. Open **Properties**. Press **New property** and enter the lot ID and street address.
2. Press **New person or entity** for an individual, trust or company. Nobody needs a login to be on the roster.
3. Open a property and press **Record relationship or vacancy**: owner, tenant, occupant, representative or vacant, with a start date.
4. When something has ended, press **End relationship** and enter the day, today or earlier. The person’s access to the home ends, and the history stays.

A lease with a last day still to come has an **expected end**. Enter it as the end date when you record the relationship, or press **Expected end** later. It ends nothing. When the day passes, the property and the overview say so, and the people who manage properties are reminded until somebody ends the relationship or sets a new day.

A builder or relocation company can own a home for a single day. Enter the same date as the start and the end. The home lists it as **Held for one day**, in its place between the owners before and after. It gives no access, bill or vote. Only an owner can be recorded this way.

**As of** shows the register on another date. **Ownership history** on a property lists the former owners with their dates.

Homes are named and sorted by street address everywhere. Search ignores case, punctuation and extra spaces and knows the usual abbreviations, so "12 alder ln" finds 12 Alder Lane. Only the offices that manage properties see the lot ID, and their lists add it where two homes have the same address. Everybody else sees such homes numbered. To change one, open the property and press **Correct lot ID**. It needs a reason, which the audit trail keeps. Everything recorded for the home stays with it.

**Ownership and public records** on a property shows its deeds and parcel once you [import them](ownership.md).

With `accounting · view`, a property also shows **Balance and payments**: what the home owes, its invoices and its payments.

## Merge two records of one person

An owner entered twice, or a resident who is also an owner under another spelling, has two records. Merge them:

1. Open the record that should stay and choose the other one under **Entered twice?**. After you answered [that two names are one person](ownership.md#one-person-several-spellings), the home offers the merge too.
2. Read what moves: relationships to homes, contact details, the account, invoices, payments, ledger lines, documents, matters, votes and mail. Where both records have a detail, the one that stays keeps its own.
3. Say how you know that they are one person and press **Merge the two records**.

The balance of every home stays the same. Posted entries keep their amounts, dates and accounts, and only name the remaining record. Documents that were sent keep the name they were sent with.

A merge is refused when both records have an account, or when both voted in the same vote. The screen gives the reason and says what to do first.

**Undo this merge** brings both records back as they were. It works until something new is recorded for the person, such as a payment.

## Delivery and access

On a property, under **Current delivery and access**, set the **Billing contact** (primary or extra) and invite residents. **Properties → Delivery** in the menu lists homes without a primary recipient or an approved login. If a person has no mailing address, paper mail goes to their home and is marked **Home address**. An owner recorded as absentee needs a mailing address of their own. **Delivery issues** on a person records bounced email and returned mail.

## Approve requests

A person who claims an invitation waits for the board. So does a resident who asks to change their contact details. **Approvals**, in the menu under **People and homes**, lists everything you may decide, with the number beside it. The **Overview** says the same as **3 requests to approve** and opens the list in place.

![Approvals: each request with who asks, the home by address, what they ask for and what the records say, with three of them chosen and Approve 3 and Refuse 3 above the list](../images/approvals.png)

1. Read **What the records say**: as what and since when the roster lists the person, the other owners of the home, who sent the invitation, and how many documents are on file as evidence. For a change of contact details it shows the old and the new value.
2. Press the name to decide one request. For several, tick them, or tick the first, hold Shift and tick the last.
3. Press **Approve**, or **Refuse** with a reason. The person reads the reason.

Each request is decided on its own. If one cannot be, the page says which and why, and the others are done. Every decision is in the audit trail with who made it.

- Nobody decides their own request. It is listed under **Your own**, and another board member decides it. If nobody else may, ask the superuser to [give somebody the right](offices.md#let-an-office-approve-requests).
- Approving gives [what a resident of that kind may see](residents.md), for that home only. Refusing gives nothing. To let the person ask again, send a new invitation.
- A claim ends with its invitation. The day is shown when you open the request.
- The person is told in the application, and by email unless they turned that off.

**Who is told about a new request.** Everybody who may decide it gets a notice, in the application and by email, at most one per hour with all new requests in it. It names the home and whether the person is an owner or a tenant, never the person or their contact details. Each person can turn it off under **Account security**, and an Administrator can for several people at once under **Accounts**. It is called **Request about a home or its people to approve**.

If you do not find **Approvals** in the menu, your office lacks the right. See [Let an office approve requests](offices.md#let-an-office-approve-requests).

## Record a sale

Open the property and press **Ownership transfer**. Do this only after the sale is complete and you have checked the title. You choose the sellers, the buyers and the date, note what is still unsettled and confirm.

The transfer ends the sellers' access to that home, its recurring invoices and automatic payments, and invites the buyers. Other homes are not touched. It does not settle open balances; handle those in [Billing](billing.md).

## Limits

- New owners cannot retrieve financial records from before the transfer.
- A closing request, a payment or a contact change never moves title by itself.

More detail: [Fees and closing statements](../CLOSINGS.md#confirm-title-independently).
