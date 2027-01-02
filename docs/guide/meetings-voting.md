# Meetings and voting

The calendar, agendas, minutes, annual tasks, notices and votes.

## Who can do what

| Task | Grant |
|---|---|
| Schedule and record meetings | `meetings · manage` |
| Approve the calendar entry and minutes | `meetings · approve` |
| Annual checklist | `checklists · manage`, `checklists · work` |
| Write and release notices | `announcements · manage`, `publish`, `send` |
| Run a vote | `voting · manage`, `register`, `approve`, `count`, `certify` |
| Vote online | `voting · cast` for a specific home |

## Hold a meeting

1. Open **Meetings**, enter the time, place, audience and agenda, and schedule it.
2. Approve the calendar entry. A changed schedule goes back to draft. The date, time, type and audience are locked while a vote is open.
3. Check people in, record disclosures, recusals and resolutions.
4. Approve the minutes to release them with the resolutions.

The calendar lists the next meeting first. Past ones are under **Earlier**. Readers can add the meeting to their calendar or print a packet. **Meetings → Checklist** assigns recurring work to offices: **Tasks of my offices** has what waits for you, **All tasks** the whole list. **Board** shows them by status, and moving a card asks what happened. **Meetings → Calendar** has the month with meetings, deadlines, due dates and closings, and **Agenda** the next three months as a list.

![The calendar of one month with meetings, tasks and closings](../images/calendar.png)

## Send a notice

1. Under **Drafts**, draft the announcement with its audience and time window.
2. Open the draft and pick how it goes out: **Portal**, or **Public site** for a public one, **Email** and **Post**. An official notice starts with all three, news without **Post**. The line below says how many people get it by email and how many by post.
3. For email, choose under **From** the [shared mailbox](mail.md) that gets the answers, or the association address.
4. Press **Approve release**. This needs `announcements · publish`, and email and post also need `announcements · send`.
5. Under **Sent**, open the announcement. **Print letters** opens one PDF with a letter for everybody who gets it by post. After you posted them, press **Record as mailed**. The **Delivery log** lists each person with the result.

**Sent** holds everything that was released. Its **Status** column says whether an announcement expired or was withdrawn, and the filter above lists only those.

### Let notices go out by themselves

1. Under **Announcements**, open **Mailings** and press **Set up** beside **Meeting notice** or **Annual update**.
2. Enter when it goes out and who gets it by post. For the notice pick the size of the postcard, and for the annual update tick the financial statements.
3. Write the text, or leave it empty for the short one shown there. Press **Save**.
4. On the day, the emails go out and the print pack is made. Open the mailing under **Went out**, print the pack, mail it and press **Record as mailed**.

Until you set a day, nothing goes out. Annual meetings always get the notice. For another meeting, tick **Send the notice to owners** when you schedule it. Under the next mailing you can preview it, edit its text, send it now or skip it. [More about the rules](../MEETINGS.md#mailings-that-go-out-by-themselves).

Who gets email is [one choice of each person](properties.md#email-or-post). Former owners and occupants get nothing.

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
