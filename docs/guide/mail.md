# Shared mail

Common mailboxes such as the board's or the treasurer's, worked by several people, with a record of who does what. It uses mail accounts you already have at your provider, over IMAP and SMTP.

## Who can do what

Each grant names one mailbox.

| Grant | Lets you |
|---|---|
| `mailbox · view` | Read, assign, add private notes, set follow-ups |
| `mailbox · reply` | Reply to the people in the conversation |
| `mailbox · send` | Write new messages |
| `mailbox · manage` | Sync, templates, signature, hand over assignments |

Linked records also need `correspondence · view`, and `correspondence · manage` to log calls and letters.

## Set up a mailbox

1. In **Offices and access**, open **Shared addresses** and create the mailbox with its address and aliases. Everybody with access to a mailbox sees all of its aliases.
2. Give the mailbox ID to whoever runs the server. They [connect it from the command line](../SHARED-MAIL.md#connect-the-provider), so passwords never pass through the browser.
3. In **Inbox**, open **Mailbox settings and handoff**, press **Sync now**, then save the settings to sync every five minutes.

## Daily work

![The shared inbox: a queue of open conversations beside one resident message about a street light, with status, linked records and reply actions](../images/shared-inbox.png)

1. Open **Inbox**, pick a mailbox and a queue such as *Assigned to me* or *Follow-up due*.
2. Open a conversation, set its status, assignee, tags and follow-up date.
3. Write a reply, check the saved preview, then send.
4. Use **Linked records** to connect a conversation to a property, person, vendor, invoice or other record. Log phone calls and letters on the record itself.

If delivery is uncertain, open **Review delivery** and check your mail account before doing anything. The app does not resend on its own.

## Limits

- It reads Inbox and Sent and does not change anything at the provider.
- Up to 5 attachments, 4.5 MB together, per outgoing message.
- A linked message still needs access to its mailbox.

More detail: [Shared mail](../SHARED-MAIL.md).
