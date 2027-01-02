# Meetings and communications

## Calendar and annual work

In Offices and access, give organizers `meetings.manage` and reviewers `meetings.approve`. Set a location or HTTPS meeting URL, time, audience and agenda. Entry times use the browser's timezone. Published calendars show the association timezone. A schedule change returns the record to draft and invalidates notices linked to the previous schedule. Reapprove the new schedule and issue a new notice if required.

While a [vote](VOTING.md) is open for the meeting, you can still change the title, place, remote link, reminder, supporting file and agenda. Voting continues, and the calendar entry stays hidden until it is approved again. The date, time, meeting type and audience are locked, and the meeting cannot be cancelled, until the vote is closed and locked or voided. The edit form says when this applies.

Public events require active visitor access. Restricted calendars require `meetings.view` for the corresponding role. Approved owners and representatives receive it with their home. To include a tenant or occupant, grant it on their approved home. Each download checks that audience again. An optional portal reminder is sent once per revision to eligible calendar grantees. Use Announcements for separately approved email notices.

Check in attendees and record disclosures, recusals and resolutions. Check-in here has no voting effect. A voting registrar checks in properties under Voting, and those people appear in this attendance list. Approval releases the minutes and resolutions to the calendar audience. Keep private details out of those fields. Certified votes of the meeting appear on its record, in the packet and on the calendar for people who may see them. The number of homes represented counts each home once, whether it attended or took part in a vote. Only organizers and reviewers can see the attendance and disclosure registers. Download the event as ICS or print the packet as PDF. Supporting files retain their separate document permissions.

**Calendar** shows a month or, as **Agenda**, the next three months: meetings, tasks with a deadline, the due dates of invoices and bills, closings of homes, and the expected ends of office terms. Terms that end at the same moment are one line. A closing has the date given in the closing request, or the one [the board recorded](CLOSINGS.md#closings-the-board-records), and shows to whoever may see that request. Once closed it moves to the day it closed. Each of them follows the rule of its own screen. Whoever keeps the books sees one line for all invoices due on a day, and a homeowner sees the invoices of their own home. Every date opens its record.

Use `checklists.manage` to start an annual cycle, assign offices, set due dates and reassign work during vacancies. Meeting organizers with this grant can also assign follow-ups. Dates start empty. Give an office `checklists.work` so its current holders can record progress, notes and evidence while working in that office. Updates stay attached to the task through a handover.

## Announcements

Use `announcements.manage` for drafting and `announcements.publish` for release or withdrawal. Choose a time window, urgency, audience and optional property section. A private announcement is shown to people with a current approved relationship. Only approved public notices and meetings are available to visitors. The meeting selector binds a notice to that schedule revision. For restricted meetings, select Meeting audience and leave the property section blank. It goes to the portal only. Only current calendar readers can see that portal notice.

Whoever releases the announcement picks the channels: **Portal**, or **Public site** for a public one, **Email** and **Post**, in any combination. Nothing has to be turned on or recorded first. The channels are kept with the announcement. The application supplies no deadlines and does not determine whether a release satisfies a legal notice requirement.

Email and post need `announcements.send` beside `announcements.publish`. Email comes from a connected [shared mailbox](SHARED-MAIL.md) for which the releasing person holds the view and send grants, so that answers arrive there, or from the association address that invoices and account mail use. A scheduled job checks recipients and grants again before sending individually.

- Each person makes [one choice](guide/properties.md#email-or-post) for official notices and news together. A link in each message ends all of it. Only current owners, occupants and representatives of an active home are recipients.
- Email requires that choice for the current contact details. It carries over when a contact detail is corrected, and ends when the email address is removed. A refusal never ends by itself. Somebody who chose no email, who was not asked yet or whose address bounces gets a letter if **Post** is picked. Without it, whoever did not choose email is skipped, and a bounced or missing address is listed as held. With **Post** alone everybody gets a letter. **Print letters** makes one PDF with a letter for each person who is still to get one. Inspect the delivery log with `announcements.send` and association-wide `properties.view` to see addresses and record posted letters.
- Correct failed contacts or grants before retrying. Check uncertain outcomes in the mailbox. Automatic replay is disabled after a handoff, including interrupted or ambiguous delivery.

## Mailings that go out by themselves

**Announcements, Mailings** has two rules, and both are off until somebody sets a day.

| Mailing | Goes out | On paper | By email |
|---|---|---|---|
| Meeting notice | A number of days before each annual meeting, and before other meetings with **Send the notice to owners** | A postcard, 6 × 4.25 or 9 × 6 inches, front and back | The same facts and text |
| Annual update | On a day of the year, or a number of days before the annual meeting | A US Letter with the chosen statements: balance sheet, income and expenses, budget against actual, cash flows, reserve fund activity, and what owners owe in total by age. Without a budget or a reserve fund, its page is left out | The text, with the letter and statements as one PDF |

The background worker looks every hour, and days are those of the association's time zone. When the day comes, it releases an official announcement to all owners, sends the emails, and makes one PDF in the order of the homes. It tells the people chosen in the rule, or else everybody with `announcements.send`, to print and mail the PDF and to record the day. Nobody approves a single mailing.

- **By post to** decides whether every home gets paper, or only owners who do not get the email. An owner's own choice decides about email. Owners of one home at the same address share one piece. Homes without an owner on record are listed.
- **Text to check this many days before** tells the same people that the text is there to change. If nobody changes it, it goes as it is. Left empty, there is no such message. The text can be changed at any time until the day.
- **Ask again to print after days** repeats the request until somebody records the mailing, for a meeting notice until the meeting is over.
- **Address, inches from the left** and **from the top** move the address block for a window envelope or a pre-printed card. Left empty, it stands at the usual place.
- **Send now** sends before the day, and **Skip** leaves one out. Both ask for a reason. Each mailing goes out once: once for a meeting, and once a year for the annual update.
- A day that was over when the rule was set is not made up for. The page shows such a mailing, and **Send now** sends it.
- Only an approved meeting gets a notice. One that is approved after its day gets it at once. When the day, time or place changes after the notice, the page offers **Send corrected notice**. It withdraws the first one. A canceled meeting is shown there, and owners are not told by themselves.
- The postcard does not show the link of an online meeting. It says that the link is in the account.

Setting a rule needs `announcements.publish` and `announcements.send`, and with statements also `accounting.view`. The rule keeps working after the person who set it has left. Every mailing is under **Sent** like any other announcement, with the result for each person in its delivery log. The mail limit under **Settings** covers these emails too, and the page counts what it held.
