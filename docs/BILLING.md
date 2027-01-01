# Billing

Use association settings to confirm the display name and remittance address. In **Billing → Settings**, set the invoice title, number prefix, terms, payment instructions, partial installment rule and allocation order. The numbering sequence is shared. Prefix changes affect new drafts. Set up active funds, income accounts, open periods and posting mappings in **Accounting** before issuing.

An accounting view grant opens the billing workspace. Posting, correcting, sending, approving penalty lines and exporting records require separate grants. A bill-to record in Properties can represent an individual, trust or entity without a login. Billing a contact does not grant access to a home.

## Invoices and assessments

- In **New draft**, select a recipient and optionally a property. Enter positive rates. Credits and discounts subtract. Quantities accept three decimal places. Each line rounds to cents, with exact ties away from zero. Include the authority for an approved penalty. Attachments refer to specific document versions and retain their own access controls.
- Save the numbered draft. Review the PDF, then issue it from **Invoices**. Issuing posts the receivable once and preserves the original PDF with its recipient, branding, terms and remittance instructions. A void creates a linked reversal. Reverse existing allocations first.
- In **Assessments**, enter the approved charge and expected active property count. Review every exception, supply a reason for skipped homes, and resolve missing recipients. Multiple installment dates must be ascending. Any remaining cents go to the earliest installments. Each included property receives one invoice per run regardless of co-owner count. An annual assessment cannot be issued twice for the same property and year.
- Saving a preview sends nothing. Issuing requires reviewing the count, exceptions and total. Changed roster or billing details require a fresh preview. Choose **No follow-up reminders** to exclude the run from collection reminders, **Manual reminders only** for individual officer follow-up or **Manual and adopted collection reminders** to also permit automatic notices when the applicable collections rule provides an interval. A prior free-text reminder note conveys no authority. Initial delivery and explicit resends remain separate.

## Payments and delivery

Use **Payments** to record the payer, date and reference. Select invoices in the same property and fund. The allocation policy applies across open installments. Excess stays with the payer, property and fund as unapplied credit. Refund entries record an external refund already made. They do not move money at a bank. Give the reason and offset for a credit memo, adjustment or write-off.

In **Deposits**, select checks, cash or external receipts and the receiving register. Each receipt can enter one batch. Print the batch from its record. Returning a deposited check reverses the receipt and offsets the bank movement. Apply or reverse related credit activity in the correct order first.

Email requires the current recipient address, current authority and recorded email permission. Each explicit send is a separate attempt. Check for actual delivery before resending an uncertain attempt. Email contains billing details and the signed-in resident link. The original PDF is available through authenticated access. For paper delivery, print the record or assessment pack and separately record the mailing date.

In **My homes**, approved owners and representatives can review obligations for their current homes and request payment instructions against the current balance. Original invoice and receipt PDFs require the applicable recipient’s approved access. A new buyer cannot access a former owner’s statements through a prior relationship.

## Direct Stripe payments

Configure the merchant secret, account ID, webhook signing secret and mode in the installation. Use a direct account and snapshot webhook version `2026-12-16.endive` at `/api/stripe`. Subscribe to Checkout completion, expiration and asynchronous outcomes, PaymentIntent status, charge updates, refunds, disputes, and payout changes including reconciliation completion. Enable the required methods on the merchant account. See [Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment), [ACH debits](https://docs.stripe.com/payments/ach-direct-debit) and [payout reconciliation](https://docs.stripe.com/api/balance_transactions/list).

Map receivables, unapplied payments, processor clearing and processor fees. An officer with accounting view, posting, correction and approval permissions enables methods in **Billing → Processor**. Keep the send grant current for email. The processor rechecks the configuring officer’s authority. After turnover, review the settings and save them under the incoming officer. Confirm merchant mode before enabling methods. A new settings revision pauses prior automatic debits.

- Leave fee recovery off without authority and current verified pricing for every instrument in the selected method, including debit and eligible wallets for cards. Recovery is a fixed amount plus basis points on the invoice payment, rounded to cents and capped. Expired verification disables recovery. The actual processor fee comes from balance transactions.
- Owners pay in **My homes**. Checkout reserves the invoice amount across co-owners. Stripe determines wallet availability. A return to the application cannot settle an invoice. Check pending amounts before accepting paper payments. Confirmed excess stays unapplied.
- Review attempts and verified events in **Processor**. Refresh status after resolving a missing grant, mapping or closed period. Never repeat an uncertain payment. A checkout dispatch can reuse its exact provider key for 23 hours. Investigate an ambiguous automatic debit or older dispatch directly with the merchant. Do not create a replacement charge.
- Provider returns and disputes use linked corrections. For a partial refund or reinstatement combining an assessment and a recovered payer fee, open **Processor**. Review the pending movement against the merchant record and enter both portions in whole cents, including any zero. Their sum must equal the adjustment. Give the evidence reference and confirm the split. This records an existing adjustment and never requests a new refund. Posting, correction and approval grants are required. Unallocated adjustments block collection reminders, penalties and matching of that movement. After posting, check the linked receipt and clearing balance. A credit already applied elsewhere requires review. Automatic payouts must reconcile to every linked balance transaction and one exact bank deposit. Unknown adjustments and mismatches stay unmatched. Investigate failed payouts after a bank match separately.

## Resident balances

Choose **My homes** in your personal account. Select a property by lot and street address to see its balance, earliest unpaid installment, check instructions and statement. The outstanding total includes payments still processing. Wait for those payments to clear before paying that portion again. Confirm the property before continuing to online checkout.

Approved co-owners see the same household obligation. Each person sees only their own receipts and the original invoices addressed to them. Switching properties clears any payment form in progress. Use **Forms and submission status** to follow requests and **Profile and notification settings** to review delivery preferences.

## Schedules and collections

**Collections** shows installment aging by issue period and property. The settlement percentage includes all applied receipts and credits. Invoice rules take precedence over a single charge type and then the association default. A disabled override blocks the broader rule. Aging, reminders, escalation and late charges count from the due date on the invoice, or on each installment. Grace days are added to that date for late charges only. The days until a late charge invoice is due apply to the new penalty invoice.

Record a reason for waivers, plans and disputes. Pending payments and active exceptions exclude follow-up and penalties. Review the proposed charge before approving each new penalty invoice. Grace must elapse first. A recurring fee requires an explicit repeat interval. Record the actual date for paper follow-up. Review email history before resending.

Recurring invoices copy an individual invoice on the selected schedule, without authorizing payment. Separately, enabling autopay requires an authority reference. Owners can authorize remaining installments of a specific invoice when paying the first unpaid installment. They choose a limit, notice period and end date and can cancel from the same screen. Autopay requires a fee-free checkout, current ownership, an unchanged authorization, an accepted advance email and the same open amount on the due date. Missed or changed installments require review.


## Invoice logo

Use a non-interlaced PNG up to 256 KiB and 2,048 pixels in each dimension. Use 8-bit channels or a 1, 2, 4 or 8-bit indexed palette. The application validates dimensions, data lengths and checksums before embedding the image. Drafts keep the logo selected at creation. Later changes affect new drafts only. Individual originals and printed assessment packs retain their earlier branding. Include the private file directory when backing up the database.
