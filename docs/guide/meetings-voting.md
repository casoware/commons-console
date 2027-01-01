# Meetings and voting

The calendar, agendas, minutes, annual tasks, notices and recorded votes.

## Who can do what

| Task | Grant |
|---|---|
| Schedule and record meetings | `meetings · manage` |
| Approve the calendar entry and minutes | `meetings · approve` |
| Annual checklist | `checklists · manage`, `checklists · work` |
| Write and release notices | `announcements · manage`, `publish`, `send`, `policy` |
| Run a vote | `voting · manage`, `register`, `approve`, `count`, `certify` |
| Vote online | `voting · cast` for a specific home |

## Hold a meeting

1. Open **Meetings**, enter the time, place, audience and agenda, and schedule it.
2. Approve the calendar entry. A changed schedule goes back to draft. The date, time, type and audience are locked while a vote is open.
3. Check people in, record disclosures, recusals and resolutions.
4. Approve the minutes to release them with the resolutions.

Readers can add the meeting to their calendar or print a packet. **Annual checklist and follow-ups** assigns recurring work to offices.

## Send a notice

1. For official notices and for anything sent directly, an administrator first records the adopted rule under **Announcements → Delivery rules**.
2. Draft the announcement with its audience and time window.
3. Somebody with `announcements · publish` approves the release. It appears on the site or in the portal. Email from a [shared mailbox](mail.md) also needs `announcements · send`.

## Run a vote

![An open recorded vote to elect two board members: voting window, quorum count and one eligibility entry per property](../images/recorded-vote.png)

1. Open **Voting** and create one contest per question, with its rules: seats, dates, channels, quorum, threshold, ties and proxies.
2. **Freeze eligibility register**, then resolve the exceptions.
3. **Approve rules and open on schedule**. Members vote online, on paper or in person. One vote per property.
4. **Close and lock all channels**, **Count recorded votes**, review and **Certify outcome**.

## Limits

- **Recorded votes only. Ballots can be traced in the database. Never use it for a secret vote.**
- A binding vote needs the adopted rule and approval. The application cannot judge whether the rule is sufficient.
- Advisory polls cannot be certified.
- Meeting attendance gives nobody a vote.
- Online voting and members-only meetings need an [approved owner or representative](../first-setup.md#7-add-homes-and-invite-residents).

More detail: [Meetings and communications](../MEETINGS.md) and [Recorded voting](../VOTING.md).
