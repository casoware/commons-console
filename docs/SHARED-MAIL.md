# Shared mail

In **Offices and access**, open **Shared addresses**. Create one mailbox per audience. All aliases have the same readers and the same senders. Configure these identities with the provider first. Each primary address and alias can belong to only one mailbox.

Grant each person or dated office only the actions they need. Select the same mailbox on each grant.

| Action | Scope |
| --- | --- |
| `mailbox.view` | Read the queue and attachments, mark read for yourself, assign, add private notes and follow up |
| `mailbox.reply` | With view access, reply to original participants |
| `mailbox.send` | Draft and send a new message from the mailbox or its aliases |
| `mailbox.manage` | Manage synchronization, templates and signature. With view access, transfer assignments |

## Connect the provider

Copy the mailbox ID from **Shared addresses** or **Inbox**. Have the installer supply a private JSON object through standard input. Use a secret store or a mode-600 file outside the checkout. Never include credentials in a command argument.

- Use `mailboxId` for the copied ID and `sentFolder` for the exact IMAP path of the provider's Sent folder.
- Set `imap` and `smtp` independently. Each is an object with `host`, numeric `port`, `security` (either `tls` or `starttls`), `user` and `password`. Both require an authenticated connection and validated TLS.

```sh
docker compose --env-file .env.local exec -T app node .output/configure-mailbox.mjs < "$MAILBOX_INPUT"
```

For a source checkout, use `bun scripts/configure-mailbox.ts` with the same input and database configuration. The installer encrypts the transport information with the application secret. Protect the database, private files and secret backups. Reapply the credentials after rotating the application secret.

Select the mailbox in **Inbox** and run **Sync now**. Automatic sync is off after configuration. Save mailbox settings to enable a five-minute schedule under your current authority. Backfill reads up to 25 messages in each folder per pass. Messages larger than 16 MiB or an unreadable folder stop that pass and show a sync failure. Resolve the provider issue before resuming. The app reads Inbox and Sent without changing provider flags. It keeps an independent shared Sent history for outbound mail.

## Daily work

Select a mailbox to compose. Check the saved preview, sender, recipients and attachments before sending. Replies may include original participants only. Save an edited draft again after the conversation changes. Private notes are separate from the outgoing body.

Check **Review delivery** after an interruption. A missing acknowledgement can mean the provider already accepted the message. Inspect the provider record before confirming delivery, cancelling or returning a message to drafts. Partial delivery requires a separate message to any missing recipients. Held messages can indicate expired access, a changed conversation or missing configuration. Delivery jobs never retry an uncertain submission automatically.

Use **Follow-up due** to see reminders. During turnover, open **Mailbox settings and handoff** to review unresolved assignments and their next dates. Transfer them to a current reader or return them to the unassigned queue. Update office terms and revoke any separate grants in **Offices and access**. Authorize coverage explicitly during a vacancy. Have the new manager save automatic sync settings under their own authority. Delivery and sync jobs recheck authority when they run.

## Linked records

Use **Linked records** in a thread or **Correspondence** on a property, person, vendor, payable, invoice, journal entry, submitted form, closing request or approved board meeting record. Choose a category and search by label or ID. Use the source record to log telephone and postal interactions, direction, contact, date and optional document evidence.

A reader needs `correspondence.view`, access to the record and, for email, current access to the specific mailbox. Recording or withdrawing an interaction additionally requires `correspondence.manage`. Linking or withdrawing a thread requires mailbox reply permission. Withdraw with a reason to retain a history. A link never copies an attachment or gives another party document access. A submission requires its current reviewer, including mailbox authorization for a shared queue. A person visible through a property grant requires a current relationship on an authorized property.

Journal entries can lead to the originating bill or invoice, subject to access. Review original email and attachments in the mailbox. The corresponding record link disappears from view when either permission ends.
