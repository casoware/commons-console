# Documents

Folders with every file of the association. A mark on each folder and document shows who can open it.

## Who can see what

| Mark | Audience | Who opens it |
|---|---|---|
| Lock | **Board** | The board. Every new folder and document starts here. |
| People | **Members** | The board and every member with an approved home |
| Globe | **Public** | Everybody, on the public website too |

A ring around the mark means that a folder or document differs from the folder it is in. The word appears beside the mark in the list and when you point at it in the folders.

The board opens every document. Other rights decide what each person can change:

| Task | Right |
|---|---|
| Read everything on the board | `documents · view` |
| Add files and versions, make, rename and move folders and documents | `documents · correct` |
| Change who can see something, share with a home | `documents · publish` |
| Export the page index | `documents · export` |

Choose **Board member** at the top of the screen first. A committee with one of the last three rights works only with the documents it added. It sees everything else like a member or visitor would.

## Folders

![The library: folders with their audience on the left, the files of the open folder, and who can see the selected document](../images/documents.png)

- **New folder** makes one inside the open folder.
- Click a folder or press Enter to open it. The arrow keys walk through the folders and open or close them. A letter jumps to the next folder that starts with it.
- F2 gives a folder or document another name. Alt with the up or down arrow changes the order of folders.
- **Remove** is in the menu beside **Add files** and works once the folder is empty.

## Add files

Drop files from your computer on a folder or on the list, or choose **Add files**. You can drop several at once. Each one shows its progress, and the reason if it was not added.

New files are open to the board only, also in a Public folder. The page then says that they differ from the folder and offers to open them.

If a document in the folder has the same name, choose **Add as new version** or **Keep both**. Earlier versions stay. A new version is for the board until you open it to those who read the earlier one, which stays open to them meanwhile.

## Move things

Drag documents or folders to another folder. To take several, select one and hold Shift while you select the last, then drag any of them. **Move to…** does the same without a mouse. **Undo** is in the message after the move.

**Moving never changes who can open something.** A Board document stays with the board in a Public folder, and a Public document stays public in a Board folder. The page marks the difference and offers **Review and make Public…** for everything in the folder that fewer people can open.

## Change who can see something

![The confirmation before a folder becomes public, with the number and names of the documents it opens](../images/documents-audience.png)

1. Select a document and choose **Board**, **Members** or **Public** under **Who can see it**. For a folder, use the choice beside its name.
2. For a folder, decide whether what is in it changes too. Only folders and documents that have the same audience as the folder do. Anything set apart stays as it is.
3. Read how many documents this opens, and to whom, then confirm.

Nothing opens without this confirmation. If something changed since you looked, you see the new numbers first. The audit history records the person, the office and each document.

Narrowing works at once. A saved link stops working for those who lost access.

## Share with one home

![A Board document that one home can also open](../images/documents-share.png)

Use this for a violation letter or a payment plan. Select a Board document, choose **Share with a home** and pick the address.

The approved people of that home find it under **Documents**, **Shared with my home**. Nobody else does, and they do not see the folder it is in. **Stop sharing** ends it at once. It also ends when the sale of the home is recorded, and for a person whose approval ends. A newer version is shared only when you say so.

## What members and visitors see

Members see the Public and Members folders. Visitors see the Public folders under **Public records** and the public documents on the website. Folders with nothing for them do not appear, and no number tells that there is more.

An address names the folders and the document, such as `/records/policies/collection-policy.pdf`. After you move or rename something, the old address leads to the new one for everybody who can still open it.

## Dates, reminders and lists

Select a document and open **Kind of record, dates and reminder** to set its kind, when it starts and ends and when to remind you. Members and visitors can open a version only between its dates.

- **Open to others** lists everything that is not for the board only.
- **Reminders due** lists documents whose reminder date has come.
- **Checklist** shows which kinds of record have a current document open to somebody.

## Evidence for a record

Add the file where you work on the record: a property record, journal entry, bank reconciliation, invoice, proxy, logged call or letter, checklist update or account recovery. It opens for people who can see that record. It does not appear in the library, and no document right opens it. **Earlier evidence**, for a superuser, lets a kind of evidence from before this rule follow its records.

## After the upgrade

Your documents are in folders made from the kind and the folder name that each one had. Nothing new opened for visitors. Members can now also open Public documents while visitor access is off. A folder has the widest audience among its documents, and the others in it keep theirs.

- The board opens every document now, including those that one office or one person kept.
- Releases to all officers, one committee or one person keep working. Select the document to withdraw one. You cannot make new ones.
- Old links open the same document.

An installation without documents starts with six folders for the board. Rename or remove them as you like.

## Limits

- 16 MiB per file, and folders up to 12 deep. You can drop files, not folders.
- Dragging needs a mouse. On a phone use **Add files** and **Move to…**.
- Public documents show to visitors only while [visitor access](../first-setup.md#6-open-the-public-site) is on.
- Members need an [approved home](../first-setup.md#7-add-homes-and-invite-residents).
- There is no audience for one committee or one officer.
- To use a library document as evidence, open it to somebody first, or add the file to the record instead.
- Opening a file does not open the mail, property or journal record it came from.

More detail: [Document access](../ARCHITECTURE.md#document-access).
