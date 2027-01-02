# Billing and payments

Assessments, single invoices, receipts, bank deposits and follow-up. Everything issued or received posts to the [journal](accounting.md).

## Who can do what

Opening **Billing** needs `accounting · view`. Posting, correcting, sending, approving penalty lines and exporting each need their own grant.

## Prepare once

1. In **Accounting**, set up funds, income accounts and automatic posting.
2. In **Billing → Settings**, set the invoice title, number prefix, terms, payment instructions, the partial installment rule and the allocation order.

## See who owes what

![Receivables of a sample association: what is owed, past due and collected, charts by month, what needs attention, the ages and a list of homes](../images/receivables.png)

**Billing** opens on **Receivables**. Press a figure or an age to see its homes. Open a home in the list for its invoices, late charges and payments, and record a payment right there. Choose several homes to send a reminder or print what they owe. If somebody was reminded today or yesterday, also automatically, you are asked before they get another one.

To look up one invoice by its number, press **All invoices**. [What the figures count](../BILLING.md#receivables).

## Issue an assessment

![A saved assessment preview: 23 homes included, 1 skipped or unresolved, the total, and each recipient with delivery method or reason for exclusion](../images/assessment-preview.png)

1. Open **Assessments** and press **New assessment**. Choose annual or special, the amount per property, the delivery method and the reminder policy.
2. Enter how many active properties you expect.
3. Press **Save and preview**. Nothing is sent yet.
4. Review the exceptions, give a reason for each skipped home and check the total.
5. Press **Issue**.
6. Back in **Assessments**, use **Send all unsent** on the run. It shows how many invoices go by email and how many need paper. Print the paper ones from there and record the date you mailed them.

Missed a home? Press **Bill missed properties** on the issued run. Homes already billed for that year are left out.

For one invoice, press **New draft** under **Drafts**, save it, review the PDF and issue it. You can edit or discard a draft until you issue it. To undo an issued invoice, reverse its payments first, then void it. The original PDF is kept. Under **All invoices**, **Show voided** brings them back into the list.

## Take money

- **Payments**: record a check as soon as you get it, with the payer, the day it was received, the method, the reference and the invoices it pays. If you enter it late, use the day it came: that day decides whether it was on time. The posted date is for the books and fills itself in. Anything left over stays as unapplied credit.
- **Deposits**: see which checks still wait for the bank and for how long, and group checks and cash into the deposit you take to the bank. If a card or ACH service paid out less than the payments, enter what it kept as the processing fee. The payments stay whole and the register gets what reached the bank.
- **Processor**: set up and monitor online payments through Stripe, if you use them.

## Let it run by itself

![The Cycles page: the next reminders and statements with the number of homes, amounts and how each goes out, and the list of what went out](../images/billing-cycles.png)

1. In **Billing → Settings**, under **Statements and due date reminders**, choose the day for statements and how many days before a due date to remind.
2. Look at **Cycles**. It shows who will get what, before anything goes out.
3. On each day, emails go out and late charges are added without you. If some homes get paper, you are told when the print pack is ready.
4. Print the pack, mail it, and press **Record as mailed**.

Leave a setting empty and that part does not happen. **Run now** and **Skip** are for exceptions.

Residents follow the link in the statement to **My homes** and pay everything they owe at once, late charge included. They can leave out a line.

[What goes out and when](../BILLING.md#statements-and-reminders-by-themselves).

## Follow up

**Receivables** shows which homes are behind and by how long. **Collections** has every invoice by installment. You can set a rule for reminders and late charges, record exceptions, payment plans and disputes, and schedule recurring invoices. Once the rule is set, late charges are added by themselves, one for each late installment, or one each month if you choose that. Each is a dated line on the late invoice, and no other invoice is made. Aging and late charges count from the due date on the invoice, plus any grace days for late charges. Reminders state the balance still open.

A payment that came in time takes its late charge away when you record it. If the board made a mistake or waives a charge, press **Remove this late charge** on it. The line stays on the invoice, struck through, with the reason. [How late charges work](../BILLING.md#late-charges).

## Limits

- One annual assessment per property and year.
- Email goes only to people with recorded permission. For paper, print the pack and record the mailing date.
- A refund entry records a refund you already made.
- Online payments need your own Stripe account and a webhook. A redirect back from checkout does not settle an invoice.

More detail: [Billing](../BILLING.md).
