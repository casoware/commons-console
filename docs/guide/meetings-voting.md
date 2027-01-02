# Meetings and voting

The calendar, agendas, minutes, annual tasks, notices and votes.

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

The calendar lists the next meeting first. Past ones are under **Earlier**. Readers can add the meeting to their calendar or print a packet. **Meetings → Checklist** assigns recurring work to offices: **Tasks of my offices** has what waits for you, **All tasks** the whole list.

## Send a notice

1. For official notices and for anything sent directly, an authorized person first records the adopted rule under **Announcements → Delivery rules**. Allow post there if official notices should reach people who chose no email.
2. Under **Drafts**, draft the announcement with its audience and time window.
3. Somebody with `announcements · publish` approves the release. It appears on the site or in the portal. Email from a [shared mailbox](mail.md) also needs `announcements · send`. Before the release, the draft says how many people get it by email and how many by post.
4. Under **Sent**, open the announcement and its **Delivery log**. Everybody who gets it by post is listed with the address. Press **Record mailed** after you posted the letter.

**Sent** holds everything that was released. Its **Status** column says whether an announcement expired or was withdrawn, and the filter above lists only those.

Who gets email is [one choice of each person](properties.md#email-or-post). News goes only to people who chose email. Former owners and occupants get neither.

## Run a vote

![An open recorded vote to elect two board members: its parts side by side, the voting window, the quorum count and one entry per home](../images/recorded-vote.png)

1. Open **Voting** and create one contest per question, with its rules: seats, dates, channels, quorum, threshold, ties and proxies.
2. **Freeze eligibility register**, then resolve the exceptions.
3. **Approve rules and open on schedule**. Members vote online, on paper or in person. One vote per property.
4. **Close and lock all channels**, **Count recorded votes**, review and **Certify outcome**.

Choose a contest to work on it. It has these parts: **Question and rules**, **Register**, **Ballots**, **Proxies** and **Result**. Approving, closing and voiding are under **Question and rules**, counting and certifying under **Result**.

Recorded ballots can be traced in the database. For a secret vote, use the steps below.

### Elect directors with cumulative votes

Choose **Election** and set **Votes per ballot** to **Cumulative**. Each home gets one vote for each open seat and can give several to one nominee. The ballot shows the votes left. If the last seat is tied, somebody with `voting · certify` records whom the chair chose. Use it only if your rules provide for it.

### Hold a secret vote

The ballots are cast and counted outside the application, by tellers. Here you keep the list of who received and returned one, and the tellers' certificate.

1. Create the contest with **Ballots** set to **Secret**. Freeze the register and open it as above.
2. Hand out or mail the ballots. Under **Register**, select the homes and **Mark issued**.
3. **Mark returned** as envelopes arrive. Keep them closed.
4. **Close and lock all channels**. The tellers count and sign a certificate.
5. Somebody with `voting · count` enters the totals and adds the signed file.
6. Somebody else with `voting · certify` compares the two and confirms. The result is then final and appears on the meeting.

An association that wants online secret ballots can rehearse one with a [separate election server](secret-ballot-pilot.md). That is a pilot for invented elections.

## Limits

- **The application never casts a secret ballot. A recorded ballot can be traced in the database.**
- A binding vote needs the adopted rule and approval. The application cannot judge whether the rule is sufficient.
- Advisory polls cannot be certified.
- Meeting attendance gives nobody a vote.
- Online voting and members-only meetings need an [approved owner or representative](../first-setup.md#7-add-homes-and-invite-residents).

More detail: [Meetings and communications](../MEETINGS.md) and [Voting](../VOTING.md).
