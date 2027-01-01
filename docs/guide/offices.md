# Offices and rights

Who may do what, on whose behalf and until when. Only an administrator can open **Offices and access**.

An office, such as Treasurer, holds rights. A person is appointed to it for a term and uses its rights while the term lasts. The next officer finds them in place. A right can also go to a person directly, for example to an accountant.

All dates and times on this screen are in the time zone of your device, which is named next to them.

## Set up an office

1. **Create a position**, for example *Treasurer*, or a committee.
2. **Appoint a person** with a start and an end.
3. In the **Officer and committee register**, press **Apply a preset** at the office, choose one and press **Review changes**.
4. Read what it adds, what the office already holds and what it leaves alone. Press **Apply to Treasurer**.

Nothing changes before the last step. If somebody changed the access of the office in the meantime, you review again.

- A right the office already holds is not added twice. If it ends earlier than the dates you chose, only the missing time is added.
- **Also end the rights that are not in the preset** makes the office match the preset. Without it, they stay and are listed.
- Mail rights apply to the mailboxes you tick. Without one, they are left out and named.
- Each right gets the start and end you enter, like any other, and each one is in the audit trail. Leave the end empty for a right without an end date. The access of a person ends with their term in any case.

## Presets

A preset is a named set of rights. The ones in a new installation are examples to start from. They do not say what an officer of your association may do. Compare them with your governing documents and change them first.

| Preset | In short |
|---|---|
| President | Sees the accounts, approves invoices, documents, meetings and votes, decides forms, manages matters |
| Vice president | Sees what the president sees, approves meetings, reviews forms |
| Secretary | Homes and ownership, documents, notices, website, meetings, forms, the register of voters and ballots |
| Treasurer | Posts and corrects entries, sends invoices, publishes reports, enters and pays bills, prepares closing statements |
| Director at large | Sees accounts, bills, homes, vendors and matters, without changing them |
| Manager | Homes, vendors, bills to enter, notices, meetings and forms, without posting or approving |
| Committee member | Assigned tasks, released documents, members’ meetings and the forms to review |

No preset includes counting or certifying votes. Grant those rights for one vote, with an end date, to people who are not on the ballot. One person [enters the tellers’ certificate](../VOTING.md) of a secret ballot and another confirms it, so a preset can hold only one of the two. This holds for the presets you make, too.

No preset holds both the right to post and the right to approve in Accounting, or administration itself.

Under **Office presets**, press **Edit**, **Copy**, **Delete** or **New preset**. A change does not touch an office that got the preset earlier. Apply it again to see the difference.

## Grant or end single rights

Use **Grant rights**. Choose the role and the office or person, and tick the rights. They are grouped by area. The search finds words on the screen and the names used in this documentation, such as `accounting.post` or `accounting · post`. A right that is already held says until when. A second grant for the same time is refused.

![A Treasurer’s term with the 25 rights the office holds, grouped by area, and when they end](../images/offices-and-access.png)

Open **Holds … rights** at an office to see its rights by area and when each one ends. **Revoke** under **All grants** ends one early.

To cover an absence, use **Delegate one right temporarily**. It ends with the grant or the term behind it.

## Limits

- Presets are for offices and committees. Residents get their [standard rights](../first-setup.md#7-add-homes-and-invite-residents) when their home is approved.
- A preset never contains administration. Grant that to a person, with the action `access.manage`.
- Ending a right for an office ends it for everybody who holds the office.
