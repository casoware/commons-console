# Sign-in and account recovery

## How people sign in

What an account needs depends on what it can do at that moment. The server checks the current offices and grants at every request.

| Account | Signs in with | Second factor |
|---|---|---|
| Resident, no office | A message sent by email, a password, or linked Google or Facebook | None. A resident who sets up an authenticator is asked for it after a password. |
| Anybody with an office or a right beyond their own home, superusers and Administrators included | The same | Always: the authenticator app, or a recovery code |

![The second step for somebody with an office: a field for the authenticator code, a link to use a recovery code instead, and a line that says to ask the superuser if both are lost](images/sign-in-second-factor.png)

- The sign-in message holds a six-digit code and a link, which are one sign-in in two forms. Type the code on the page that is waiting, or open the link on any device and press **Sign in**. Using one uses up the other. Both expire after 10 minutes, and a new message replaces an older one.
- Nothing sent by email counts as a second factor. Recovery codes are the only spare that people have themselves, so they belong somewhere safe, apart from the phone.
- Somebody who receives an office or a right has to set up an authenticator before using anything. When the office or right ends, the authenticator stays until they remove it.
- Voting online, setting up automatic payments and changing how an account signs in ask for a code unless one was accepted in that session within the last 10 minutes. Somebody whose role needs the authenticator uses it or a recovery code. Everybody else can have a code sent by email.
- After too many attempts for one address, sign-in for it pauses for 15 minutes.

## What people can do themselves

Under **Account security**, signed in:

| To | Needed |
|---|---|
| Replace an authenticator | The old one or a recovery code. The old one works until the new one is confirmed. |
| Replace recovery codes | The password, if there is one |
| Change the email address | A code sent to the new address. The old address gets a notice and other devices are signed out. |
| Add, change or remove a password, or a Google or Facebook link | A fresh code. An account with an office keeps at least one of them. |
| Sign out other devices | Nothing more |

Every change to how an account signs in is recorded, and its owner is told by email. **Account history** lists these changes and every [setting that somebody else changed](guide/settings.md#set-up-an-account-for-somebody). Nobody can set or see a password, a link, a code, an authenticator or recovery codes of another person. A superuser or an Administrator can [send a message to sign in with](guide/settings.md#help-somebody-to-sign-in) to the address of the account.

## Which recovery to use

| Situation | Use |
|---|---|
| Forgotten password | A sign-in message, or **Forgot password?**. An Administrator can also send either to the person. |
| Never signed in, invitation lost | An Administrator sends the invitation again. |
| Lost authenticator | A recovery code. Then replace the authenticator. |
| Lost authenticator and recovery codes | Ask the superuser, and then [a named custodian](#a-named-custodian). An Administrator cannot reset a second factor. |
| No message arrives | Ask for another one. While [mail is limited](guide/settings.md#mail-while-you-prepare), a superuser has to allow the address first. If the page says email is not available, or **Operations** shows account mail as not configured or failed, the operator has to repair [email](DEPLOYMENT.md#first-start). |
| Lost mailbox, still signed in | Change the email address under **Account security** |
| Lost mailbox and signed out | An Administrator or a superuser can [move the account](#close-or-move-an-account) to a new address. |
| No superuser can sign in, and no custodian can help | [Restore a superuser](#restore-a-superuser) on the server |

## Close or move an account

For a superuser or an [Administrator](guide/offices.md#superuser-and-administrator), under **Accounts**. Both ask for a reason, which the audit record keeps, and for a code unless one was accepted within the last 10 minutes. Nobody can do either to their own account, so a superuser always remains. An Administrator can do neither to a superuser or another Administrator.

**Change address** moves an account whose holder cannot do it.

1. Check with the person that the new address is theirs alone. Whoever reads it can sign in.
2. Enter the address. Another account must not be using it.
3. The person opens the link in the message and presses **Use this address**. The link works once and expires after 24 hours.

Nothing changes before that. Then the old address gets a notice, all sessions end, and messages sent to the old address stop working. Offices, access and records stay with the account. The authenticator and password stay too. If they are lost as well, a custodian can help once the new address works.

Two cases are left to a superuser, because the address alone would open more than the account of one person: a new address that is a shared mailbox of the association, and somebody who holds an office or a right but has no authenticator yet. Everything is checked again when the address is confirmed.

**Close account** is for an account that nobody should use, for example one made for a shared mailbox.

- End or reassign its offices and access first, and remove it from the people of each matter. The application lists what is left, including what starts later. It names a matter only if you can open it yourself. Otherwise somebody who can has to remove the account.
- All sessions end at once, and unused links, codes, invitations and recovery approvals are cancelled. The sign-in page answers as it does for an address without an account.
- Everything the account recorded stays under its name, and so do past terms of office.
- The address is free again, for example for an account of its rightful owner.
- **Reopen** restores the ways to sign in, unless another account uses the address by then. Offices, access and matters do not come back.

Both notices go to the address through the normal mail path, so they are held while mail is limited and the address is not allowed.

## A named custodian

When both the authenticator and codes are lost, another named custodian can approve recovery for an enrolled account with a verified email address. In **Offices and access**, assign `account.recover` directly to an individual with the role of a board member or **A person, by name**. It lets that person add and open recovery evidence, and needs no document right. Keep this authority separate from the accounts that may need help. The Administrator level does not include it.

1. Verify the requester under the association’s policy. Have the evidence ready as a file. Do not put passwords, authenticator secrets or recovery codes in the evidence.
2. Open **Account security → Recover another account**. Somebody with an office or a home first chooses their own rights at the top of the screen: **Personal rights**, **Administrator** or **Superuser**. Choose the account and add the file under **Identity evidence**. Confirm your review. Approval immediately signs out existing devices and invalidates earlier links.
3. The requester receives a single-use message at the existing verified address. Open it within 30 minutes, set a new password, sign in and confirm a fresh authenticator. Save the new recovery codes privately.
4. Use **Cancel link** to withdraw an unused approval. A new approval replaces the previous one. An ordinary password reset also cancels pending recovery.

The application records approval, cancellation, failed delivery and completion. Recovery checks the same custodian grant, evidence, verified address and enrolled factor again before making changes. Without access to the verified address, this procedure cannot be completed.

Recovery evidence is not a library document. Every person who currently holds `account.recover` can open it, acting as themselves. Nobody else can, including offices that manage documents, and it appears in no document list, search or export.

## Restore a superuser

For the person who runs the server, when every superuser is locked out. It makes an account that exists already a superuser. Confirm with the board who that should be.

Put the address and the reason in a private file outside the source folder:

```json
{"email": "secretary@example.test", "reason": "The superuser lost access. Approved by the board."}
```

```sh
docker compose --env-file .env.local exec -T app \
  node .output/restore-administrator.mjs < /path/to/restore.json
```

- Add `"removeAuthenticator": true` if that person has lost the authenticator and the recovery codes. They set up a new one at the next sign-in.
- It refuses while a superuser has used the application within the last 48 hours. That superuser can grant access instead. Add `"force": true` only when you know that nobody can, for example because that session belongs to an intruder.
- All sessions of the account end. The person opens the sign-in page, enters the address and follows the steps.
- The audit record keeps the reason, without naming who ran the command. The account and every other superuser get an email.
- Other superusers keep their access. Revoke what is no longer right under **Offices and access**.

If nobody has accepted administration yet, [send the setup message again](first-setup.md#1-create-the-superuser) instead.
