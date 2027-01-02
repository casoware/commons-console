# Handover and records

Volunteers change. This is how the next one gets the work and the records.

## Change officers

![Offices and access: the Treasurer’s term with the 22 rights the office holds, grouped by area](../images/offices-and-access.png)

Needs `access · manage`.

1. In **[Offices and access](offices.md)**, **Appoint a person** to the same position and tick **End the term of …**. The former officer keeps access until the new term starts and loses it then. Grants belong to the position, so the successor gets them.
2. If nobody follows yet, decide whether the former officer stays for now or press **End term**. A term does not run out by itself. [Decisions due](offices.md#decisions-due) lists the ones past their expected end.
3. Revoke any personal grants the former officer still holds.
4. In **Inbox**, open **Mailbox settings** and transfer open conversations.
5. Have the new officer save the settings that run under an officer's authority, such as the bank feed and online payments. Mail sync continues by itself.

To hand over the superuser account, grant the successor the role **A person, by name** with **access · manage**. The successor signs in with an authenticator and then revokes yours. You cannot revoke your own, and the last superuser always stays. To let somebody only help with accounts, [make them an Administrator](offices.md#superuser-and-administrator).

## Bring in old records

Needs `migration · manage` and `properties · view`; applying also needs `properties · correct`, and money needs `accounting · view` and `post`.

You can use the exports of an earlier system as they are. You do not have to edit them first.

1. Open **Migration** and add the files. Add statements and other supporting files together with the export that names them.
2. Choose a file and say what it holds: homes and people, charges and payments, or a chart of accounts.
3. Choose the column for each field. You can combine columns, use one value for every row, and say what a word in the file means. The values appear below each field as the import will read them.
4. For homes and people, review the rows, decide each conflict and compare the counts with your source.
5. Press **Rehearse batch**. You see every record and posting the batch would add, and points to check. Nothing is saved.
6. Enter the totals of your source and press **Apply batch**.

Start with homes and people, then accounts, then open charges and balances. To bring the full history instead, import the bank ledger first, then the charges as billed, then the payments. Say that the ledger already holds the payments, so that the money is counted once.

If a charge is older than the ownership of the person it would bill, the rehearsal asks you to decide. A payment without a payer shows on its home. You can record the payer later, in **Billing** or on the property.

Files from the assessor, the recording office and the state have their own types. See [Ownership and public records](ownership.md).

You can undo the latest batch in **Import history** while nothing depends on it.

When all balances are in, open **Declare the opening complete** under **Import history** and enter each balance from your statements. They must equal the ledger. Give the date of each bank statement. An older one needs your acceptance. After that no batch can post.

**Homes with no current owner**, in the same place, lists the homes that still need one.

## Export records

With `custody · export` and the rights for the records themselves, open **Administration → Export → Prepare a package**, choose a scope and a period, and press **Prepare package**. You get a ZIP with data, attachments and checksums under **Packages**. Holds and retention periods apply to saved packages.

## Check backups and jobs

With `operations · view`, **Operations** shows background work, integrations and who is responsible for recovery. After you test a [backup and a restore](../DEPLOYMENT.md#back-up), record the result there. These records are your own statement; the application does not make the backup.

## Limits

- [Documents](documents.md) belong to the whole board, so nothing has to be handed over. Evidence stays with its record.
- An export covers the scope you chose. It is not a backup of the installation.
- Imported invoices get no automatic payments and no reminders after the due date, and no late charges unless your rule includes them. Statements and reminders before a due date include them.

More detail: [Migration and export](../MIGRATION-PREVIEWS.md) and [account recovery](../ACCOUNT-RECOVERY.md).
