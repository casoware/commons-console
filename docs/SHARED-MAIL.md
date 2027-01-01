# Shared mail

In **Offices and access**, open **Shared addresses**. Create one mailbox per audience. All aliases have the same readers and the same senders. Configure these identities with the provider first. Each primary address and alias can belong to only one mailbox.

**Retire** takes a mailbox out of use. It is refused, with the reason, while a current form or announcement, an open submission or a conversation that is not closed still uses it. A retired mailbox disappears from every choice, its connection and saved password are deleted, and its messages stay readable for those who may view it. Nobody can answer, assign, add a note or change a status there. **Restore** brings it back without the connection. A mailbox that was never used is deleted.

Grant each person or office only the actions they need. Select the same mailbox on each grant.

| Action | Scope |
| --- | --- |
| `mailbox.view` | Read and search conversations and attachments, mark read for yourself, follow, assign, change the status, add internal notes, see who else is there |
| `mailbox.reply` | With view access, reply to original participants, use saved replies and have conversations assigned to you |
| `mailbox.send` | Draft and send a new message from the mailbox or its aliases. With view access, forward a message. With reply access, add other people to a reply |
| `mailbox.manage` | Manage the connection, synchronization, saved replies, the text around signatures and messages set aside. Set the signature, and the notices of this mailbox, for anybody who may read or write here. With view access, transfer assignments |

## Connect the provider

1. In **Inbox**, select the mailbox and open **Mailbox settings and handoff**. An unconnected mailbox shows **Connect this mailbox**.
2. Enter the IMAP and SMTP servers, the user name and the password. Leave **Sending uses the same user name and password** selected unless the provider issues separate ones.
3. Check the folder names. **Sent folder** is the exact IMAP path of the provider's Sent folder, such as `Sent` or `Sent Items`.
4. Press **Test connection**. It signs in to both servers and looks for both folders. It sends no message and changes nothing at the provider.
5. Press **Save connection**. Automatic sync starts within five minutes.

The password is encrypted with the application secret. The app never returns it to the browser or writes it to a log. An empty password field keeps the saved password, but only while the server, port, security and user name stay the same. Protect the database, private files and secret backups. Enter the passwords again after rotating the application secret.

Both connections require a sign-in and a validated TLS certificate. The form offers the standard mail ports. Use the server command for any other port.

### Connect from the server

An installer can supply the same settings without the browser. Copy the mailbox ID from **Mailbox settings and handoff** or **Shared addresses**. Pass a private JSON object through standard input from a secret store or a mode-600 file outside the checkout. Never include credentials in a command argument.

- `mailboxId` is the copied ID.
- `imap` and `smtp` are objects with `host`, numeric `port`, `security` (either `tls` or `starttls`), `user` and `password`.
- `sentFolder` is the path of the Sent folder. `inboxFolder` defaults to `INBOX`. `displayName` is the name shown to recipients and is optional.

```sh
docker compose --env-file .env.local exec -T app node .output/configure-mailbox.mjs < "$MAILBOX_INPUT"
```

For a source checkout, use `bun scripts/configure-mailbox.ts` with the same input and database configuration.

## Synchronization

The app reads Inbox and Sent every five minutes, oldest messages first. A pass alternates between the folders and continues until it has caught up or has used two and a half minutes. Turn the schedule off and on in the mailbox settings. Sync belongs to the association. It continues when the person who set it up leaves office. Reading, assigning, replying and sending still depend on each person's current access.

Inbox shows the last successful sync of each mailbox. It warns, with the cause, when sync is failing, when no pass has succeeded for 15 minutes and when automatic sync is off. **Operations** shows the same state. Announcements wait in the queue while their mailbox is not syncing and continue by themselves afterwards.

A connection, sign-in or provider failure stops the pass at the current message. The next pass starts there again. A fault of one message does not stop the mailbox.

| Message | Result |
| --- | --- |
| Larger than 16 MB | Sender, recipients and subject are imported. The text says that the rest is at the provider. It cannot be forwarded |
| Headers over 128 KB, more than 100 parts, unreadable format | Set aside |
| Refused by the provider | Set aside and tried again in the next four passes. When several are refused, the pass stops and reports a provider failure |
| Control characters in a subject, name or address | Removed, and the message is imported |
| Text over 1,000,000 characters | Shortened, with the full text as an attachment |

A message set aside stays at the provider. A mailbox administrator sees its folder, date, size and the reason in **Mailbox settings and handoff**, plus sender and subject with view access. **Try again** includes it in a sync that starts now. **Dismiss** records a reason.

If the provider renumbers a folder, or the account or folder name changes, the folder is read again. Messages already stored are recognized and not repeated.

## Sent folder

After a successful delivery the app stores a copy in the provider's Sent folder. It first searches the folder for the message, so a provider that files its own copies does not end up with two. If the copy fails, later syncs try again for a week. A failed copy never changes the delivery result or sends the message again. The app makes no other change at the provider and sets no flags on existing messages.

Announcements are not copied to Sent. Their delivery list is on the announcement.

## Returned mail

A delivery report that names a message sent from the mailbox and one of its recipients is recorded on that message. For an announcement it marks that recipient's delivery as failed. When the report says that the address does not work, the matching contact gets a **Bounced email** entry, and later notices use another permitted channel until somebody resolves it. A full mailbox or a content policy does not mark the address. Delay reports appear in the conversation and are not bounces.

Invoice, form and account mail leaves through the account mail server. Returns of that mail are not matched.

## Daily work

[Working a shared inbox](guide/shared-inbox.md) is the guide for the people who answer. This section states the rules behind it.

Check sender, recipients and attachments before sending. A reply reaches the original participants. Adding anyone else, including in Bcc, also requires the right to send new mail. Other recipients do not see Bcc addresses. Everyone with view access to the mailbox does. **Forward** starts a new message with the original text and the attachments you keep. Internal notes are separate from the outgoing body and never part of it.

A conversation is open, pending or closed. A message that arrives opens it, and so does an answer that did not go out. Assignment, status and other changes are in the history of the conversation with the person and the office. A conversation can be assigned only to somebody who has view and reply access to its mailbox at that moment. When the person loses either, it is listed as unassigned.

### Signature and sender

The From name and address are always those of the mailbox. Who answered is in the signature, which the app adds when somebody presses **Send**:

1. the personal signature of that person, which only somebody with `mailbox.reply` on a mailbox in use has, or their name and the title of the office they act for
2. within the text of the mailbox, set in **Mailbox settings and handoff**. `{signature}` marks the place of the personal signature. Without it, the personal signature comes first

`{name}`, `{office}`, `{mailbox}` and `{association}` are filled in, also in saved replies. A line with nothing but an empty word, such as the office of somebody without one, is left out. The message keeps the signature as it went out. If somebody takes over a failed message, it is signed and recorded anew with their name.

Messages go out as plain text and as HTML with the formatting of the editor.

### Drafts and newer messages

A draft belongs to its author. Others see that there is one. The app remembers the newest message its author had seen. If another message arrived or went out since then, it refuses to send until the author confirms that they read it. An internal note, an assignment or a status does not count.

### Notices

New unassigned conversations go to everyone who could take them. Assignments go to the person. New messages go to those who follow the conversation: whoever has it, answered it or added a note, until they choose otherwise. Each person turns these off under **Account security**, for all mailboxes or for one. An administrator can do it for them under **Accounts**, and whoever manages the mailbox for this mailbox. Notices contain no subject, sender or text. They leave through the account mail server and obey the [mail limits](guide/settings.md#mail-while-you-prepare). Of the same kind, a person gets at most one unread notice in 15 minutes for each mailbox with new conversations, and for each conversation they follow. Mail that is older than a day when it is imported causes none.

While [mail is limited](guide/settings.md#mail-while-you-prepare), a message with any recipient who is not allowed, including in Cc or Bcc, is held for all of them. It reads **Held, mail is limited** and nobody received it. An administrator can release it in **Operations**, or in the conversation with view access of their own. The sender can return it to drafts or cancel it under **Review delivery**. Receiving and synchronizing mail works as usual.

Check **Review delivery** after an interruption. A missing acknowledgement can mean the provider already accepted the message. Inspect the provider record before confirming delivery, cancelling or returning a message to drafts. Partial delivery requires a separate message to any missing recipients. Held messages can indicate expired access, a changed conversation or missing configuration. Delivery jobs never retry an uncertain submission automatically.

Use **Follow-up due** under **More folders** to see reminders. During turnover, open **Mailbox settings and handoff** to review unresolved assignments and their next dates. Transfer them to somebody who may reply, or return them to **Unassigned**. Update office terms and revoke any separate grants in **Offices and access**. Authorize coverage explicitly during a vacancy. Automatic sync needs no action. A queued message is checked against its sender's current access when it is delivered.

## Verify against your provider

The automated tests use a simulated mail server. Run this once with each real mailbox, and again after changing providers. Use an outside account that you control. While mail is limited, allow its address in **Settings** first. Step 7 also needs the address that does not exist.

1. Press **Test connection**. All four lines must say OK. Check the message count against the provider.
2. Save, press **Sync now** and compare the latest messages in Inbox and Sent with the provider. For a large mailbox, wait until the status no longer says that older mail is being imported.
3. Send a message from the outside account. It must appear once after the next sync, and remain unread at the provider.
4. Reply from the app. Check that it arrives with the right name and address and is not filed as spam.
5. Look in the provider's Sent folder. The reply must be there exactly once. Two copies mean the provider files its own copy late or under a changed message identifier.
6. Press **Sync now** twice. The reply must appear once in the conversation.
7. Send a message to an address at your own domain that does not exist. The return must appear in the conversation and the message must say **Not delivered to**.
8. Enter a wrong password in the connection form and press **Test connection**. It must report a refused sign-in. Do not save.
9. Send a message with an attachment larger than 16 MB from the outside account, if both providers allow it. The app must show its headers and import the next message.
10. Open **Operations** and check that the mailbox is neither stale nor failed.
11. Repeat step 10 the next day, to confirm that the provider accepts a sign-in every five minutes.

## Linked records

Use **Linked records** in a thread or **Correspondence** on a property, person, vendor, payable, invoice, journal entry, submitted form, closing request, matter or approved board meeting record. A matter keeps calls and letters in its own log, so only email is linked there. Choose a category and search by label or ID. Use the source record to log telephone and postal interactions, direction, contact, date and optional document evidence.

A reader needs `correspondence.view`, access to the record and, for email, current access to the specific mailbox. Recording or withdrawing an interaction additionally requires `correspondence.manage`. Linking or withdrawing a thread requires mailbox reply permission. Withdraw with a reason to retain a history. A link never copies an attachment or gives another party document access. Mail attachments stay with their message and open only with view access to its mailbox. The evidence of a logged call or letter opens with `correspondence.view` and the right to see its record. A submission requires its current reviewer, including mailbox authorization for a shared queue. A person visible through a property grant requires a current relationship on an authorized property.

Journal entries can lead to the originating bill or invoice, subject to access. Review original email and attachments in the mailbox. The corresponding record link disappears from view when either permission ends.
