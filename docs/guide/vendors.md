# Vendors and payables

Who the association hires, what was agreed, and how each bill was approved and paid.

## Who can do what

| Task | Grant |
|---|---|
| Open the directory | `vendors · view` |
| Edit vendors | `vendors · correct` |
| Tax and payment details | `vendors · private` |
| Draft bills | `payables · view`, `payables · draft` and `accounting · view` |
| Approve and post | `accounting · approve` within an enabled limit, and `accounting · post` |
| Record a payment | `payables · pay` and `accounting · post` |

Nobody can approve a bill until an administrator enables a limit under **Vendors → Authority**. The same place sets conflicts of interest. You cannot review your own reimbursement.

## Pay a bill

![Payables: a draft bill and a returned bill, each with service and due dates, expense account, fund, attachment and history](../images/vendor-payables.png)

1. Add the vendor under **Directory**.
2. In **Payables**, draft a bill or expense. For money owed to a person, use **Reimbursements**. Attach a file or a received email.
3. Press **Submit for review**.
4. The reviewer checks the evidence and duplicate warnings, then uses **Approve and post** or **Return or reject**.
5. Pay by check or through your bank, then use **Record a completed payment**.
6. Match the bank line in [Accounting](accounting.md).

A vendor credit can be applied against an open bill. It moves no cash.

## Bids, contracts and renewals

Under **Contracts**, record competing proposals under the same project name, then **Record board selection** with an adopted resolution from approved minutes. Keep service history, agreements, insurance certificates and licenses with the vendor. Give a record a deadline and a reminder date, and assign an office, to get an in-app reminder.

## Limits

- The application does not send payments.
- Selecting a bid posts nothing.
- Retiring a vendor keeps all of its history.

More detail: [Vendors and payables](../VENDORS.md).
