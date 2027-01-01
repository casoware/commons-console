# Documents

A library that keeps every version and shows each one only to the people it was released to.

## Who can do what

Documents belong to an office, not to the person who uploaded them. Act for your offices, not for your personal account, under **Acting as** first.

| Task | Who |
|---|---|
| Upload files, add a version | An office with `documents · correct` |
| Approve, publish and withdraw | An office with `documents · publish` |
| Withdraw another office's public or member release in an emergency | Any office with `documents · publish`, with a reason |
| Open drafts and earlier versions | An office with either of these rights |
| Read a release | The audience it was released to. Board, committee and officer releases need `documents · view`. |
| Export the page index | `documents · export` |
| Move a document to another office | An administrator with `access · manage` |

An office works with the documents it keeps and the shared ones. Board members and administrators with a personal grant work with the shared ones.

When somebody ends a term, the former holder can no longer open drafts or add versions. The successor continues where they stopped.

## Publish a document

![The document library: each file with its versions, preview and download, and the audience it was approved and published to](../images/documents.png)

1. Open **Documents**, choose the files, a category and an optional folder and dates.
2. Under **Kept by**, leave your own office, pick another one, or choose **Every office that manages documents**. Only that office can open the files until you release them. Press **Upload**.
3. To revise a file, open **Versions** and add a new version. Uploading the same name on the main list makes a second document.
4. Use **Approve version** and choose who can open it: the public, members, the board, all officers, one officer, all committees, one committee or one person.
5. Press **Publish**. Approval and publication are two steps.
6. **Withdraw** takes a release back.

Each document says in words who can open it, which office keeps it and who added it. A new draft leaves the published version in place.

## Withdraw another office's release in an emergency

Open **Withdraw another office's release**, find the file, give the reason and press **Withdraw**. This works for releases to the public and to members. It gives no access to the other office's drafts, and only that office can publish the file again. It sees who withdrew the release and why.

## Move documents to another office

As administrator, acting as yourself, open **Which office keeps each document**. Documents that nobody in office can manage now come first. Select them, choose the office and press **Move**. The list shows names only. The audit log records every move.

Do this when an office is retired or loses its document rights.

## Evidence for a record

Add the file where you work on the record: a property record, journal entry, bank reconciliation, invoice, proxy, logged call or letter, checklist update or account recovery. It opens for people who can see that record. It does not appear in the library, and managing documents does not open it.

## After the upgrade

Files from before offices kept documents stay with the person who uploaded them until an administrator moves them. Under **Which office keeps each document**, choose **Only the person who uploaded it** to list them. **Earlier evidence** lets a kind of evidence follow its records.

## Find things

Search by name, folder or category. **Published records checklist** shows which categories have a current release. **Only due reminders** lists documents whose reminder date has come.

## Limits

- 16 MiB per file.
- One office cannot open, revise or publish another office's documents. Share the document when you upload it, or ask an administrator to move it.
- Public releases show on **Public records** only while [visitor access](../first-setup.md#6-open-the-public-site) is on.
- Member releases need an [approved home](../first-setup.md#7-add-homes-and-invite-residents).
- An unreleased library document cannot be chosen as evidence. Add the file to the record instead.
- A documents export leaves evidence out.
- Publishing a file does not open the mail, property or journal record it came from.

More detail: [Document access](../ARCHITECTURE.md#document-access).
