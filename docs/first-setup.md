# First setup

From a running installation to officers and residents who can sign in. The names below are examples.

## 1. Create the superuser

The first account is the superuser, which can change everything. Use a separate account for it, not the one you use as a homeowner or board member: it has no home and no office to choose between. Keep it to one.

Account creation is closed to the public. Put the name and address in a private file outside the source folder:

```json
{"name": "Sample Administrator", "email": "admin@example.test", "administrator": true}
```

Send it to the running application:

```sh
docker compose --env-file .env.local exec -T app \
  node .output/provision-account.mjs < /path/to/account.json
```

Only one person can ever be nominated, even if the mail fails. To send the setup message again, or to create an ordinary account, leave out `"administrator"`.

## 2. Set a password and an authenticator

1. Open the link in the email within 30 minutes.
2. Set a password of at least 12 characters.
3. Sign in with the address and the password. Scan the QR code with an authenticator app on your phone, or enter the setup key.
4. Save the recovery codes somewhere else. Each works once.
5. Enter the six-digit code.

Everybody with an office or a right beyond their own home needs the authenticator. Keep the recovery codes: they are the only way in that you have yourself when the phone is lost. Residents sign in with a message sent by email and need neither a password nor an authenticator. See [sign-in and account recovery](ACCOUNT-RECOVERY.md) for lost passwords and phones. One kind of recovery needs a named custodian, so appoint one early.

## 3. Accept administration

Choose **Accept administration** in the menu, check the name and address shown, and press **Accept the superuser role**.

## 4. Enter the association settings

Open **Settings**.

| Part | What to enter |
|---|---|
| Association identity | Legal name, display name such as *Maple Hollow Homeowners Association*, and a PNG logo up to 256 KB |
| Correspondence | Contact and remittance addresses, contact email, notice channels, the text that explains [email or post](guide/properties.md#email-or-post) to new people, and a list of officers. This list gives nobody access. |
| Calendar and billing defaults | Time zone, fiscal year end, annual assessment, issue date and due date |

Leave amounts and dates blank until the association has confirmed them. Saving sends nothing and charges nobody.

### Who can receive mail

A new installation sends mail only to its superuser. Before you invite anybody else, enter their addresses under **Preview: mail is limited**, or allow everyone who holds an office. All other mail is held in **Operations**, so you can load the real roster without writing to an owner by accident. Turn the limit off when the association goes live. [Settings](guide/settings.md) explains how.

## 5. Grant access

As superuser you can manage settings and access. Every other action has to be granted, to you too. Open **Offices and access**.

1. Use **Create a position**, for example *Treasurer*. Then **Appoint a person** with an expected end, such as the day of the next election.
2. Press **Apply a preset** at the office, choose one and review what it would add. The presets are examples: compare them with your governing documents, and change them under **Presets**. [Offices and rights](guide/offices.md) lists them.
3. For a single right, or a right for a person, use **Grant rights**. Times are in the time zone of your device.
4. A person who holds offices works as **Board member**, with the rights of all their offices together. Rights granted to the person are a separate view at the top of the screen: **Superuser**, **Administrator** or **Personal rights**. [Two ways to work](guide/offices.md#board-member-or-homeowner) explains it.

The expected end is a reminder. Access lasts until somebody ends the term, and the overview [says when a decision is due](guide/offices.md#decisions-due). To cover an absence, use **Delegate one right temporarily**.

The menu shows only the areas you have a grant for. If you grant rights one by one, these are the usual first ones. The search in **Grant rights** finds them by these names:

| To use | Grant |
|---|---|
| Properties | `properties · view`, then `properties · correct`, `invite` and `approve`. To add homes, the superuser needs the first two as a personal right |
| Accounting and Billing | `accounting · view`, then `post`, `correct` and others as needed |
| Vendors | `vendors · view`, and `payables` actions for bills |
| Shared mail | `mailbox · view` and others, for one mailbox each |
| Documents | `documents · view` to read everything on the board, `documents · correct` to add files and arrange folders, `documents · publish` to open them to members or the public |
| Website and forms | `site · publish`, `forms · manage`, `forms · review` |

### People without a home

Use **Invite a person without a home** for an accountant, a manager or an attorney.

1. Enter the name and email address.
2. Choose **Accountant** and what the person may see, or a position. Create the position and grant it actions first, for example *Manager*.
3. For a position, set the expected end, which is a reminder. For an accountant, leave **Stops by itself** empty, or enter the day the access should stop without anybody being asked.
4. Press **Send invitation**. The person signs in with a message sent to that address and sets up an authenticator before anything opens.

Until the first sign-in, the person is listed under **Not signed in yet**, where you can send the invitation again.

### Let somebody else help with accounts

People will ask for a new sign-in message, a changed address or fewer emails. Somebody on the board can do this without being superuser. Once the person has an account, open it under **Accounts** and press **Make Administrator**. [Superuser and Administrator](guide/offices.md#superuser-and-administrator) lists what each can do and what neither can.

### Set people up

Decide which notices a new account starts with under **Settings**, **Notices of a new account**, before you invite people. Afterwards, open a person under **Accounts** and press **Settings** to choose their notices for them or, for somebody who answers a shared mailbox, write their signature. [Set up an account for somebody](guide/settings.md#set-up-an-account-for-somebody) says what you can do for a person and what only they can.

## 6. Open the public site

The website, public forms, public meetings and **Public records** stay closed to visitors until you grant the role **visitor** the action **site · view**. From then on the address of the installation opens the home page. Until then it opens the sign-in screen.

1. Open **Website** and look at each page first. They work with standard text.
2. Put in your own welcome, words about the community and photos, and press **Publish**.
3. Turn off the pages you do not need under **Menu and footer**.
4. Publish the forms people look for on the website: *Contact the board*, *Closing information request* and *New owner registration*. Start each from its template and choose the audience **Public**.
5. Put your rules, minutes and budgets in folders under **Documents** and make those **Public** that everybody may read.

[Website and forms](guide/website-forms.md) explains each step.

Before you publish the address, go through [Before you open it to the internet](guide/open-to-internet.md).

## 7. Add homes and invite residents

1. As superuser, [add properties and people](guide/properties.md), or [bring them in from old records](guide/handover.md#bring-in-old-records).
2. Record who owns and who lives in each home.
3. Open **Accounts → Invite people**, tick the people and [send the invitations](guide/properties.md#invite-people). For one home, press **Invite resident** on the property. While [mail is limited](guide/settings.md#mail-while-you-prepare), an invitation waits in **Operations** unless the address is allowed.
4. The resident opens the email, signs in with a message sent to the same address, chooses [email or post](guide/residents.md#email-or-post) and presses **Claim invitation** in **My homes**.
5. Somebody with approval rights, other than the claimant, opens **Approvals** and presses [**Approve**](guide/properties.md#approve-requests).

Approval gives the person the standard rights for that home:

| Relationship | Rights |
|---|---|
| Owner or representative | Balance and invoices in **My homes**, member documents, members-only meetings, forms, online voting and proxies |
| Tenant or occupant | The home in **My homes**, member documents and resident forms |

Voting also needs a place in the register of the vote. Being a billing contact or having a matching name gives no access. The rights last until somebody records the end of the relationship or confirms a sale.

!!! note "Approvals from an earlier version"

    Earlier versions gave only the **My homes** view. Under **Offices and access**, press **Check approvals** in **Standard resident rights**, review the counts and press **Apply standard resident rights**. Rights somebody revoked after the approval stay revoked.
