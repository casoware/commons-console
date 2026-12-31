# Vendors and payables

Start with **Offices and access**. Assign actions to a person or to an office with a current term. Review dated delegates separately.

| Task | Required grants |
| --- | --- |
| Open the directory | `vendors.view` |
| Create, edit, retire or restore | Directory access and `vendors.correct` |
| Open tax, payment and remittance fields | Directory access and `vendors.private`. Changes also require `vendors.correct` |
| Configure approval limits and conflicts | Directory access and `access.manage` |
| View payables and uploaded evidence | Directory access, `payables.view` and `accounting.view` |
| Draft, edit or submit for review | Payable access and `payables.draft` |
| Review, reject or request details | Payable access and an enabled `accounting.approve` grant within its limit |
| Approve and post | Review authority and `accounting.post` |
| Record a completed bank payment | Payable access, `payables.pay` and `accounting.post` |

No payable approval grant applies until an administrator enables it in **Vendors → Authority**. Set a maximum per obligation or explicitly select no amount limit. Choose whether preparers may review and register conflicted reviewers. A current delegate exercises the same grant and limit while the underlying term and delegation are active. A claimant cannot review their own reimbursement.

Configure an open fiscal period, fund, expense account, payables control mapping and bank register in Accounting. Add a vendor with its service categories and responsible office. Keep tax details, payment instructions and remittance information in the restricted record. Protect the application secret used to encrypt those fields.

## From evidence to settlement

1. In **Payables**, draft a bill or expense. For a named claimant, use **Reimbursements**. Attach a private upload or select a received email. A linked email remains in its original mailbox and requires current mailbox read access. Upload a separate invoice if authorized reviewers need access to that file.
2. Confirm the vendor, expense account, fund, service date and amount. Submit for review. A returned draft keeps earlier evidence when a new file is added.
3. Review the original evidence and duplicate warnings. Compare possible matches by reference, amount or shared evidence. Explain any decision to proceed with a possible duplicate. Approval posts the expense and liability in the same transaction.
4. Use **Apply vendor credit** on an open bill to draft an offset for review. An approved credit uses the original fund and accounts. It reduces the balance without moving cash.
5. Record a completed check or external payment with its reference, bank account, payment date and accounting date. The application records partial or full settlement against the original control account. Match the bank line in Accounting.

Retire a vendor to remove it from new intake. Existing records, references, payments and balances remain available.

## Contracts and services

In **Contracts**, use directory edit access to record each proposal. Reuse the exact project name for competing bids. Compare prices alongside their basis and service scope. Give each new selection round a distinct project name.

Recording a selection requires directory access, `vendors.approve`, no registered conflict with the selected vendor and access to an adopted board resolution in approved minutes. Check the actual resolution against the proposal. Save the selection rationale and contract dates. Other directory users can see the selection. Meeting details remain subject to meeting access. Selecting a bid closes the project and creates no accounting entry.

Record service history with directory edit access. Use restricted records to attach proposals, signed agreements, insurance certificates, coverage details, licenses and tax status. These records and every uploaded file also require `vendors.private`. Choose a previous record to retain its history when replacing it. File downloads recheck access and file integrity.

To enable a reminder, enter both a deadline and an earlier reminder date. Assign the vendor to an officer position with directory access and add restricted access for document reminders. Hourly checks send a generic in-app notification once per applicable deadline to each current verified officeholder while the reminder is due. Unconfigured reminders, expired deadlines, retired vendors, superseded records and vacant positions produce no alerts.

## Activity and obligations

Expand a vendor's activity to review bids, decisions, contract dates, service records, restricted uploads, bills, credits and disbursements. Correspondence has separate access checks. Open a payable to follow the evidence and review history. For payments, open the posted journal entry or bank register and follow the active statement match. Reopening a statement removes its match until completion.

Fiscal-year spend totals use the posted bank credit on vendor payments. Credits applied against a bill reduce the amount owed without creating spend. Reimbursements to individual claimants are separate. The totals link to vendor reports for the selected fiscal period with accounting export access. Retiring a vendor preserves this history.
