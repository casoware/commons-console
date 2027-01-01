# First setup

From a running installation to officers and residents who can sign in. The names below are examples.

## 1. Create the first administrator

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
3. Sign in. Add the setup key to an authenticator app on your phone or computer.
4. Save the recovery codes somewhere else. Each works once.
5. Enter the six-digit code.

Every account signs in this way. If somebody forgets a password, **Forgot password?** sends a new link and keeps the authenticator. If somebody loses the authenticator and the codes, a [named custodian](ACCOUNT-RECOVERY.md) has to approve the recovery, so appoint one early.

## 3. Accept administration

Choose **Accept administration** in the menu, check the name and address shown, and press **Accept administrator role**.

## 4. Enter the association settings

Open **Settings**.

| Part | What to enter |
|---|---|
| Association identity | Legal name, display name such as *Maple Hollow Homeowners Association*, and a PNG logo up to 256 KB |
| Correspondence | Contact and remittance addresses, contact email, notice channels and a list of officers. This list gives nobody access. |
| Calendar and billing defaults | Time zone, fiscal year end, annual assessment, issue date and due date |

Leave amounts and dates blank until the association has confirmed them. Saving sends nothing and charges nobody.

## 5. Grant access

As administrator you can manage settings and access. Every other action has to be granted, to you too. Open **Offices and access**.

1. Under **Grant one action**, choose a role, an account or office, and one action. Press **Grant access**. Times are in the association's time zone.
2. For an office, first use **Create a position**, for example *Treasurer*. Then **Appoint a person** with a start and an end. Grant actions to the position, not the person.
3. A person with a current office picks it under **Acting as** at the top of the screen. Personal grants and office grants are separate views.

When the term ends, the access ends. To cover an absence, use **Delegate one action temporarily**.

The menu shows only the areas you have a grant for. These are the usual first grants:

| To use | Grant |
|---|---|
| Properties | `properties · view`, then `properties · correct`, `invite` and `approve` |
| Accounting and Billing | `accounting · view`, then `post`, `correct` and others as needed |
| Vendors | `vendors · view`, and `payables` actions for bills |
| Shared mail | `mailbox · view` and others, for one mailbox each |
| Documents | `documents · correct` to upload, `documents · publish` to release, `documents · view` to read releases |
| Website and forms | `site · publish`, `forms · manage`, `forms · review` |

An accountant can be given a read-only view with the accountant role.

To give other people an account who have no home to claim, such as a bookkeeper, repeat step 1 without `"administrator"`.

## 6. Open the public site

The website, public forms, public meetings and **Public records** stay closed to visitors until you grant the role **visitor** the action **site · view**. Then [publish your pages](guide/website-forms.md).

## 7. Add homes and invite residents

1. [Add properties and people](guide/properties.md), or [bring them in from old records](guide/handover.md#bring-in-old-records).
2. Record who owns and who lives in each home.
3. On a property, press **Invite resident** for a person with an email address, and set when the invitation expires.
4. The resident sets up the account from the email, signs in and presses **Claim invitation** in **My homes**.
5. Somebody with approval rights, other than the claimant, presses **Approve access**.

Approval gives the person the standard rights for that home:

| Relationship | Rights |
|---|---|
| Owner or representative | Balance and invoices in **My homes**, member documents, members-only meetings, forms, online voting and proxies |
| Tenant or occupant | The home in **My homes**, member documents and resident forms |

Voting also needs a place in the register of the vote. Being a billing contact or having a matching name gives no access. The rights end with the relationship.

!!! note "Approvals from an earlier version"

    Earlier versions gave only the **My homes** view. Under **Offices and access**, press **Check approvals** in **Standard resident rights**, review the counts and press **Apply standard resident rights**. Rights somebody revoked after the approval stay revoked.
