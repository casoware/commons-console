# Settings

Only a superuser can open **Settings**. [First setup](../first-setup.md#4-enter-the-association-settings) covers the association's identity, correspondence and billing defaults. This page is about who can receive mail, about the notices of new accounts and about limits for visitors. Who can sign in is under [Accounts](#accounts).

The header, the sign-in screen, the browser tab and email from the application can use a shorter **Community name**. It is set under [Website, Menu and footer](website-forms.md#menu-and-footer). Invoices and their PDF files keep the **Display name** from **Settings**.

## Mail while you prepare

A new installation is a preview: it sends mail only to addresses you allow. You can load the real roster, try billing and announcements and let the board look around, and no owner hears about it.

Everything the app sends is covered: invitations, sign-in messages, invoices, receipts, reminders, announcements, form receipts, notices to form reviewers and messages from the shared mailboxes. Scheduled mail keeps running too, so you can see what it would send.

Under **Preview: mail is limited**:

| Field | What it does |
|---|---|
| Send mail only to the addresses allowed below | On for a new installation |
| Allowed addresses | One complete address per line |
| Allowed domains | For example `example.org`. Allows every address that ends in exactly `@example.org`, not its subdomains. Do not enter the domain of a public mail service. |
| Also allow everyone who currently holds an office | Follows the appointments in **Offices and access**. Never allows a [shared address](#shared-addresses) |

A superuser always receives mail. Otherwise nobody could sign in to change these settings.

Until a superuser has confirmed the current state, every page asks superusers whether it is right. This happens once on a new installation and once after the upgrade that added the question. Press the button to keep the state, or change it here.

The settings show how many of the addresses on file the list allows. Check this number before you let others in.

## Shared addresses

List every address that more than one person reads, such as a group or a role mailbox, under **Shared addresses**. Whoever reads an address can sign in to its account.

- **Accounts** marks every account with such an address.
- An invitation or a new address for an account asks for a confirmation first.
- **Also allow everyone who currently holds an office** leaves these addresses out. To allow one, add it to **Allowed addresses**.

## What happens to other messages

A message with even one recipient who is not allowed is held for everyone. Nobody receives a part of it. Screens that send show **Preview: mail goes only to allowed addresses**, and say how many messages will be held before you send.

The sign-in page tells nobody that mail is limited. A person who is not allowed and asks for a link gets the usual answer and no message. Allow the address, then ask for a new link.

## Held mail

A superuser finds these messages in **Operations**, under **Held mail**. Filter by type, recipient or subject, and select one message or a range with Shift.

- **Release** sends the message, also to an address that is not allowed. The app checks first that the sender may still send it and that the record has not changed. Each release covers one message.
- **Discard** closes the message. An invoice then counts as not sent, and a message from a shared mailbox as cancelled.

Some messages can only be discarded. Sign-in messages, codes and recovery links are never kept, so the person has to ask for a new one. A held notice of an automatic payment means that the payment is not taken. The invoice stays open.

Released and discarded messages and every change of these settings are in the audit record.

## Go live

1. Look through **Held mail**. Discard what you only tried out.
2. In **Settings**, clear **Send mail only to the addresses allowed below**.
3. The page shows how many messages are still held. Type the phrase it asks for and press **Save mail limits**.

From then on new mail goes to everyone. Held messages are not sent by themselves. They stay in **Operations** until you release or discard them.

## Request limits

These slow down robots and password guessing. Each one counts for 15 minutes, except the submissions of a form, which count for 24 hours.

| Limit | Counts | At first |
|---|---|---|
| Sign-in steps from one network | Passwords, codes, opened links, recovery and address confirmation | 300 |
| Sign-in messages asked for from one network | Messages to sign in with or to choose a password, to any address | 60 |
| Wrong passwords or codes for one account | The same for an address without an account | 10 |
| Messages to one email address | Sign-in messages, and receipts for forms sent without signing in | 6 |
| Forms sent from one network, or by one account | | 20 |
| Submissions of one form without signing in | For 24 hours | 200 |
| Searches and opened forms from one network | | 300 |
| Files opened from one network without signing in | | 900 |
| Files added by one account | Documents and pictures | 300 |

A network is one internet address. Everybody in a building, or at a meeting with shared Wi-Fi, can have the same one. Raise a limit before such a meeting if many people will sign in at once.

Above the limits the page shows the address your own request came from. If it is not your internet address, the operator has to correct [`TRUSTED_PROXY_HOPS`](open-to-internet.md#tell-it-about-your-proxy). A limit that was reached in the last 24 hours says from how many networks.

## Accounts

A superuser and every [Administrator](offices.md#superuser-and-administrator) see everybody who can sign in under **Accounts**: who is superuser or Administrator, the address, the person on the roster, offices, access and matters, the last sign-in, the ways to sign in and the open sessions.

Under **Show**, choose **Address to check** to find accounts whose address several people may read: a [shared address](#shared-addresses), a shared mailbox, the association's contact address, the address the application sends from, or an address that the roster gives for more than one person or only for a trust or organization. The roster does not record whose an address is, so an address that a household shares and only one person gave looks like their own. Mail to such an address can sign in to the account.

Choose **No current home** to find accounts of people that were opened for a home and whose person has none any more. A line above the list says how many there are. Look at each and close it, or keep it if the person still needs it, for example as an officer. Nothing closes by itself. The invitation is not sent again, except for somebody who holds an office.

**Invite people** in the menu [invites several people at once](properties.md#invite-people).

| To | Press |
|---|---|
| Send a sign-in message, a message to choose a password, or the invitation again | **Help to sign in** |
| Move an account to a person's own address | **Change address** |
| End every session of an account | **Sign out everywhere** |
| Stop an account from signing in | **Close account** |
| Set up name, signature, notices and the rest for a person | **Settings** |
| Let a person help with accounts. For a superuser only | **Make Administrator** |

[Close or move an account](../ACCOUNT-RECOVERY.md#close-or-move-an-account) explains changing the address, signing out and closing.

An Administrator has none of these for a superuser, and only **Settings** for another Administrator.

### Help somebody to sign in

1. Find the person under **Accounts** and press **Help to sign in**.
2. Read the address. The message goes there and nowhere else, and you never see what is in it. If the person no longer reads that address, press **Change address** instead.
3. Press one of these:

| Button | The person gets |
|---|---|
| **Send a sign-in message** | The same message as from the sign-in page: a code and a link that sign in once, for 10 minutes. The person opens the link, or enters their address and the code under **I have a code** |
| **Send a message to choose a password** | A link to choose a new password. It works once, for 30 minutes |
| **Send the invitation again** | For somebody who never signed in, instead of the other two: how to sign in the first time |

- While [mail is limited](#mail-while-you-prepare) and the address is not allowed, the screen says so before you press. A message to sign in with is not kept for later, so a superuser has to allow the address first.
- The person can ask for as many messages as before. Yours count toward the same limit for their address.
- Somebody with an office still needs the authenticator app or a recovery code after it. If both are lost, ask the superuser. An Administrator cannot reset them.
- If the address is a shared mailbox of the association, only a superuser can send the message, because everybody who reads the mailbox could sign in with it.
- The **Account history** of the person says who asked for which message and when.

### Set up an account for somebody

Use this for a board member who would rather not do it. Open the person under **Accounts** and press **Settings**. You see what they see under **Account security**, and you can change all of it, also before their first sign-in:

| Setting | What it does |
|---|---|
| Name | Shown wherever the application says who did something |
| Signature | Only for somebody who can reply from a shared mailbox. It goes below every message from there. The preview shows how a reply ends for each of their mailboxes |
| Notices | What they hear about, in the application and by email, for all mailboxes or for one |
| Acting as | What they start as after signing in, if they have a choice: [board member, homeowner or their own rights](offices.md#board-member-or-homeowner) |
| Inbox | The mailbox and folder that the inbox opens with |

The person gets one notice in the application that you changed something, at most once an hour. Their **Account history** lists every change with your name and the date, and they can change it back. Your own account is not among these. Change it under **Account security**.

Some things only the person can do, and the screen lists them: the password, the authenticator and its recovery codes, Google and Facebook, votes, proxies, the choice of [email or post](properties.md#email-or-post) and payments. If somebody cannot sign in, the same screen says what helps.

### Several accounts at once

Tick people in the list. Click one, then hold Shift and click another to take everybody between them. Then:

- turn a notice, or all notices about shared mail, on or off for all of them: **By email only**, **In the application only** or **Both**. The email copies the notice in the application, so without that one there is no email either
- press **Apply the defaults for notices**, which replaces every notice choice they have
- press **Fill in signatures** and write one text with `{name}` and `{office}`. It replaces the signatures they have. It counts only those who can reply from a shared mailbox, and is not offered when there are none

## Notices of a new account

Under **Settings**, **Notices of a new account** says which notices somebody starts with. Saving changes nobody who already has an account. To give them the same, [apply the defaults](#several-accounts-at-once).

For example, to keep the notices of shared mailboxes to yourself: turn the three notices about conversations off here. Then, under **Accounts**, tick **Choose everybody listed except yourself**, pick **All notices about shared mail** and press **Turn off**. To keep the notices in the application and stop only the emails, choose **By email only** first.
