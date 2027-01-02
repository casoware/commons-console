# Vendors and payables

Start with **Offices and access**. Assign actions to a person or to an office with a current term. Review delegates separately.

| Task | Required grants |
| --- | --- |
| Open the directory | `vendors.view` |
| Create, edit, retire or restore | Directory access and `vendors.correct` |
| Open tax, payment and remittance fields | Directory access and `vendors.private`. Changes also require `vendors.correct` |
| Configure approval limits and conflicts | Directory access and `access.manage` |
| View payables and uploaded evidence | Directory access, `payables.view` and `accounting.view` |
| Draft, edit or submit for review | Payable access and `payables.draft` |
| Review, reject or request details | Payable access and an enabled `accounting.approve` grant within its limit |
| Approve and post | The same. The posting follows from the approval and needs no `accounting.post` |
| Record a completed bank payment | Payable access, `payables.pay` and `accounting.post` |
| Record an expense with its payment | All of the three rows above, with a limit that allows approving one’s own bills |
| Void a posted payment, bill or credit | Payable access and `accounting.correct` |

No payable approval grant applies until a superuser enables it in **Vendors → Authority**. Set a maximum per obligation or explicitly select no amount limit. Whoever entered a bill cannot approve it unless this is allowed there. It compares people, so a second office does not help. Register conflicted reviewers under **Conflicts**. Somebody who holds the right through several offices decides under one whose limit covers the bill. Limits are not added up. A current delegate exercises the same grant and limit while the underlying term and delegation are active. A claimant cannot review their own reimbursement.

Set up a fund, expense account, the account for bills under **Automatic posting** and a bank account in Accounting. Add a vendor with its service categories and responsible office. Keep tax details, payment instructions and remittance information in the restricted record. Protect the application secret used to encrypt those fields.

## From evidence to settlement

1. In **Payables**, draft a bill or expense. For a named claimant, use **Reimbursements**. Attach a private upload or select a received email. A linked email remains in its original mailbox and requires current mailbox read access. Upload a separate invoice if authorized reviewers need access to that file.
2. Confirm the vendor, expense account, fund, service date and amount. Submit for review. A returned draft keeps earlier evidence when a new file is added.
3. Review the original evidence and duplicate warnings. A likely duplicate has the same payee and the same invoice number, or the same amount and service date. Explain any decision to proceed with one. A similar record is only noted: the same amount within two weeks, or shared evidence. A regular bill of the same amount each month gets no warning. Approval posts the expense and liability in the same transaction.
4. Use **Apply vendor credit** on an open bill to draft an offset for review. An approved credit uses the original fund and accounts. It reduces the balance without moving cash.
5. Record a completed check or external payment with its reference, bank account, payment date and accounting date. A check number alone is stored as “Check 1042”, which is how its bank line is found. The application records partial or full settlement against the original control account. Match the bank line in Accounting.

## Paid on the spot

**Check or payment** records what was paid already. It fills in the account, fund, memo and bank account from the last bill and payment of the vendor, and the number after the highest check written lately from that bank account. An open bill of the vendor is paid by it. Otherwise it records an expense, its approval and its payment in one transaction, each with its own right, history and entry. The approval limit, conflicts and the rule about one’s own bills apply as they do for any bill, and a refusal records nothing. A receipt is optional. A likely duplicate has to be confirmed as another payment. The same form sent twice records once. The payment date is the service and accounting date, so a date in a closed period needs the longer way.

## Correct a posted record

Posted entries never change. A void posts a linked reversal and keeps the original record with the date, person and reason. It requires `accounting.correct`, which drafting, paying and approving do not include. Someone with a registered conflict with the vendor, or the claimant of a reimbursement, cannot void it. A corrected bill goes through review and approval again.

- **Void payment** covers a wrong amount, a wrong bill or a check that was never issued. The bill owes exactly that amount again. Record the right payment afterward. The same check number can be used again. Voiding does not stop a check or recover money.
- **Void bill** removes the amount still owed and the matching expense. Amounts already paid or credited stay recorded. Void the payments or credits first to remove those too. This is the only way for a fully settled bill. Voiding a payment of a bill that is already void removes its remaining expense and leaves nothing owed.
- **Void credit** returns the credited amount to the balance of the original bill.
- **Enter a corrected bill** on a voided bill starts a draft with the same details. Attach the evidence again.

Choose an accounting date in an open period, on or after the latest activity of the bill. If the original period is closed, use the current one. The reversal records the original date. A payment matched in a completed reconciliation cannot be voided until that reconciliation is reopened. Outside a completed reconciliation, the void removes the cleared date and releases the matched bank line.

A record that was never posted needs no void. Return it, reject it or edit the draft.

Retire a vendor to remove it from new intake. Existing records, references, payments and balances remain available.

## Contracts and services

In **Contracts**, use directory edit access to record each proposal. Reuse the exact project name for competing bids. Compare prices alongside their basis and service scope. Give each new selection round a distinct project name.

Recording a selection requires directory access, `vendors.approve` and no registered conflict with the selected vendor. Save the contract dates, with a note if wanted. An adopted board resolution can be linked to the selection, whether or not the minutes of its meeting are approved. The list offers the board resolutions you can read. A link is optional. Other directory users can see the selection. Meeting details remain subject to meeting access. Selecting a bid closes the project and creates no accounting entry.

**Record a contract** is for one that exists already, without proposals. It requires `vendors.correct`, `vendors.approve` and no registered conflict with the vendor. Give it a name, the amount and its basis, and the dates. What it covers, reminders, a note and a resolution are optional. A signed file is kept as a restricted record of the same dates and requires `vendors.private`.

Record service history with directory edit access. Use restricted records to attach proposals, signed agreements, insurance certificates, coverage details, licenses and tax status. These records and every uploaded file also require `vendors.private`. Choose a previous record to retain its history when replacing it. File downloads recheck access and file integrity.

To enable a reminder, enter both a deadline and an earlier reminder date. Assign the vendor to an officer position with directory access and add restricted access for document reminders. Hourly checks send a generic in-app notification once per applicable deadline to each current verified officeholder while the reminder is due. Unconfigured reminders, expired deadlines, retired vendors, superseded records and vacant positions produce no alerts.

## Activity and obligations

Expand a vendor's activity to review bids, decisions, contract dates, service records, restricted uploads, bills, credits and disbursements. Correspondence has separate access checks. Open a payable to follow the evidence and review history. For payments, open the posted journal entry or bank register and follow the active statement match. Reopening a statement removes its match until completion.

Fiscal-year spend totals use the posted bank credit on vendor payments. Credits applied against a bill reduce the amount owed without creating spend. Reimbursements to individual claimants are separate. A voided payment is subtracted in the fiscal year of its reversal. The totals link to vendor reports for the selected fiscal period with accounting export access. Retiring a vendor preserves this history.
