# Documents

A library that keeps every version and shows each one only to the people it was released to.

## Who can do what

| Task | Who |
|---|---|
| Upload files | Anybody signed in. New files are private to the uploader. |
| Add a version | The person who uploaded the document |
| Approve and publish | The person who uploaded it, with `documents · publish` |
| Read a release | The audience it was released to. Board, committee and officer releases need `documents · view`. |
| Export the page index | `documents · export` |

## Publish a document

![The document library: each file with its versions, preview and download, and the audience it was approved and published to](../images/documents.png)

1. Open **Documents**, choose the files, a category and an optional folder and dates, then press **Upload**.
2. To revise a file, open **Versions** and add a new version. Uploading the same name on the main list makes a second document.
3. Use **Approve version** and choose the audience: public, member, board, committee, officer or one individual.
4. Press **Publish to** that audience. Approval and publication are two steps.
5. **Withdraw** takes a release back.

A new draft leaves the published version in place.

## Find things

Search by name, folder or category. **Published records checklist** shows which categories have a current release. **Only due reminders** lists documents whose reminder date has come.

## Limits

- 16 MiB per file.
- The screens offer no way to hand a document to another account. Only the uploader can revise or publish it, also after they leave office.
- Public releases show on **Public records** only while [visitor access](../first-setup.md#6-open-the-public-site) is on.
- Member releases need a [per-property grant](../first-setup.md#7-add-homes-and-invite-residents) as well as an approved home.
- Publishing a file does not open the mail, property or journal record it came from.

More detail: [Document access](../ARCHITECTURE.md#document-access).
