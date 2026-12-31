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

No approval grant applies until an administrator enables it in **Vendors → Authority**. Set a maximum per obligation or explicitly select no amount limit. Choose whether preparers may review and register conflicted reviewers. A current delegate exercises the same grant and limit while the underlying term and delegation are active. A claimant cannot review their own reimbursement.

Configure an open fiscal period, fund, expense account, payables control mapping and bank register in Accounting. Add a vendor with its service categories and responsible office. Keep tax details, payment instructions and remittance information in the restricted record. Protect the application secret used to encrypt those fields.

## From evidence to settlement

1. In **Payables**, draft a bill or expense. For a named claimant, use **Reimbursements**. Attach a private upload or select a received email. A linked email remains in its original mailbox and requires current mailbox read access. Upload a separate invoice if authorized reviewers need access to that file.
2. Confirm the vendor, expense account, fund, service date and amount. Submit for review. A returned draft keeps earlier evidence when a new file is added.
3. Review the original evidence and duplicate warnings. Compare possible matches by reference, amount or shared evidence. Explain any decision to proceed with a possible duplicate. Approval posts the expense and liability in the same transaction.
4. Use **Apply vendor credit** on an open bill to draft an offset for review. An approved credit uses the original fund and accounts. It reduces the balance without moving cash.
5. Record a completed check or external payment with its reference, bank account, payment date and accounting date. The application records partial or full settlement against the original control account. Match the bank line in Accounting.

Retire a vendor to remove it from new intake. Existing records, references, payments and balances remain available.
