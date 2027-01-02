# Website and forms

The public website of the association, and the forms people use to ask for things.

## Who can do what

| Task | Grant |
|---|---|
| Edit the website | `site · publish` |
| Build forms | `forms · manage` |
| Read submissions assigned to you | `forms · review` |
| Decide, assign, export | `forms · decide`, `forms · assign`, `forms · export` |

Visitors see nothing until the role **visitor** has [**site · view**](../first-setup.md#6-open-the-public-site).

## The public pages

![The public home page: the menu with Sign in, a drawing of the neighborhood, and a welcome with the buttons Sign in and New here](../images/public-home.png)

| Page | Address | Shows at first |
|---|---|---|
| Home | `/` | A welcome, the next two meetings, the latest news and where to go next |
| About the community | `/about` | How the association works, and your FAQ |
| News | `/news` | Public announcements and news posts |
| Events and meetings | `/events` | Public meetings, with agenda, calendar file and approved minutes |
| Documents | `/documents` | Public documents, by folder |
| Buying and selling | `/resale` | The closing request, new owner registration, closing information and budgets |
| Contact | `/contact` | The contact forms, the mailing address and your board contacts |

Every page works before anybody edits it. The standard text states nothing about your association, so replace it with your own.

The lists fill themselves. Publish an [announcement](meetings-voting.md), a meeting, a [document](documents.md) or a form for the public, and it appears. Nothing else can appear: a list holds only what a visitor may already open.

## Edit a page

![The website editor: the choice of the page, its state with Preview, Save draft and Publish, and the title, introduction and picture of the home page](../images/website-editor.png)

1. Open **Website → Pages** and choose the page at the top.
2. Change the title, the introduction, the picture and the buttons. Open a section to change it, move it or remove it. **Add a section** lists the kinds there are.
3. Press **Preview** to see the page as a computer and as a phone shows it.
4. Press **Publish**. Or press **Save draft** and go on later. Visitors keep the published page until then.

A button goes to a page, a form, sign-in, the document search or another website. When the form closes or the page is turned off, the button goes away by itself.

For a photo, choose **Photo** and upload a JPEG or PNG. The application makes it smaller and removes what the camera wrote into the file, such as the place. Write what the photo shows, for people who cannot see it. Visitors can open a photo only while a published page shows it.

### Go back to an earlier version

Open **Versions** below the page and press **Put this version back**. The earlier text is published again, and the one you replaced stays in the list.

## Menu and footer

**Menu and footer** turns pages on and off, names them and puts them in order. A page that is off has no address either. Home always comes first. The mailing address and email in the footer come from **Settings**. The email stays hidden until you turn it on.

**Community name**, under **Header**, is a short name such as *Maple Hollow* for the header, the sign-in screen, the browser tab and the subject and last line of email from the application. Publish it like the rest of the menu. Left empty, they show the **Display name** from **Settings**. The website footer and invoices always use the **Display name**.

## Posts and alerts

News, FAQ, board contacts, closing information and urgent alerts are posts. The pages list them.

1. Under **Posts and alerts** press **New post** and choose the section.
2. Press **Save draft**.
3. Look at the preview of the post and press **Mark reviewed**.
4. Press **Publish version**.

Set **Opens** and **Closes** to schedule a post. An urgent alert needs **Closes**, and shows at the top of every public page until then. To change a post, use **Edit as new draft**. Earlier versions stay in the history.

## Coming from an earlier version

The one public page of earlier versions becomes the home page when you update. Its text is kept and published. A home entry that was waiting becomes the draft of the home page. All other entries are under **Posts and alerts**. Old sign-in links and bookmarks still work.

## Publish a form

1. Open **Forms**. Under **Form editor** press **New form**. **Start from** fills it with one of these: contact the board, new owner registration, contact correction, electronic notice preference, closing information, property modification, complaint, service issue, reimbursement, board nomination, volunteer interest or advisory survey.
2. Choose the audience, the fields and an optional [fee](../CLOSINGS.md).
3. Under **Route to**, choose who works the submissions:

    | Route | Who sees them | Who gets an email |
    |---|---|---|
    | **Everyone who may review submissions** | Everybody who holds `forms · review` at that moment | All of them |
    | An office | Whoever holds the office at that moment, with `forms · review` from it | All of them |
    | A person | That person | The ones you select |
    | An inbox | Everybody who holds `forms · review` and can read the inbox | The ones you select |
    | **Unassigned queue** | Only those who assign submissions, without the answers | Nobody |

    The screen names the people it means now. A right is checked again for each message, and the message holds no answers.
4. Save, review and publish, as for a post.

## Work the submissions

When several people see a submission, the first to press **I will handle this** is shown on it, so that two people do not do the same work. Somebody else can take it over, and **Hand it back** clears the name. It limits nobody.

**Assigned to me** lists what you handle, and **State** above the submissions narrows them.

Under **Submissions**, assign each one with a due date if you want to, then approve, deny or ask for information. The person gets an email receipt and can follow the status. The receipt and the submission show the same reference, such as `REQ-K7Q42`, to ask about it. The link for somebody without an account lasts 24 hours and shows that one submission.

## Submissions to check

Some submissions look as if a robot sent them. They wait in **Forms** under **Set aside**, each with the reason. Nobody was told about them and the sender got no receipt.

- **Release** makes it an ordinary submission. The sender gets the receipt and the reviewers get their message now.
- **Discard** removes it and its files for good.

The reviewer of the form can read the answers. Somebody who assigns submissions sees only the form and the reason, and can release or discard it too. What nobody decides about is removed after 30 days. [What the forms do with a suspected robot](open-to-internet.md#what-the-forms-do-with-a-suspected-robot) lists the reasons.

## Limits

- Uploads are PDF, JPEG or PNG, 8 MiB each and 16 MiB per submission.
- One form takes 200 submissions in 24 hours from people who did not sign in. It then asks them to come back. A superuser can [change this](settings.md#request-limits).
- At most 100 submissions to check can wait for one form.
- A survey is not a vote.
- Assigning a submission gives nobody account or property access.

More detail: [Website and forms](../ARCHITECTURE.md#website-and-forms).
