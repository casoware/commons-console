# Handover and records

Volunteers change. This is how the next one gets the work and the records.

## Change officers

![Offices and access: forms to create a position and appoint a person, above the register of officers and committee members with their term dates](../images/offices-and-access.png)

Needs `access · manage`.

1. In **Offices and access**, let the old term end or press **Revoke**.
2. **Appoint a person** to the same position. Grants belong to the position, so the successor gets them.
3. Revoke any personal grants the former officer still holds.
4. In **Inbox**, open **Mailbox settings and handoff** and transfer open conversations. Save the sync settings as the new manager.
5. Have the new officer save the settings that run under an officer's authority, such as the bank feed, mail sync and online payments.

To transfer administration, grant the successor the role **administrator** with **access · manage**. The successor then revokes yours. You cannot revoke your own.

## Bring in old records

Needs `migration · manage` and `properties · view`; applying also needs `properties · correct`, and money needs `accounting · view` and `post`.

1. Open **Migration** and stage the original CSV, XLSX or supporting file.
2. Map the columns, preview, and resolve every conflict.
3. Compare the counts and totals with your source.
4. Under **Import and archive**, choose opening balances or full history and a cutover date, review the batch and press **Apply once**.

The first applied batch fixes the date and the method. Rehearse on a throwaway installation first.

## Export records

With `custody · export` and the rights for the records themselves, open **Records custody**, choose a scope and dates, and press **Prepare package**. You get a ZIP with data, attachments and checksums. Holds and retention periods apply to saved packages.

## Check backups and jobs

With `operations · view`, **Operations** shows background jobs, integrations and who is responsible for recovery. After you test a [backup and a restore](../DEPLOYMENT.md#back-up), record the result there. These records are your own statement; the application does not make the backup.

## Limits

- [Documents](documents.md) pass to the next holder of the office that keeps them. Evidence stays with its record. Before you retire an office, have an administrator move its documents.
- An export covers the scope you chose. It is not a backup of the installation.
- Imported invoices get no automatic reminders, penalties or payments.

More detail: [Migration and records custody](../MIGRATION-PREVIEWS.md) and [account recovery](../ACCOUNT-RECOVERY.md).
