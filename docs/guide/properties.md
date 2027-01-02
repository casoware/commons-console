# Properties and people

The register of homes and of the people and organizations connected to them, with dates, so you can see who owned or lived where on any day.

## Who can do what

| Task | Grant |
|---|---|
| See the register | `properties · view`, for all properties or one |
| Add and change people and relationships | `properties · correct` |
| Add a home, or take one out of use | Superuser: `access · manage`, with `properties · view` and `correct` |
| Invite residents of a home | `properties · invite` |
| Invite several people at once | Superuser or [Administrator](offices.md#superuser-and-administrator) |
| Merge two records of one person | `properties · view`, and `properties · correct` or `access · manage` |
| Decide who gets access to a home, or revoke access | `properties · view` and `approve` |
| Decide about a change of contact details | `properties · view` and `correct`, for all properties |
| Record a sale | `properties · view`, `correct`, `transfer` and `invite`, plus `accounting · view` |

## Add records

![The property list: address, phase and lot ID, current owners and whether each home is occupied or vacant, with search and an as-of date](../images/properties.png)

1. As superuser, open **Properties**, press **New property** and enter the lot ID and street address.
2. Open **People** and press **New person or entity** for an individual, trust or company. Nobody needs a login to be on the roster.
3. Open a property and press **Record relationship or vacancy**: owner, tenant, occupant, representative or vacant, with a start date.
4. When something has ended, press **End relationship** and enter the day, today or earlier. The person’s access to the home ends, and the history stays.

The homes of an association rarely change, so only the superuser adds one or sets its status to **Inactive**. For everybody else the button is not there and the server refuses. A roster file that adds homes needs the superuser too.

A lease with a last day still to come has an **expected end**. Enter it as the end date when you record the relationship, or press **Expected end** later. It ends nothing. When the day passes, the property and the overview say so, and the people who manage properties are reminded until somebody ends the relationship or sets a new day.

A builder or relocation company can own a home for a single day. Enter the same date as the start and the end. The home lists it as **Held for one day**, in its place between the owners before and after. It gives no access, bill or vote. Only an owner can be recorded this way.

**As of** shows the register on another date. **Ownership history** on a property lists the former owners with their dates.

Homes are named and sorted by street address everywhere. Search ignores case, punctuation and extra spaces and knows the usual abbreviations, so "12 alder ln" finds 12 Alder Lane. Only the offices that manage properties see the lot ID, and their lists add it where two homes have the same address. Everybody else sees such homes numbered. To change one, open the property and press **Correct lot ID**. It needs a reason, which the audit trail keeps. Everything recorded for the home stays with it.

**Ownership and public records** on a property shows its deeds and parcel once you [import them](ownership.md).

With `accounting · view`, a property also shows **Balance and payments**: what the home owes and how that went, its open invoices with their late charges, its payments and credits, and the statements it was sent. Record a payment, put an invoice on hold or remove a late charge there.

## Current and former people

**People** lists everybody who owns, lives in or represents a home today. Under **Show**, choose:

| Show | Lists |
|---|---|
| **Current** | People with a relationship to an active home today. The number in the menu counts the same people |
| **Former** | People whose last relationship has ended, with the home and the years |
| **Everyone** | Both, and records without any home, marked **No home recorded** |

A former person is a historical record. The application does not invite them, write to them or put them on a delivery list, and it refuses if somebody tries. What they owned, signed and paid stays on the record. With **As of** you see who was current on another date. That changes only the list.

If a former person still has an account, **Accounts** lists it under [**No current home**](settings.md#accounts). Nothing closes it by itself.

## Merge two records of one person

An owner entered twice, or a resident who is also an owner under another spelling, has two records. Merge them:

1. Open the record that should stay, press **Merge with another record** under **Entered twice?** and choose the other one. After you answered [that two names are one person](ownership.md#one-person-several-spellings), the home offers the merge too.
2. Read what moves: relationships to homes, contact details, the account, invoices, payments, ledger lines, documents, matters, votes and mail. Where both records have a detail, the one that stays keeps its own.
3. Say how you know that they are one person and press **Merge the two records**.

If either of them asked for no email from the association, the merged record keeps that. The balance of every home stays the same. Posted entries keep their amounts, dates and accounts, and only name the remaining record. Documents that were sent keep the name they were sent with.

A merge is refused when both records have an account, or when both voted in the same vote. The screen gives the reason and says what to do first.

**Undo this merge** brings both records back as they were. It works until something new is recorded for the person, such as a payment.

## Delivery and access

On a property, under **Current delivery and access**, set the **Billing contact** (primary or extra) and invite residents. **Properties → Delivery** in the menu lists homes without a primary recipient or an approved login. If a person has no mailing address, paper mail goes to their home and is marked **Home address**. An owner recorded as absentee needs a mailing address of their own. **Delivery issues** on a person records bounced email and returned mail.

## Invite people

An invitation goes to the address on file. It names the home by its street address and says that the person will be asked how they want to hear from the association. What they chose about email does not hold an invitation back, because it is about their account.

For one home, open the property and press **Invite resident** under **Current delivery and access**.

To invite many, a superuser or Administrator opens **Accounts → Invite people**:

![Invite people: current people with their address and home, three of them chosen, and the button Invite 3 people](../images/invite-people.png)

1. The list starts with those who **Can be invited**: current people with an address and no account. Choose **Cannot be invited** to see the others with the reason, such as no address on file.
2. Tick people, or tick the first, hold Shift and tick the last.
3. Press **Invite**. The next screen says how many invitations go out and, while [mail is limited](settings.md#mail-while-you-prepare), how many will be held. Set the day they expire and send them.

Each person gets one message for all of their homes. Two people who share an address cannot be invited here, because either of them could open the account of the other. Invite them at their home, where the screen asks you to confirm the address.

## Email or post

Everybody makes one choice: all communication from the association by email, or none of it. They are asked when they first sign in, and can change it in their account under **Notices**.

| The person | Official notices | News | Invoices | Messages about the account |
|---|---|---|---|---|
| Chose email | Email | Email | Email | Email |
| Chose no email | Post | Not sent | Post | Email |
| Was not asked yet | Post | Not sent | Post | Email |

If an earlier version recorded only a part of it, such as notices by email but no news, that stays as it was until the person answers.

- The page of a person shows the choice. Press **Record communication choice** only for something they told you in writing. The history keeps every answer with its date and who recorded it.
- If the email address is removed, the yes ends with it and the person is asked about the new one. A no stays.
- The table shows how an official notice and news usually go out. Whoever releases an announcement [picks the channels](meetings-voting.md#send-a-notice) and can send news by post too, or a notice only by email. Nobody gets email without having chosen it.
- The text they read is under **Settings → Correspondence**.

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

## Record a closing

When a title company, a seller or a buyer tells you about a sale, press **Record a closing** on **Properties**, on the page of the home or on the calendar. Enter the home, the expected date and who told you. Nobody gets a message.

![The page of a home with an expected closing: the date, who reported it, the buyers, a note, the linked matter and conversation and who entered it, with buttons to open the request, change the date, record that it closed, call it off or edit the details](../images/home-closing.png)

- The closing shows on the page of the home, on the calendar and among the submissions under **Forms**, where you [verify it, bill the fee and release the statement](../CLOSINGS.md).
- When the buyers are known or the contact changes, press **Edit the details**. Nobody gets a message.
- If the date moves or the sale falls through, use **Change the date** or **Call it off** and give the reason.
- After the date, your overview asks **Did it close?** Answer **Closed on**, **Not yet** or **Fell through**.
- A recorded closing leaves the owners as they are. When the deed is in, record the sale.

The buttons show if your office may assign requests, verify closings and view properties.

## Record a sale

Open the property and press **Ownership transfer**. Do this only after the sale is complete and you have checked the title. You choose the sellers, the buyers and the date, note what is still unsettled and confirm.

The transfer ends the sellers' access to that home, its recurring invoices and automatic payments, and invites the buyers. Other homes are not touched. It does not settle open balances; handle those in [Billing](billing.md).

## Limits

- New owners cannot retrieve financial records from before the transfer.
- A closing, a payment or a contact change never moves title by itself.

More detail: [Fees and closing statements](../CLOSINGS.md#confirm-title-independently).
