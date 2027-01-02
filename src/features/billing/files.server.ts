import { fileDelivery } from "@formless63/file-delivery";
import {
	and,
	eq,
	getTableColumns,
	inArray,
	isNotNull,
	isNull,
	or,
	sql,
} from "drizzle-orm";
import { z } from "zod";
import { db } from "#/db";
import { association, journalEntries } from "#/db/schema";
import { type Actor, requireActor } from "#/features/access/access.server";
import { formatAmount } from "#/features/accounting/journal";
import {
	ownsProfile,
	today,
	zoneOf,
} from "#/features/properties/access.server";
import {
	askedFor,
	recordOf,
	referenceFor,
} from "#/features/references/references.server";
import { renderPdf, renderPdfPack } from "#/lib/pdf.server";
import { savedLogo } from "./branding.server";
import {
	appliedTo,
	authorize,
	balances,
	hash,
	paymentTotal,
} from "./context.server";
import { cyclePdf } from "./cycle.server";
import { undelivered } from "./delivery.server";
import { isPayment, kindLabel, ownLabel, requireBilling, total } from "./model";
import {
	currentPaper,
	invoicePaper,
	invoicePdf,
	originals,
} from "./paper.server";
import { homeBilling, homeInvoice } from "./read.server";
import { allocations, deposits, invoices, receipts } from "./schema";

// What each paper is about: the record that its address names.
const about = {
	invoice: "INV",
	current: "INV",
	receipt: "PAY",
	deposit: "DEP",
	statement: "HOME",
	pack: "RUN",
	paper: "RUN",
	cycle: "CYC",
	// The open invoices of several homes, as they stand today.
	open: "HOME",
} as const;
type Type = keyof typeof about;
const access = (actor: Actor) => authorize(actor, "export");

export async function billingPdf(
	actor: Actor,
	{
		type,
		id,
		home,
		homes = [],
	}: { type: Type; id: string; home?: string; homes?: string[] },
) {
	if (type === "cycle") return cyclePdf(actor, id, home);
	const staff = access(actor);
	if (type === "invoice") {
		const select = () =>
			db
				.select()
				.from(invoices)
				.where(
					and(
						eq(invoices.id, id),
						or(
							staff,
							and(isNull(invoices.entryId), authorize(actor, "post")),
							and(
								isNotNull(invoices.entryId),
								homeInvoice(actor),
								ownsProfile(actor, invoices.payerId),
							),
						),
					),
				);
		const [row] = await select();
		requireBilling(row);
		if (!row.entryId)
			return invoicePdf(
				row,
				new Date(),
				await zoneOf(db),
				true,
				await savedLogo(
					db,
					sql<boolean>`(${staff} or ${authorize(actor, "post")})`,
					row.snapshot.logoDigest,
				),
			);
		requireBilling(row.pdfKey);
		const { body, contentLength } = await originals.getObject(row.pdfKey);
		try {
			const chunks: Buffer[] = [];
			for await (const part of body) chunks.push(part);
			const bytes = Buffer.concat(chunks);
			requireBilling(
				bytes.length === contentLength &&
					hash(bytes) === row.pdfHash &&
					(await select()).length,
			);
			return bytes;
		} finally {
			body.destroy();
		}
	}
	return db.transaction(
		async (tx) => {
			const zone = await zoneOf(tx);
			if (type === "receipt") {
				const permitted = or(
					staff,
					and(
						homeBilling(
							actor,
							receipts.propertyId,
							receipts.receivedOn,
							receipts.createdAt,
						),
						ownsProfile(actor, receipts.payerId),
					),
				);
				const [row] = await tx
					.select({
						...getTableColumns(receipts),
						postedOn: journalEntries.accountingDate,
					})
					.from(receipts)
					.innerJoin(journalEntries, eq(journalEntries.id, receipts.entryId))
					.where(and(permitted, eq(receipts.id, id)));
				requireBilling(row && permitted);
				const lines = await appliedTo(tx, permitted, id);
				return renderPdf(
					{
						title: !isPayment(row.kind)
							? "Credit"
							: row.reversalId
								? "Reversed receipt"
								: "Receipt",
						reference: await referenceFor(tx, id),
						issuedAt: row.createdAt,
						sections: [
							{
								heading: row.payer.name,
								body: `Received ${row.receivedOn}${row.postedOn === row.receivedOn ? "" : `, posted ${row.postedOn}`} · ${kindLabel(row.kind)} · ${row.reference}\n${await paymentTotal(tx, row.id, permitted)} USD`,
							},
							{
								heading: "Allocations",
								body: [
									...lines,
									`Credit change · ${formatAmount(row.creditDelta)}`,
								].join("\n"),
							},
						],
					},
					zone,
				);
			}
			if (type === "deposit") {
				const [batch] = await tx
					.select()
					.from(deposits)
					.where(and(staff, eq(deposits.id, id)));
				requireBilling(batch);
				const checks = await tx
					.select()
					.from(receipts)
					.where(
						and(
							staff,
							batch.reversedReceipts
								? inArray(receipts.id, batch.reversedReceipts)
								: eq(receipts.depositId, id),
						),
					);
				return renderPdf(
					{
						title: batch.reversalId
							? "Reversed deposit batch"
							: "Deposit batch",
						reference: batch.reference,
						issuedAt: batch.createdAt,
						sections: [
							{
								heading: `${batch.depositedOn} · ${formatAmount(batch.totalCents)}`,
								body: checks
									.map(
										(row) =>
											`${row.receivedOn} · ${kindLabel(row.kind)} · ${row.payer.name} · ${row.reference} · ${formatAmount(row.amount)}${row.returnId ? " · Returned" : ""}`,
									)
									.join("\n"),
							},
						],
					},
					zone,
				);
			}
			if (type === "current" || type === "open") {
				const visible = sql<boolean>`(${staff} or ${homeInvoice(actor)}) and ${invoices.entryId} is not null and ${invoices.voidEntryId} is null`;
				const these =
					type === "current"
						? eq(invoices.id, id)
						: and(staff, inArray(invoices.propertyId, homes));
				const rows = (
					await balances(tx, sql<boolean>`${visible} and ${these}`)
				).filter((row) => type === "current" || row.remaining > 0);
				requireBilling(rows.length);
				const settled = await tx
					.select({
						invoiceId: allocations.invoiceId,
						on: receipts.receivedOn,
						kind: receipts.kind,
						cents: sql<number>`-sum(${allocations.cents})`.mapWith(Number),
					})
					.from(allocations)
					.innerJoin(receipts, eq(receipts.id, allocations.receiptId))
					.innerJoin(invoices, eq(invoices.id, allocations.invoiceId))
					.where(and(visible, these, isNull(receipts.reversalId)))
					.groupBy(allocations.invoiceId, receipts.id)
					.orderBy(receipts.receivedOn, receipts.createdAt);
				const [now] = await tx
					.select({ today: sql<string>`${today}::text` })
					.from(association);
				const logos = new Map<string | undefined, Buffer | undefined>();
				for (const digest of new Set(rows.map((r) => r.snapshot.logoDigest)))
					logos.set(
						digest,
						await savedLogo(
							tx,
							sql<boolean>`(${staff} or exists(select 1 from ${invoices} where ${these} and ${homeInvoice(actor)}))`,
							digest,
						),
					);
				// By home, and the oldest invoice of a home first.
				const order = (row: (typeof rows)[number]) =>
					homes.indexOf(row.propertyId ?? "");
				return renderPdfPack(
					rows
						.sort((a, b) => order(a) - order(b) || a.number - b.number)
						.map((row) =>
							currentPaper(
								row,
								settled
									.filter((one) => one.invoiceId === row.id)
									.map(({ on, kind, cents }) => ({
										on,
										cents,
										label: ownLabel(kind),
									})),
								now.today,
								logos.get(row.snapshot.logoDigest),
							),
						),
					zone,
				);
			}
			const pack = type === "pack" || type === "paper";
			const scoped = pack
				? sql<boolean>`${staff} and ${invoices.runId}=${id}`
				: sql<boolean>`(${staff} or ${homeInvoice(actor)}) and ${invoices.propertyId}=${id}`;
			// The paper pack holds only the homes an email did not or cannot reach.
			const unsent =
				type === "paper"
					? (await undelivered(tx, scoped))
							.filter((row) => row.method === "postal")
							.map((row) => row.id)
					: undefined;
			const rows = (await balances(tx, scoped, unsent)).filter(
				(row) => row.entryId && !row.voidEntryId,
			);
			requireBilling(rows.length);
			if (pack) {
				const logos = new Map<string, Buffer>();
				for (const digest of new Set(rows.map((r) => r.snapshot.logoDigest))) {
					const logo = await savedLogo(tx, staff, digest);
					if (logo && digest) logos.set(digest, logo);
				}
				return renderPdfPack(
					rows.map((row) =>
						invoicePaper(
							row,
							row.issuedAt ?? row.createdAt,
							false,
							logos.get(row.snapshot.logoDigest ?? ""),
						),
					),
					zone,
				);
			}
			return renderPdf(
				{
					title: "Property statement",
					reference: rows[0].snapshot.property ?? (await referenceFor(tx, id)),
					issuedAt: new Date(),
					sections: [
						...rows.map((row) => ({
							heading: `${row.displayNumber} · ${row.issueDate}`,
							body: [
								`Original ${formatAmount(row.totalCents)}`,
								...row.charges
									.filter((charge) => !charge.removalId)
									.map(
										(charge) =>
											`Late charge ${charge.day} ${formatAmount(charge.cents)}`,
									),
								`Applied ${formatAmount(row.billedCents - row.remaining)}`,
								`Balance ${formatAmount(row.remaining)}`,
							].join(" · "),
						})),
						{
							heading: "Outstanding",
							body: formatAmount(total(rows.map((row) => row.remaining))),
						},
					],
				},
				zone,
			);
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}
export async function downloadBilling({ request }: { request: Request }) {
	const headers = {
		"Cache-Control": "private, no-store",
		"X-Content-Type-Options": "nosniff",
	};
	try {
		const actor = await requireActor(request.headers);
		const type = z
			.enum(Object.keys(about) as [Type, ...Type[]])
			.parse(new URL(request.url).searchParams.get("type"));
		const query = new URL(request.url).searchParams;
		// Several homes stand in the address one after the other.
		const named = type === "open" ? (query.get("ref") ?? "").split(",") : [];
		const homes = await Promise.all(
			named.slice(0, 500).map((one) => recordOf(db, one, "HOME")),
		);
		const id = named.length
			? homes[0]
			: await askedFor(db, request, about[type]);
		const home = query.get("home");
		const bytes = await billingPdf(actor, {
			type,
			id,
			homes,
			home: home ? await recordOf(db, home, "HOME") : undefined,
		});
		return new Response(Buffer.from(bytes), {
			headers: {
				...headers,
				...fileDelivery({
					contentType: "application/pdf",
					filename:
						type === "open"
							? "open-invoices.pdf"
							: `${type}-${await referenceFor(db, id)}.pdf`,
				}).headers,
			},
		});
	} catch {
		return new Response(null, { status: 404, headers });
	}
}
