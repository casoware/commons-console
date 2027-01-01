# Ownership and public records

Who owns each home according to the public record, since when, and how that compares with your roster. You download the files from the public offices and import them. The application never fetches anything from an office by itself.

## Who can do what

| Task | Grant |
|---|---|
| See **Ownership** and download the list | `properties · view`, for all properties |
| Import files | `migration · manage`, `properties · view` and `correct` |
| Edit recorded documents, parcels and the association's own record | `properties · correct` |
| Apply roster changes | `migration · manage`, `properties · view`, `correct` and `transfer` |

Residents see nothing of this. They see the current ownership of their own home, as before.

## The files you can import

| File | Where it usually comes from | What it gives |
|---|---|---|
| Assessment roll | The assessor | Parcel number, lot on the map, owner, tax bill address, class and assessed value for each year |
| Deeds and sales | The office that records deeds, or a published list of sales | One line for each deed: dates, price, number, seller and buyer |
| Recorded documents | The office that records deeds | Declaration, bylaws, amendments, maps, easements, liens and releases |
| State filings | The state office that registers companies | Filing dates, types and the address for legal papers |

Save each one as CSV or XLSX.

## Import a file

1. Open **Migration**, add the file and choose its type under **From a public office**.
2. Check the columns. If next year's file will look the same, press **Save this mapping for the next file** and give it a name.
3. For deeds and sales, say whether the file is an index of deeds or a list of sales. An index decides the recording date and the names. A list of sales decides the closing date and the price.
4. Press **Rehearse batch** and read every row. Nothing is saved yet.
5. Decide the rows that match no home: choose the home, mark association land, or leave the row out with a reason. Under **Change** you can also correct what a deed did, or say that it is the same transfer as another one.
6. Enter the number of rows and apply.

The parcel number finds the home first, then the address, then the lot. Import the assessment roll first, because it ties the parcel numbers to your addresses.

Import the same kind of file again next year. Only what is new is added, and the rehearsal says what changed. If two offices list the same sale, it stays one transfer and keeps both files as its sources.

## Read the list of homes

**Ownership** shows each home with its owners of record, since when they own it, since when the household is there, and the last transfer. A deed into a trust or between relatives changes the owner but not the household.

| Mark | Meaning |
|---|---|
| Recorded transfer not applied | A deed names other owners than the roster |
| Roster differs | The assessment roll names other owners than the roster, and no deed is on file |
| Kept as it is | Somebody compared them and kept the roster, with a reason |
| Roster is newer | Every owner on the roster came after the newest deed on file |
| Check spelling | A name is written differently on the roster and the deed |

Filters show homes that changed this year, belong to a trust or company, get their mail elsewhere, or have nobody with an email address or phone number. **Transfers by year** counts the deeds by kind.

On a home in **Properties**, **Ownership and public records** shows every transfer on file. Each date and price names the file it came from. The parcel, its assessed values, its recorded documents and its [matters](matters.md) are there too.

![Ownership: a table of homes with the owners of record, since when they and their household are there, the last transfer and the owners on the roster. Three homes are marked because a recorded transfer is not applied](../images/ownership.png)

## Type in one deed

If you have the paper but no file, open the home in **Properties** and press **Type in a transfer** under **Ownership and public records**. Enter what the deed or the closing statement says, rehearse and apply. It is checked, kept and undone like an imported one, so a file that lists the same deed later does not repeat it. It needs the same grants as an import.

## Apply a change to the roster

**An imported deed changes nothing by itself.** Access, bills and votes stay as they are until somebody applies the change.

1. Open **Ownership → Roster changes**. Each home shows who would stop and who would start as owner, and when.
2. Correct the dates and names. Choose whether the former owner leaves, stays as a resident, or represents the new owner, which is common with a trust. If a name is already on the roster, say whether it is the same person.
3. If the roster is right, select **Keep the roster as it is** and give a reason.
4. Press **Include this home**, then **Rehearse the changes**. Read the points to check: accounts that lose access, and billing contacts that end.
5. Enter the number of homes and apply.

The new owner has no login and no billing contact yet. Add both on the home.

### Former owners and first days

Older deeds often know more than the roster. Homes with the right owner are listed below the others when a deed names somebody who owned the home before, or another first day for the present owner.

- **Add … as a former owner** puts the person on the roster with both dates. They get no access, bill or vote for it.
- **Correct the first day of …** replaces the date on the roster. The day of the deed is filled in. A first day up to 120 days before a recording counts as the closing and is not listed.

Clear the checkbox of anything that is wrong. To stop a home from being listed, select **Keep the roster as it is** and give a reason. It comes back when a later file adds to its deeds. Each change keeps the deed behind it and can be undone with its batch.

## When a home sells

1. Before the closing, answer the request for a [closing statement](../CLOSINGS.md).
2. After the closing, get proof: the deed, its number, or the line in the next file from the recording office.
3. If you do not wait for the file, use **Ownership transfer** on the home. It also invites the buyers. Otherwise import the file and apply the change under **Roster changes**.
4. Settle what the former owner still owes in [Billing](billing.md).
5. Set the billing contact, and ask the new owner for an email address, a phone number and a mailing address.
6. Invite the new owner and send the governing documents.
7. If the home is rented, record the tenant.
8. Check the owner on the next assessment roll.

## Recorded documents and the association's own record

**Recorded documents** lists what is on file at the recording office. Link each one to its copy in [Documents](documents.md), and to a home, to association land, or to the earlier document it changes or releases. The copy still opens only for its own readers.

**Association land** shows the parcels the association owns, with the assessed value of each year.

**Association record** holds the legal name, filing number and address for legal papers. Court papers go to that address, often years after the officer who gave it has left. Press **The address is still right** after you checked it with the state. After 12 months the page asks again. The annual checklist has an item for it too.

## Limits

- Only the latest batch can be undone, and only while nothing depends on it. Undo brings the former owners back, but not their sign-in access or automatic payments. Invite them again.
- The seller on the oldest deed is not suggested as a former owner, because no deed on file says when they came. If somebody else sells later than the deeds on file explain, a deed is missing and nobody is suggested for that gap.
- Correcting a first day leaves past bills and votes as they are. The rehearsal counts the invoices it touches.
- Public records can be wrong or late. The application does not judge title.

More detail: [Migration and records custody](../MIGRATION-PREVIEWS.md#public-records).
