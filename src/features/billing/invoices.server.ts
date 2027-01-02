import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import {
	correspondence,
	documentVersions,
	ledgerAccounts,
	properties,
} from "#/db/schema";
import { under } from "#/features/access/access-sql.server";
import { postEntry, reverseEntry } from "#/features/accounting/journal.server";
import { zoneOf } from "#/features/properties/access.server";
import {
	type Poster as Actor,
	permittedFor as can,
} from "../accounting/poster.server";
import { attachable } from "../documents/publications.server";
import { pending } from "../payments/authorization.server";
import { dropLateCharge } from "../payments/late.server";
import { shortAddress } from "../properties/address";
import { captureLogo, savedLogo } from "./branding.server";
import {
	authorize,
	balances,
	fingerprint,
	hash,
	lockBilling,
	logChange,
	numberOf,
	policy,
	recipient,
	roster,
	type Tx,
} from "./context.server";
import {
	type Change,
	type Draft,
	itemCents,
	type Run,
	type RunPreview,
	reminderChoices,
	requireBilling,
	splitInstallments,
	total,
} from "./model";
import { invoicePdf, originals } from "./paper.server";
import { assessmentRuns, billingPolicies, invoices } from "./schema";

export async function savePolicy(
	tx: Tx,
	actor: Actor,
	input: Extract<Change, { action: "policy" }>,
) {
	actor = under(actor, "accounting.correct");
	const allowed = authorize(actor, "correct");
	await lockBilling(tx, allowed);
	const current = await policy(tx, allowed);
	requireBilling(
		(current?.revision ?? 0) === input.revision,
		"Settings changed. Refresh before saving.",
	);
	const result =
		await tx.execute(sql`insert into ${billingPolicies} (revision,settings,actor_id,office_id)
 select ${input.revision + 1},${JSON.stringify(input.policy)}::jsonb,${actor.userId},${actor.officeId ?? null} where ${allowed}`);
	requireBilling(result.rowCount);
	await logChange(
		tx,
		actor,
		"billing",
		String(input.revision + 1),
		"configure",
	);
}
async function setup(tx: Tx, allowed: SQL<boolean>) {
	const settings = await lockBilling(tx, allowed);
	const current = await policy(tx, allowed);
	requireBilling(
		settings.name && settings.remit && current,
		"Confirm association branding, remittance and billing settings first.",
	);
	return {
		policy: current.settings,
		association: settings.name,
		remittance: settings.remit,
		logoDigest: await captureLogo(tx, allowed, settings.logoKey),
	};
}

async function validateLines(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	draft: Draft,
) {
	const ids = [...new Set(draft.items.map((item) => item.accountId))];
	const accounts = await tx
		.select({ id: ledgerAccounts.id })
		.from(ledgerAccounts)
		.where(
			and(
				allowed,
				draft.items.some((item) => item.kind === "penalty")
					? can(actor, "accounting.approve")
					: undefined,
				eq(ledgerAccounts.kind, "income"),
				eq(ledgerAccounts.active, true),
				inArray(ledgerAccounts.id, ids),
			),
		);
	requireBilling(
		ids.length === accounts.length,
		"Check income accounts and penalty approval.",
	);
	if (draft.attachmentId) {
		const [attachment] = await tx
			.select({ id: documentVersions.id })
			.from(documentVersions)
			.where(
				and(
					allowed,
					eq(documentVersions.id, draft.attachmentId),
					// A scheduled charge repeats an attachment checked on the first one.
					"sessionId" in actor ? attachable(actor, "invoice") : undefined,
				),
			);
		requireBilling(attachment, "Check access to the attachment.");
	}
}

type RunSource = { id: string; settings: Run; delivery: string };

// The stored form of a draft, with current settings and recipient details.
async function compose(
	tx: Tx,
	actor: Actor,
	allowed: SQL<boolean>,
	config: Awaited<ReturnType<typeof setup>>,
	draft: Draft,
	run?: RunSource,
) {
	await validateLines(tx, actor, allowed, draft);
	const person = await recipient(tx, allowed, draft.payerId, draft.propertyId);
	let property: string | null = null;
	if (draft.propertyId) {
		const [home] = await tx
			.select()
			.from(properties)
			.where(
				and(
					allowed,
					eq(properties.id, draft.propertyId),
					eq(properties.status, "active"),
				),
			)
			.for("share");
		requireBilling(home, "Select an active property.");
		property = shortAddress(home.streetAddress);
	}
	const snapshot = {
		...config,
		recipient: person,
		property,
		terms: draft.terms ?? config.policy.terms,
		delivery: run?.delivery ?? "Manual",
		reminders: run
			? (reminderChoices[run.settings.reminders] ?? reminderChoices.none)
			: reminderChoices.policy,
		reminderMode: run?.settings.reminders ?? "policy",
	};
	const amount = total(draft.items.map(itemCents));
	const installments = splitInstallments(
		amount,
		draft.issueDate,
		draft.dueDates,
	);
	return { payerId: person.id, snapshot, amount, installments };
}

export async function createDraft(
	tx: Tx,
	actor: Actor,
	id: string,
	draft: Draft,
	run?: RunSource,
) {
	actor = under(actor, "accounting.post");
	const allowed = authorize(actor, "post");
	const config = await setup(tx, allowed);
	const digest = fingerprint(draft);
	const [existing] = await tx
		.select()
		.from(invoices)
		.where(and(allowed, eq(invoices.id, id)));
	if (existing) {
		requireBilling(
			existing.fingerprint === digest,
			"This number already identifies a different draft.",
		);
		return existing;
	}
	const { payerId, snapshot, amount, installments } = await compose(
		tx,
		actor,
		allowed,
		config,
		draft,
		run,
	);
	const result =
		await tx.execute(sql`insert into ${invoices} (id,property_id,payer_id,fund_id,issue_date,items,installments,total_cents,snapshot,attachment_id,actor_id,office_id,run_id,annual_year,fingerprint)
 select ${id},${draft.propertyId ?? null},${payerId},${draft.fundId},${draft.issueDate},${JSON.stringify(draft.items)}::jsonb,${JSON.stringify(installments)}::jsonb,${amount},${JSON.stringify(snapshot)}::jsonb,${draft.attachmentId ?? null},${actor.userId},${actor.officeId ?? null},${run?.id ?? null},${run?.settings.kind === "annual" ? run.settings.year : null},${digest} where ${allowed}
 on conflict do nothing`);
	requireBilling(
		result.rowCount,
		"This property has already been billed for that annual assessment.",
	);
	await logChange(tx, actor, "invoice", id, "draft");
	const [created] = await tx
		.select()
		.from(invoices)
		.where(and(allowed, eq(invoices.id, id)));
	requireBilling(created);
	return created;
}

// Only an unissued individual draft may change, and only the version reviewed.
const unchanged =
	"This draft changed or was issued. Refresh before continuing.";
async function lockDraft(
	tx: Tx,
	allowed: SQL<boolean>,
	id: string,
	revision: string,
) {
	await lockBilling(tx, allowed);
	const [row] = await tx
		.select()
		.from(invoices)
		.where(
			and(
				allowed,
				eq(invoices.id, id),
				eq(invoices.fingerprint, revision),
				editable(),
			),
		)
		.for("update");
	requireBilling(row, unchanged);
	return row;
}
const editable = () =>
	and(
		isNull(invoices.entryId),
		isNull(invoices.issuedAt),
		isNull(invoices.voidEntryId),
		isNull(invoices.runId),
		eq(invoices.imported, false),
	);

export async function editDraft(
	tx: Tx,
	actor: Actor,
	input: Extract<Change, { action: "edit" }>,
) {
	actor = under(actor, "accounting.post");
	const allowed = authorize(actor, "post");
	const before = await lockDraft(tx, allowed, input.id, input.revision);
	const { draft } = input;
	const { payerId, snapshot, amount, installments } = await compose(
		tx,
		actor,
		allowed,
		await setup(tx, allowed),
		draft,
	);
	const [saved] = await tx
		.update(invoices)
		.set({
			propertyId: draft.propertyId ?? null,
			payerId,
			fundId: draft.fundId,
			issueDate: draft.issueDate,
			items: draft.items,
			installments,
			totalCents: amount,
			snapshot,
			attachmentId: draft.attachmentId ?? null,
			fingerprint: fingerprint(draft),
		})
		.where(and(allowed, eq(invoices.id, input.id), editable()))
		.returning({ id: invoices.id });
	requireBilling(saved, unchanged);
	await logChange(tx, actor, "invoice", input.id, "edit", {
		previousCents: before.totalCents,
		totalCents: amount,
	});
}

// Nothing was posted or sent, so the draft is removed. The audit log keeps its
// number, which is not reused.
export async function discardDraft(
	tx: Tx,
	actor: Actor,
	input: Extract<Change, { action: "discard" }>,
) {
	actor = under(actor, "accounting.post");
	const allowed = authorize(actor, "post");
	const row = await lockDraft(tx, allowed, input.id, input.revision);
	const [linked] = await tx
		.select({ id: correspondence.id })
		.from(correspondence)
		.where(and(allowed, eq(correspondence.invoice, input.id)))
		.limit(1);
	requireBilling(
		!linked,
		"This draft has correspondence history, which must be kept. Edit the draft instead.",
	);
	const [gone] = await tx
		.delete(invoices)
		.where(and(allowed, eq(invoices.id, input.id), editable()))
		.returning({ id: invoices.id });
	requireBilling(gone, unchanged);
	await logChange(tx, actor, "invoice", input.id, "discard", {
		number: numberOf(row),
		totalCents: row.totalCents,
	});
}

export async function issueInvoice(
	tx: Tx,
	actor: Actor,
	id: string,
	revision?: string,
) {
	actor = under(actor, "accounting.post");
	const allowed = authorize(actor, "post");
	await lockBilling(tx, allowed);
	const [invoice] = await tx
		.select()
		.from(invoices)
		.where(and(allowed, eq(invoices.id, id)))
		.for("update");
	requireBilling(invoice && !invoice.voidEntryId);
	if (invoice.entryId) return invoice.entryId;
	requireBilling(!revision || invoice.fingerprint === revision, unchanged);
	await validateLines(tx, actor, allowed, {
		items: invoice.items,
		issueDate: invoice.issueDate,
		payerId: invoice.payerId,
		attachmentId: invoice.attachmentId ?? undefined,
		dueDates: invoice.installments.map((r) => r.dueOn),
		fundId: invoice.fundId,
	});
	const issuedAt = new Date();
	const entry = await postEntry(tx, actor, {
		sourceType: "invoice",
		sourceId: id,
		kind: "source",
		currency: "USD",
		accountingDate: invoice.issueDate,
		reference: numberOf(invoice),
		lines: [
			{
				fundId: invoice.fundId,
				propertyId: invoice.propertyId ?? undefined,
				payerId: invoice.payerId,
				purpose: "receivables",
				side: "debit",
				cents: invoice.totalCents,
			},
			...invoice.items.map((item) => ({
				fundId: invoice.fundId,
				accountId: item.accountId,
				side: itemCents(item) > 0 ? ("credit" as const) : ("debit" as const),
				cents: Math.abs(itemCents(item)),
			})),
		],
	});
	const bytes = await invoicePdf(
		invoice,
		issuedAt,
		await zoneOf(tx),
		false,
		await savedLogo(tx, allowed, invoice.snapshot.logoDigest),
	);
	const key = originals.createKey("invoices");
	await originals.putObject(key, bytes);
	const [row] = await tx
		.update(invoices)
		.set({ entryId: entry.id, issuedAt, pdfKey: key, pdfHash: hash(bytes) })
		.where(and(allowed, eq(invoices.id, id), isNull(invoices.entryId)))
		.returning({ id: invoices.id });
	requireBilling(row);
	await logChange(tx, actor, "invoice", id, "issue", { entryId: entry.id });
	return entry.id;
}

export async function voidInvoice(
	tx: Tx,
	actor: Actor,
	input: Extract<Change, { action: "void" }>,
) {
	actor = under(actor, "accounting.correct");
	const allowed = authorize(actor, "correct");
	await lockBilling(tx, allowed);
	const [invoice] = await balances(tx, allowed, [input.id]);
	requireBilling(invoice?.entryId);
	if (invoice.voidEntryId) return;
	const [held] = await tx
		.select({
			held: sql<boolean>`${pending()}>0`,
		})
		.from(invoices)
		.where(and(allowed, eq(invoices.id, input.id)));
	requireBilling(
		held && !held.held,
		"Resolve pending payments before voiding.",
	);
	requireBilling(
		invoice.remaining === invoice.billedCents,
		"Reverse allocations before voiding this invoice.",
	);
	// Its late charges go with it.
	for (const charge of invoice.charges)
		if (!charge.removalId)
			await dropLateCharge(
				tx,
				actor,
				charge,
				input.accountingDate,
				input.reason,
				input.reason,
			);
	const result = await reverseEntry(
		tx,
		actor,
		{
			entryId: invoice.entryId,
			accountingDate: input.accountingDate,
			reference: input.reason,
		},
		"invoice",
	);
	const [row] = await tx
		.update(invoices)
		.set({ voidEntryId: result.id })
		.where(and(allowed, eq(invoices.id, input.id)))
		.returning({ id: invoices.id });
	requireBilling(row);
	await logChange(tx, actor, "invoice", input.id, "void", {
		entryId: result.id,
	});
}

export async function preview(
	tx: Tx,
	actor: Actor,
	run: Run,
): Promise<RunPreview> {
	const allowed = authorize(actor, "post");
	const config = await setup(tx, allowed);
	const homes = await roster(tx, allowed);
	// A later run for the same year covers only the homes still without a bill.
	const billed = new Map(
		run.kind === "annual"
			? (
					await tx
						.select()
						.from(invoices)
						.where(
							and(
								allowed,
								eq(invoices.annualYear, run.year),
								isNull(invoices.voidEntryId),
							),
						)
				).map((row) => [row.propertyId, numberOf(row)])
			: [],
	);
	const rows = homes.map((home) => {
		const delivery =
			run.delivery === "preference"
				? home.postal
					? "postal"
					: home.emailOk
						? "email"
						: "postal"
				: run.delivery;
		const issue = !home.recipient
			? "Missing primary recipient"
			: delivery === "email"
				? !home.emailOk
					? "Email unavailable or not authorized"
					: null
				: !home.postalOk
					? "Postal address unavailable"
					: null;
		const number = billed.get(home.propertyId);
		return {
			propertyId: home.propertyId,
			property: home.property,
			...(number ? { billed: number } : {}),
			skip: number
				? `Already billed for ${run.year}`
				: (run.exclusions[home.propertyId] ?? null),
			recipient: home.recipient,
			delivery,
			issue,
		};
	});
	const count = rows.filter((row) => !row.skip && !row.issue).length;
	return {
		rows,
		count,
		total: total(Array<number>(count).fill(run.amount)),
		fingerprint: fingerprint({ rows, run, config }),
		installments: splitInstallments(run.amount, run.issueDate, run.dueDates),
	};
}

export async function saveRun(tx: Tx, actor: Actor, id: string, run: Run) {
	actor = under(actor, "accounting.post");
	const allowed = authorize(actor, "post");
	const snapshot = await preview(tx, actor, run);
	const result =
		await tx.execute(sql`insert into ${assessmentRuns} (id,settings,preview,actor_id,office_id)
 select ${id},${JSON.stringify(run)}::jsonb,${JSON.stringify(snapshot)}::jsonb,${actor.userId},${actor.officeId ?? null} where ${allowed} on conflict do nothing`);
	if (!result.rowCount) {
		const [current] = await tx
			.select()
			.from(assessmentRuns)
			.where(and(allowed, eq(assessmentRuns.id, id)));
		requireBilling(
			current?.preview.fingerprint === snapshot.fingerprint,
			"Save a new preview after changes.",
		);
		return;
	}
	await logChange(tx, actor, "assessment", id, "save");
}

export async function issueRun(
	tx: Tx,
	actor: Actor,
	id: string,
	digest: string,
) {
	actor = under(actor, "accounting.post");
	const allowed = authorize(actor, "post");
	await lockBilling(tx, allowed);
	const [run] = await tx
		.select()
		.from(assessmentRuns)
		.where(and(allowed, eq(assessmentRuns.id, id)))
		.for("update");
	requireBilling(run && run.preview.fingerprint === digest);
	if (run.issuedAt) return;
	const input = run.settings;
	const latest = await preview(tx, actor, input);
	requireBilling(
		latest.fingerprint === digest,
		"Roster or billing settings changed. Save a fresh preview.",
	);
	requireBilling(
		latest.count && !latest.rows.some((row) => !row.skip && row.issue),
		"Resolve or explicitly skip each exception before issue.",
	);
	for (const row of latest.rows) {
		if (row.skip || !row.recipient) continue;
		const draft = await createDraft(
			tx,
			actor,
			randomUUID(),
			{
				propertyId: row.propertyId,
				payerId: row.recipient.id,
				issueDate: input.issueDate,
				dueDates: input.dueDates,
				fundId: input.fundId,
				items: [
					{
						kind: input.kind,
						description: input.description,
						quantity: 1000,
						unitCents: input.amount,
						accountId: input.accountId,
					},
				],
			},
			{ id, settings: input, delivery: row.delivery },
		);
		await issueInvoice(tx, actor, draft.id);
	}
	const [issued] = await tx
		.update(assessmentRuns)
		.set({ issuedAt: new Date() })
		.where(and(allowed, eq(assessmentRuns.id, id)))
		.returning({ id: assessmentRuns.id });
	requireBilling(issued);
	await logChange(tx, actor, "assessment", id, "issue", {
		count: latest.count,
	});
}
