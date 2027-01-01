# Shared mail

Common mailboxes such as the board's or the treasurer's, worked by several people, with a record of who does what. It uses mail accounts you already have at your provider, over IMAP and SMTP.

## Who can do what

Each grant names one mailbox.

| Grant | Lets you |
|---|---|
| `mailbox · view` | Read, search, assign, change the status, add internal notes, set follow-ups |
| `mailbox · reply` | Reply to the people in the conversation, and have conversations assigned to you |
| `mailbox · send` | Write new messages, forward, add people to a reply |
| `mailbox · manage` | Connection, sync, saved replies, the text around signatures, messages set aside, hand over assignments, and the signatures and notices of the people in this mailbox |

Linked records also need `correspondence · view`, and `correspondence · manage` to log calls and letters.

## Set up a mailbox

![Mailbox settings for a shared address that is not connected yet: the name shown to recipients, IMAP and SMTP servers, sign-in, folders, and buttons to test and save the connection](../images/mailbox-setup.png)

1. In **Offices and access**, open **Shared addresses** and create the mailbox with its address and aliases. Everybody with access to a mailbox sees all of its aliases.
2. In **Inbox**, select the mailbox and open **Mailbox settings and handoff**. Enter the servers, user name and password your mail provider gave you.
3. Press **Test connection**. When every line says OK, press **Save connection**. Mail arrives within five minutes and then every five minutes.
4. Go through [the provider checklist](../SHARED-MAIL.md#verify-against-your-provider) once.

Whoever runs the server can also [connect it from the command line](../SHARED-MAIL.md#connect-from-the-server).

## Daily work

[Working a shared inbox](shared-inbox.md) explains folders, assignment, notes, signatures and what happens when two people answer at once. In short:

1. Open **Inbox** and a folder such as *Unassigned* or *Mine*.
2. Open a conversation and take it, or assign it to somebody who may reply.
3. Write a reply and send it. It is signed with your name.
4. Use **Linked records** to connect a conversation to a property, person, vendor, invoice or other record. Log phone calls and letters on the record itself.

If delivery is uncertain, open **Review delivery** and check your mail account before doing anything. The app does not resend on its own.

## When something goes wrong

Inbox shows when each mailbox last synced.

- **Not receiving new mail** comes with the cause, such as a refused password. Correct it under **Connection** in the mailbox settings and test again.
- **Messages set aside** are ones the app could not import. Read them at your mail provider, then dismiss them with a reason or try again. Other mail keeps arriving.
- **Not delivered to** on a sent message means it came back. If the address does not work, the contact is marked too.
- **Held, mail is limited** on a message means that nobody received it, because a recipient is not allowed yet. An administrator can [release it](settings.md#held-mail).

Sync does not depend on the officer who set it up. Nothing needs to be saved again after a change of officers.

## Limits

- It reads Inbox and Sent. The only change it makes at the provider is a copy of your sent mail in Sent.
- Up to 5 new attachments, 4.5 MB together, each time you save a message. A message can carry 20 attachments and 12 MB in all, including forwarded ones.
- Messages over 16 MB show only their sender, recipients and subject.
- A linked message still needs access to its mailbox.

More detail: [Shared mail](../SHARED-MAIL.md).
