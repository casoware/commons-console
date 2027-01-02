# Ownership and public records

Who owns each home according to the public record, since when, and how that compares with your roster. You download the files from the public offices and import them. The application never fetches anything from an office by itself.

## Who can do what

| Task | Grant |
|---|---|
| See **Ownership** and download the list | `properties · view`, for all properties |
| Import files | `migration · manage`, `properties · view` and `correct` |
| Set the order of deeds, answer name questions, edit recorded documents, parcels and the association's own record | `properties · correct` |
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
3. For deeds and sales, say whether the file is an index of deeds or a list of sales. An index decides the recording date and the names. A list of sales decides the closing date, the date on the deed and the price.
4. Press **Rehearse batch** and read every row. Nothing is saved yet.
5. Decide the rows that match no home: choose the home, mark association land, or leave the row out with a reason. Under **Change** you can also correct what a deed did, or say that it is the same transfer as another one. If other rows are about the same parcel or document, **Apply to** repeats the choice for all of them.
6. Enter the number of rows and apply.

The parcel number finds the home first, then the address, then the lot. Import the assessment roll first, because it ties the parcel numbers to your addresses.

Columns you choose no field for are ignored. An address whose street ending is missing or different, such as Lane for Court, still matches if only one home fits. The row says so, and you check it.

A mortgage is no transfer. If the file says what a document is, mortgages are left out. If it does not and the buyer looks like a bank, the row asks.

Import the same kind of file again next year. Only what is new is added, and the rehearsal says what changed. If two offices list the same sale, it stays one transfer and keeps both files as its sources. What a file states is never replaced by a blank or a guess from a later one.

If you applied a deeds or sales file with a column in the wrong field, choose the file again, correct the columns and apply it once more. The new reading takes the place of the old one.

## Read the list of homes

**Ownership** shows each home with its owners of record, since when they own it, since when the household is there, and the last transfer. A deed into a trust or between relatives changes the owner but not the household.

| Mark | Meaning |
|---|---|
| Recorded transfer not applied | A deed names other owners than the roster |
| Roster differs | The assessment roll names other owners than the roster, and no deed is on file |
| Kept as it is | Somebody compared them and kept the roster, with a reason |
| Roster is newer | Every owner on the roster came after the newest deed on file |
| Order of deeds unclear | Two deeds of one day could be read in either order |
| Check names | Two names on the deeds or the roster may be one person |

Filters show homes that changed this year, belong to a trust or company, get their mail elsewhere, or have nobody with an email address or phone number. **Transfers by year** counts the deeds by kind.

On a home in **Properties**, **Ownership and public records** shows every transfer on file. **Sources** names the file each date, price, name and kind came from, and says if the kind was only suggested. The parcel, its assessed values, its recorded documents and its [matters](matters.md) are there too.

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

A deed into a trust or between relatives often leaves an owner with a part of the home. The same is true for an owner who did not sign. Nothing is filled in for them: choose what happens.

If one deed covers two homes of two neighbors, each owner is suggested only for their own home.

### Two deeds of one day

A builder can buy and sell a home on the same day. The deeds are put in order by who sold to whom, then by their numbers, then by the closing dates. If all of that says nothing, the home is listed under **Order of deeds and names**, and no change of owners is suggested. Put the earliest deed first with **Earlier** and **Later** and press **Save this order**. You can change the order later on the home. The buyer in between is offered as a former owner for that one day. A new deed of the same day asks again.

### One person, several spellings

Capitals, punctuation, the order of the name, a missing middle initial, and two names joined with "and" make no difference. A short first name, an initial, or one different letter does: the home asks whether the two names are the same person. They count as one until you answer, and no former owner or first day is suggested. The answer holds for this home and for later files. The home lists its answers, and you can remove one there. If the two names are also two records on the roster, **Merge the two records** [makes them one](properties.md#merge-two-records-of-one-person).

### Former owners and first days

Older deeds often know more than the roster. Homes with the right owner are listed below the others when a deed names somebody who owned the home before, or another first day for the present owner.

**Include … homes as suggested** takes these homes together and says how many it leaves. It never ends or adds a present owner. Those homes need a decision each.

- **Add … as a former owner** puts the person on the roster with both dates. They get no access, bill or vote for it.
- **Correct the first day of …** replaces the date on the roster. The day of the deed is filled in. A first day up to 120 days before a recording counts as the closing and is not listed.

Clear the checkbox of anything that is wrong. To stop a home from being listed, select **Keep the roster as it is** and give a reason. It comes back when a later file adds to its deeds. Each change keeps the deed behind it and can be undone with its batch.

## When a home sells

1. Before the closing, answer the request for a [closing statement](../CLOSINGS.md). If somebody called or wrote instead, [record the closing](properties.md#record-a-closing) yourself.
2. After the closing, get proof: the deed, its number, or the line in the next file from the recording office.
3. If you do not wait for the file, use **Ownership transfer** on the home. It also invites the buyers. Otherwise import the file and apply the change under **Roster changes**.
4. Settle what the former owner still owes in [Billing](billing.md).
5. Set the billing contact, and ask the new owner for an email address, a phone number and a mailing address.
6. Invite the new owner and send the governing documents.
7. If the home is rented, record the tenant.
8. Check the owner on the next assessment roll.

## Recorded documents and the association's own record

**Recorded documents** lists what is on file at the recording office. Link each one to its copy in [Documents](documents.md), and to a home, to association land, or to the earlier documents it changes or releases. One document can refer to several. Both sides show the link. The copy still opens only for its own readers.

**Association land** shows the parcels the association owns, with the assessed value of each year.

**Other names of organizations**, on the association record, lists short names and trade names, such as the association's own name on an assessment roll. Add one here, or select the checkbox when you mark a row as association land.

**Association record** holds the legal name, filing number and address for legal papers. Court papers go to that address, often years after the officer who gave it has left. Press **The address is still right** after you checked it with the state. After 12 months the page asks again. The annual checklist has an item for it too.

## After an update from an earlier version

Suggestions are worked out again each time you open the page, so nothing has to be imported again for most homes. Look through **Roster changes** once:

1. Set the order of deeds and answer the name questions at the top.
2. Mark a mortgage that was imported as a sale as **Not a transfer**, under **Sources** on the home.
3. If a list of sales was applied with the date of the deed as its recording date, read it again with **Deed date**.
4. A roster change that was already applied stays. Undo its batch under **Migration**, or correct the home.

## Limits

- Only the latest batch can be undone, and only while nothing depends on it. Undo brings the former owners back, but not their sign-in access or automatic payments. Invite them again.
- The seller on the oldest deed is not suggested as a former owner, because no deed on file says when they came. If somebody else sells later than the deeds on file explain, a deed is missing and nobody is suggested for that gap.
- Correcting a first day leaves past bills and votes as they are. The rehearsal counts the invoices it touches.
- Public records can be wrong or late. The application does not judge title.

More detail: [Migration and export](../MIGRATION-PREVIEWS.md#public-records).
