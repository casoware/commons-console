import type { accountKinds, bankKinds, fundKinds } from "./setup";

type Account = {
	code: string;
	name: string;
	kind: keyof typeof accountKinds;
	bank?: keyof typeof bankKinds;
};
type Fund = { code: string; name: string; kind: keyof typeof fundKinds };

/** The two funds that most associations keep apart. */
export const starterFunds: Fund[] = [
	{ code: "OP", name: "Operating", kind: "operating" },
	{ code: "RS", name: "Reserve", kind: "reserve" },
];

/** A usual chart of accounts of a homeowners association, to adjust. */
export const starterAccounts: Account[] = [
	{ code: "1000", name: "Operating checking", kind: "asset", bank: "checking" },
	{ code: "1050", name: "Reserve savings", kind: "asset", bank: "savings" },
	{ code: "1100", name: "Undeposited payments", kind: "asset" },
	{ code: "1200", name: "Assessments receivable", kind: "asset" },
	{ code: "1300", name: "Prepaid expenses", kind: "asset" },
	{ code: "2000", name: "Accounts payable", kind: "liability" },
	{ code: "2100", name: "Assessments paid ahead", kind: "liability" },
	{ code: "3000", name: "Fund balance", kind: "equity" },
	{ code: "4000", name: "Assessments", kind: "income" },
	{ code: "4050", name: "Special assessments", kind: "income" },
	{ code: "4100", name: "Late charges", kind: "income" },
	{ code: "4200", name: "Interest income", kind: "income" },
	{ code: "4900", name: "Other income", kind: "income" },
	{ code: "5000", name: "Management", kind: "expense" },
	{ code: "5100", name: "Landscaping", kind: "expense" },
	{ code: "5150", name: "Snow removal", kind: "expense" },
	{ code: "5200", name: "Repairs and maintenance", kind: "expense" },
	{ code: "5300", name: "Utilities", kind: "expense" },
	{ code: "5400", name: "Insurance", kind: "expense" },
	{ code: "5500", name: "Legal and accounting", kind: "expense" },
	{ code: "5600", name: "Office and postage", kind: "expense" },
	{ code: "5650", name: "Bank fees", kind: "expense" },
	{ code: "5660", name: "Payment processing fees", kind: "expense" },
	{ code: "5700", name: "Taxes and licenses", kind: "expense" },
	{ code: "5900", name: "Other expenses", kind: "expense" },
	{ code: "6000", name: "Reserve projects", kind: "expense" },
];
