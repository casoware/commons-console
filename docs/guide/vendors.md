# Vendors and payables

Who the association hires, what was agreed, and how each bill was approved and paid.

## Who can do what

| Task | Grant |
|---|---|
| Open the directory | `vendors · view` |
| Edit vendors | `vendors · correct` |
| Tax and payment details | `vendors · private` |
| Draft bills | `payables · view`, `payables · draft` and `accounting · view` |
| Approve and post | `payables · view`, `accounting · view` and `accounting · approve`, with a limit that covers the amount |
| Record a payment | `payables · pay` and `accounting · post` |
| Record an expense together with its payment | The grants to draft, to approve and to record a payment |
| Void a posted payment, bill or credit | `accounting · correct` |

Nobody can approve a bill until a superuser sets and enables a limit for their office, or for them, under **Vendors → Authority**. Until then the bill names the office that has none. Approving posts the bill, and needs no right to post.

Whoever entered a bill does not approve it. Under **Authority** a superuser can allow it for an office or a person, if the association decides so. Setting limits needs only the right to administer access, not the right to see vendors: the page then shows offices, people and limits, and no vendor. **Conflicts** lists conflicts of interest. Whoever may correct vendors can record one; an administrator clears it. You cannot review your own reimbursement.

## Record a check or payment

For what is paid already, such as a check you wrote or a card purchase:

1. In **Payables**, press **Check or payment** and pick the payee. The account, fund, memo, bank account and the next check number are filled in as last time.
2. Type the amount and the date. Attach the receipt if you have one.
3. Press **Save and next**, or Enter, for the next one.

If a bill of the payee is open, the form pays that bill. Otherwise it records the expense and its payment together. That takes an approval limit which covers the amount and, under **Authority**, permission to approve what you entered yourself. Without it, enter the bill for approval as below.

## Pay a bill

![Payables: bills with date, payee, number, due date, status and amount](../images/vendor-payables.png)

1. Add the vendor under **Directory**. Retired vendors have their own list.
2. In **Payables**, draft a bill or expense. For money owed to a person, use **Reimbursements**. Attach a file or a received email.
3. Press **Submit for review**, or **Save draft** to go on later.
4. The reviewer checks the evidence and duplicate warnings, then uses **Approve and post** or **Return or reject**.
5. Pay by check or through your bank, then press **Record a payment**.
6. Match the bank line in [Accounting](accounting.md).

A warning marks a likely duplicate: the same payee with the same invoice number, or with the same amount and date. Approving it needs a written reason.

A vendor credit can be applied against an open bill. It moves no cash.

## Fix a mistake

1. Open the bill in **Payables**.
2. For a wrong amount, a wrong bill or a check never issued, use **Void payment** and give the reason. The bill owes that amount again.
3. For a wrong bill, void its payments first if they are wrong too, then use **Void bill**. **Enter a corrected bill** starts a new draft with the same details.

The original stays visible as voided and links to its reversal. If the payment was matched in a completed bank reconciliation, reopen that reconciliation first. If the month is closed, date the void in the current open period.

## Bids, contracts and renewals

For a contract that is in force already, press **Record a contract** under **Contracts**: vendor, what it is for, amount and dates, and the signed file if you have it. It needs no proposal and no resolution, and takes `vendors · correct` and `vendors · approve`. The file also takes `vendors · private`.

To compare first, record competing proposals under the same project name, then **Record board selection** with the contract dates. You can add a note and link an adopted board resolution. Neither is required. Keep service history, agreements, insurance certificates and licenses with the vendor. Give a record a deadline and a reminder date, and assign an office, to get an in-app reminder.

## Limits

- The application does not send payments.
- Selecting a bid posts nothing.
- Retiring a vendor keeps all of its history.

More detail: [Vendors and payables](../VENDORS.md).
