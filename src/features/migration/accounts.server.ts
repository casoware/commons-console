import { asc } from "drizzle-orm";
import { ledgerAccounts } from "#/db/schema";
import { accountKinds, changeSchema } from "../accounting/setup";
import { fingerprint } from "../billing/context.server";
import { type Batch, type Context, empty, permission } from "./batch.server";
import { choose, columnsOf, key, normalize, readField } from "./cells";
import { audit, check, widest } from "./files.server";
import type { Outcome } from "./history-model";

// Usual ranges for a suggested code when the source has none.
const ranges: Record<keyof typeof accountKinds, number> = {
	asset: 1000,
	liability: 2000,
	equity: 3000,
	income: 4000,
	expense: 5000,
};
type Kind = keyof typeof ranges;

export async function accounts(c: Context): Promise<Batch> {
	const { tx, a, options, data, created } = c;
	const { plan } = options;
	check(plan.type === "accounts");
	const gate = permission(a, ["accounting.view", "accounting.correct"]);
	const existing = await tx
		.select()
		.from(ledgerAccounts)
		.where(gate)
		.orderBy(asc(ledgerAccounts.code));
	const sheet = data[plan.sheet]?.data;
	const { mapping } = plan;
	check(
		sheet?.[plan.header] &&
			Object.values(mapping).every((from) =>
				columnsOf(from).every((i) => i < widest(sheet)),
			),
		"Check the header and selected columns.",
	);
	const lines = sheet.slice(plan.header + 1).flatMap((cells, i) => {
		if (!cells.some((x) => x.trim())) return [];
		const read = (field: keyof typeof mapping) =>
			normalize(readField(cells, mapping[field]));
		return [
			{
				number: i + plan.header + 2,
				name: read("name"),
				code: read("code").toUpperCase(),
				type: read("kind"),
				parent: read("parent"),
			},
		];
	});
	check(lines.length, "No data rows.");
	const exceptions = new Map((plan.rows ?? []).map((r) => [r.row, r]));
	const headings = new Set(lines.map((l) => key(l.parent)).filter(Boolean));
	const codes = new Set(existing.map((r) => r.code));
	for (const line of lines) if (line.code) codes.add(line.code);
	const names = new Set(existing.map((r) => key(r.name)));
	const used = new Set<string>();
	const rows: Outcome[] = [];
	const blockers: string[] = [];
	const chart: { code: string; name: string; kind: Kind }[] = [];
	const totals = empty();
	for (const line of lines) {
		const exception = exceptions.get(line.number);
		const outcome: Outcome = {
			row: line.number,
			label: line.name || "(no name)",
			outcome: "",
			notes: [],
			issues: [],
		};
		rows.push(outcome);
		if (exception && "skip" in exception) {
			outcome.outcome = `Left out · ${exception.skip}`;
			totals.skipped++;
			continue;
		}
		if (headings.has(key(line.name))) {
			outcome.outcome = "Left out · Heading for other accounts";
			totals.skipped++;
			continue;
		}
		if (names.has(key(line.name))) {
			outcome.outcome = "Left out · Already in the chart";
			totals.skipped++;
			continue;
		}
		const kind = choose("account", line.type) as Kind | null;
		if (!kind) outcome.issues.push(`Choose an account type for "${line.type}"`);
		let { code } = line;
		if (!code && kind) {
			let next = ranges[kind];
			while (codes.has(String(next))) next += 10;
			code = String(next);
			codes.add(code);
			outcome.notes.push("Suggested code");
		}
		const parsed = changeSchema.safeParse({
			operation: "account",
			code,
			name: line.name,
			kind: kind ?? "asset",
		});
		if (kind && !parsed.success)
			outcome.issues.push("Check the account code and name");
		if (code && (used.has(code) || existing.some((r) => r.code === code)))
			outcome.issues.push(`Code ${code} is already in use`);
		used.add(code);
		names.add(key(line.name));
		if (kind) {
			chart.push({ code, name: line.name, kind });
			outcome.outcome = `Adds ${code} · ${accountKinds[kind]}`;
			totals.counts[kind] = (totals.counts[kind] ?? 0) + 1;
		}
		blockers.push(
			...outcome.issues.map((issue) => `Row ${line.number}: ${issue}`),
		);
	}
	totals.rows = lines.length - totals.skipped;
	if (!totals.rows) blockers.push("Every row is left out.");
	async function write() {
		for (const row of chart) {
			const [saved] = await tx
				.insert(ledgerAccounts)
				.values(row)
				.returning({ id: ledgerAccounts.id });
			created.accounts.push(saved.id);
			await audit(tx, a, "account", saved.id, "account");
		}
	}
	return {
		totals,
		rows,
		blockers,
		write,
		financial: false,
		signature: fingerprint({ chart, existing }),
	};
}
