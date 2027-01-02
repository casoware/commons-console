# Billing

Use association settings to confirm the display name and remittance address. In **Billing → Settings**, set the invoice title, number prefix, terms, payment instructions, partial installment rule and allocation order. The numbering sequence is shared. Prefix changes affect drafts saved afterward. Set up active funds, income accounts and automatic posting in **Accounting** before issuing.

An accounting view grant opens the billing workspace. Posting, correcting, sending, approving penalty lines and exporting records require separate grants. A bill-to record in Properties can represent an individual, trust or entity without a login. Billing a contact does not grant access to a home.

## Receivables

**Billing** opens on **Receivables**: what owners owe, and the homes behind each figure. It needs `accounting · view`. Everything on the page is read at the same moment and added up from the same invoice lines. **Owed now** equals the receivable account in the journal. If somebody posted to that account without an invoice, the page says by how much the two differ.

- The figures are what is owed and past due, what was collected of the amounts billed in the period, open late charges, payments waiting for deposit with the age of the oldest, and credits held. Pressing one shows its homes, or the deposits.
- The period, a fiscal year unless you choose otherwise, is for what was billed and collected and for the two charts. All other figures are as of today. Until the first invoice of a fiscal year, the page shows the year before.
- **Needs attention** lists invoices not sent yet, drafts, the oldest balances, payments waiting longest for deposit, credit that could pay something, and invoices on hold. An invoice on hold is disputed, or has an exception from late charges.
- **Aging** counts each installment and late charge from its own due date, like **Collections**. Press an age to see its homes.
- The list has one row for each home. Open a row for its invoices with the installments, late charges, payments and the next late charge. An invoice to somebody without a home has a row under their name. **Due soon** is an installment in the next 30 days with nothing past due.
- Choose several homes, a range with shift, to email a reminder, to record reminders on paper or to print their open invoices as of today. Reminders leave out invoices that are not past due, are on hold or had reminders turned off, and the window says how many. **Reminded** in the list, and **Last reminder** on each invoice, say when the last one went out, by hand or by itself with a billing cycle. Invoices reminded today or yesterday are listed in the window and left out, until you choose **Remind these again**. **Collections** works the same way.

**All invoices**, on the same page, looks up any invoice by number, home or recipient, paid and void ones too.

On the page of a home, **Balance and payments** has the same invoices with what can be done about them, its payments, its credits, the statements and reminders it was sent, and **Record payment** with the home filled in.

## Invoices and assessments

- In **Drafts**, press **New draft** and select a recipient and optionally a property. Enter positive rates. Credits and discounts subtract. Quantities accept three decimal places. Each line rounds to cents, with exact ties away from zero. A line can carry a note, which stays in the records and does not print. Attachments refer to specific document versions and retain their own access controls.
- Save the numbered draft. Review the PDF, then issue it there. **Edit draft** keeps the number and applies the current settings and recipient details. **Discard draft** removes it and leaves a gap in the numbering. The audit log keeps the number. Neither is available after issue. Issuing posts the receivable once and preserves the original PDF with its recipient, branding, terms and remittance instructions. A void creates a linked reversal. Reverse existing allocations first.
- In **Assessments**, press **New assessment** and enter the approved charge and expected active property count. Review every exception, supply a reason for skipped homes, and resolve missing recipients. Multiple installment dates must be ascending. Any remaining cents go to the earliest installments. Each included property receives one invoice per run regardless of co-owner count. An annual assessment cannot be issued twice for the same property and year. A later preview for that year marks the homes already billed and includes only the rest. Use **Bill missed properties** on the issued run to start one with the same details.
- Saving a preview sends nothing. Issuing requires reviewing the count, exceptions and total. Changed roster or billing details require a fresh preview. Choose **No follow-up reminders** to exclude the run from collection reminders, **Manual reminders only** for individual officer follow-up or **Manual and adopted collection reminders** to also permit automatic notices when the applicable collections rule provides an interval. A prior free-text reminder note conveys no authority. Initial delivery and explicit resends remain separate.
- After issue, **Send all unsent** on the run shows how many invoices go by email and how many need paper. Confirm to queue the emails, which the background worker sends. **Receivables** says how many invoices of any kind were not sent yet. Press that to choose some and send them the same way. Invoices already sent, waiting, paid or void are left out, so repeating the action sends nothing twice. An attempt the mail server refused counts as not sent. Print the remaining paper invoices from the run and record their mailing date together.

## Payments and delivery

Record a payment as soon as you have it, also before it goes to the bank. In **Payments**, press **Record payment or correction** and enter the payer, the reference and two dates:

- **Received** is the day the association got it. It can be in the past. It decides what was paid on time: aging, late charges, receipts and the history of the payer use it.
- **Posted** is the accounting date. It is the same day, or the first open day when the books are closed for that one. The ledger and every report that ties to it use it.

Both dates show wherever they differ. **Correct the received date** on a payment changes the first one only, needs the correction grant and keeps the reason in the audit log. The received date cannot be later than the posted one.

Select invoices in the same property and fund. The allocation policy applies across open installments and late charges. Excess stays with the payer, property and fund as unapplied credit. **Late charges in that order** says where late charges come: by their date, which is the default, before assessments, or after the assessments that are due. By date, a payment covers the late installment, then its late charges, then later installments. A late charge added after the payment came in waits for everything else. The receipt shows what went to late charges. Refund entries record an external refund already made. They do not move money at a bank. Give the reason and offset for a credit memo, adjustment or write-off.

Under **Deposits**, the payments not yet deposited are listed with the days they have waited, oldest first. Select checks, cash or external receipts, press **Record deposit** and choose the receiving register. Each receipt can enter one batch. If a payment service kept part of the money, enter it as the processing fee. The batch then debits the bank with what arrived and processor fees with the rest, and credits undeposited funds with the full payments, in one entry. Several funds share the fee by their part of the payments. Map **Processor fees** for each fund first. Print the batch from its record. Apply or reverse related credit activity in the correct order before the corrections below. Both require the correction grant.

- A check the bank sent back: choose **Record as returned by the bank** on the payment or its batch. The deposit stays. The return posts as its own bank withdrawal on the return date, and each invoice the check paid owes that amount again. It appears under **Returned payments** in the treasurer review.
- A batch recorded in error: choose **Reverse this deposit**. The linked reversal takes the whole deposit out of the register and makes its payments undeposited again. They come back selected for a new batch. Clear a check that does not belong before recording it. Bank movements for returned checks in the batch are reversed too, and those payments stay returned. Reopen any completed reconciliation that matched the deposit first. Any other match is released, and the bank line needs a new explanation.
- A deposited payment entered in error: reverse its deposit, then reverse the payment and record both again.

Email requires the current recipient address, current authority and recorded email permission. Each explicit send is a separate attempt. Check for actual delivery before resending an uncertain attempt. A message sent after a payment or credit starts with the current balance and any payment still processing. Email contains billing details and the signed-in resident link. The original PDF is available through authenticated access. For paper delivery, print the record or assessment pack and separately record the mailing date.

In **My homes**, approved owners and representatives can review obligations for their current homes and request payment instructions against the current balance. Original invoice and receipt PDFs require the applicable recipient’s approved access. A new buyer cannot access a former owner’s statements through a prior relationship.

## Direct Stripe payments

Configure the merchant secret, account ID, webhook signing secret and mode in the installation. Use a direct account and snapshot webhook version `2026-12-16.endive` at `/api/stripe`. Subscribe to Checkout completion, expiration and asynchronous outcomes, PaymentIntent status, charge updates, refunds, disputes, and payout changes including reconciliation completion. Enable the required methods on the merchant account. See [Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment), [ACH debits](https://docs.stripe.com/payments/ach-direct-debit) and [payout reconciliation](https://docs.stripe.com/api/balance_transactions/list).

Map receivables, unapplied payments, processor clearing and processor fees. An officer with accounting view, posting, correction and approval permissions enables methods in **Billing → Processor**, under **Checkout and fee settings**. Keep the send grant current for email. The processor rechecks the configuring officer’s authority. After turnover, review the settings and save them under the incoming officer. Confirm merchant mode before enabling methods. A new settings revision pauses prior automatic debits.

- Leave fee recovery off without authority and current verified pricing for every instrument in the selected method, including debit and eligible wallets for cards. Recovery is a fixed amount plus basis points on the invoice payment, rounded to cents and capped. Expired verification disables recovery. The actual processor fee comes from balance transactions.
- Owners pay in **My homes**, one payment for everything their home owes in a fund. What is late, late charges and the next installment of each other invoice are ticked. A line can be left out. On one invoice, what comes after it in the allocation order is left out too. Checkout reserves the amount of each invoice across co-owners. When the payment clears, each invoice gets the amount it was reserved for, under one receipt. A refund or a return gives it back by the allocation order. If an invoice was voided in between, its part becomes credit. Stripe determines wallet availability. A return to the application cannot settle an invoice. Check pending amounts before accepting paper payments. Confirmed excess stays unapplied.
- Review attempts and verified events in **Processor**. Refresh status after resolving a missing grant, mapping or closed period. Never repeat an uncertain payment. A checkout dispatch can reuse its exact provider key for 23 hours. Investigate an ambiguous automatic debit or older dispatch directly with the merchant. Do not create a replacement charge.
- Provider returns and disputes use linked corrections. For a partial refund or reinstatement combining an assessment and a recovered payer fee, open **Processor**. Review the pending movement against the merchant record and enter both portions in whole cents, including any zero. Their sum must equal the adjustment. Give the evidence reference and confirm the split. This records an existing adjustment and never requests a new refund. Posting, correction and approval grants are required. Unallocated adjustments block collection reminders, penalties and matching of that movement. After posting, check the linked receipt and clearing balance. A credit already applied elsewhere requires review. Automatic payouts must reconcile to every linked balance transaction and one exact bank deposit. Unknown adjustments and mismatches stay unmatched. Investigate failed payouts after a bank match separately.

## Resident balances

Choose **My homes**. If you hold an office, choose **Homeowner** at the top of the screen first. Select a property by street address to see its balance, earliest unpaid installment, check instructions and statement. The outstanding total includes payments still processing. Wait for those payments to clear before paying that portion again. Confirm the property before continuing to online checkout.

Approved co-owners see the same household obligation. Each person sees only their own receipts and the original invoices addressed to them. Switching properties clears any payment form in progress. Use **Forms → Submissions** to follow requests and **Profile and notification settings** to review delivery preferences.

## Statements and reminders by themselves

Under **Billing → Settings → Statements and due date reminders**, set what goes out and when. Each setting starts empty, and nothing is sent until you fill it in.

| Setting | Empty |
| --- | --- |
| Statements on a day of the month, or on the days installments are due | No statements |
| Statements to homes that owe something, or to every home | Asked for with the day |
| Reminder this many days before a due date | No reminders |
| Remind by post too | People who chose no email get no reminder |
| Ask again to print after this many days | Asked once |
| Text of the statement and of the reminder | One neutral sentence |
| Who is told to print and mail | Everybody with the grant to send bills |

The background worker looks every hour, and days are those of the association's time zone.

1. Before a due date, each home with that installment open gets one reminder. It is checked again right before it leaves, and not sent if the home paid meanwhile. Invoices with a payment plan, a dispute or another exception are left out.
2. On the day of the statements, late charges that are due by your rule are added first. Then each home gets one statement: the balance of the last one, what was billed and paid since, late charges, the balance now, and how to pay all of it at once.
3. People who chose email get it by email. For everybody else there is one print pack, in the order of the homes. Each address fits the window of a No. 10 envelope when the letter is folded in thirds.
4. The people who print are told, each by their own notification settings. They print, mail, and press **Record as mailed**. Nothing else waits for anybody.

**Billing → Cycles** shows what goes out next and to whom, worked out from the accounts as they are now, and everything that went out. Each home's copy is kept as it was sent. For an exception, press **Run now** or **Skip** and give a reason. What goes out early does not go out again on its day. Days from before you saved the settings are never made up for. If the worker was down, the latest day it missed is made once it runs again.

- A statement covers all funds, and its balance is what the ledger says the home owes, less unapplied credit. Payments appear on the day they were received.
- A statement counts as the last one only if it was emailed or recorded as mailed. Otherwise the next one tells its lines again.
- A statement still waiting when the next is made is replaced and never sent. That includes one that the mail limit holds and a print pack nobody recorded.
- What a former owner owes is not on the new owner's statement. **Cycles** names the amount.
- An email the server refused shows under **Not delivered**, with **Send again**. One with an uncertain outcome is never repeated by itself.
- The settings stay in force after the person who saved them leaves office. The audit log names the system and the revision of the settings.
- Reminders after the due date come from the rule under [Schedules and collections](#schedules-and-collections), if it has an interval. A statement does not stop them.

## Schedules and collections

**Collections** shows installment aging by issue period and property. The settlement percentage includes all applied receipts and credits. Invoice rules take precedence over a single charge type and then the association default. A disabled override blocks the broader rule. Aging, reminders, escalation and late charges count from the due date on the invoice, or on each installment. Grace days are added to that date for late charges only. Choose an earlier day in **As of** to see what was open then, by the day payments were received.

Record a reason for exceptions, plans and disputes. Pending payments and active exceptions exclude follow-up and late charges. Record the actual date for paper follow-up. Review email history before resending. A reminder states the balance still open when it is sent. The history shows whether each one was sent. An automatic reminder the mail server refused is tried again the next day.

### Late charges

Under **Late charges and reminders**, set a fixed amount or a percentage, the grace days and whether it repeats. Nothing is charged until you do. After that the application charges by itself. The background worker checks every hour and adds each charge on the first day after the grace, as a dated line on the invoice that is late. No other invoice is created: the number stays, and the balance grows by the line. The owner owes it at once, sees it with the invoice in **My homes** and pays it with the invoice. Nobody approves single charges.

- Each installment gets one charge, or one for each month or interval that it stays open. Running the check again adds nothing. Several charges on one invoice are separate lines, each with its day.
- Each line has its own entry on its day: receivables against the income account of the rule. The entry of the invoice never changes.
- A late charge is the amount or percentage of your rule. Nothing accrues from day to day, and no charge is made on a late charge.
- A percentage is of what was open at the end of the day before. A payment counts from the day it was received, whenever it was entered.
- **Start on** keeps the past free: nothing is charged for a day before it. It moves to today when you change the grace days or the repetition, unless you choose another day.
- No charge goes to an invoice with an exception, a payment still processing or a dispute, to a former owner, or to an imported balance. A setting includes imported balances, and a [command](MIGRATION-PREVIEWS.md#late-charges-on-imported-balances) brings them under the rule with the late fees of the earlier system.
- The audit log names the system and the revision of the rule. The rule stays in force after the person who set it leaves office.

When you record a payment that was received in time, or correct its date, the charge it rules out is removed in the same step and you are told. If only part of the money came in time, a charge for the rest takes its place.

To take back any other late charge, press **Remove this late charge** in Receivables, in Collections, on the invoice or on the home, and choose the reason. The window shows what will happen first. The entry of the line is reversed, and what was paid on the charge becomes unapplied credit of the same payer, home and fund. A write-off on it is reversed. The line stays on the invoice, struck through, with the day and the reason, which the home can read. That installment gets no other late charge until you record **Charge late fees and remind again** on its invoice. This needs the correction and approval grants.

**Do not charge late fees on this invoice** is for the time before a charge. It does not remove one. Voiding an unpaid invoice takes its late charges with it.

**Original PDF** is the invoice as it was issued. **Invoice as of today**, which residents have too, lists the items, each late charge, payments and credits, and the balance now.

**Repeat an invoice** in Collections copies an individual invoice on the selected schedule, without authorizing payment. Separately, enabling autopay requires an authority reference. Owners can authorize remaining installments of a specific invoice when paying the first unpaid installment, with the late charges on it. A debit takes all that is due on the invoice on that day. They choose a limit, notice period and end date and can cancel from the same screen. Autopay requires a fee-free checkout, current ownership, an unchanged authorization, an accepted advance email and the same open amount on the due date. Missed or changed installments require review.


## Invoice logo

Use a non-interlaced PNG up to 256 KiB and 2,048 pixels in each dimension. Use 8-bit channels or a 1, 2, 4 or 8-bit indexed palette. The application validates dimensions, data lengths and checksums before embedding the image. Drafts keep the logo from when they were last saved. Later changes affect drafts saved afterward. Individual originals and printed assessment packs retain their earlier branding. Include the private file directory when backing up the database.
