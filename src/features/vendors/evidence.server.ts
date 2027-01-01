import { createHash } from "node:crypto";
import { buffer } from "node:stream/consumers";
import { fileDelivery } from "@formless63/file-delivery";
import { and, eq, type SQL, sql } from "drizzle-orm";
import {
	vendorRecordFiles as attachments,
	payableEvidence as evidence,
	mailMessages as messages,
	payables,
	vendorRecords,
} from "#/db/schema";
import { createPrivateFiles } from "#/lib/private-files.server";
import { type Actor, can } from "../access/access-sql.server";
import type { Evidence } from "./input";
import {
	author,
	type Database,
	ensure,
	rights,
	type Tx,
} from "./rights.server";

const digest = (bytes: Buffer) =>
	createHash("sha256").update(bytes).digest("hex");
const limit = 4500000;
export const visibleMail = (a: Actor) =>
	and(
		can(a, "mailbox.view", { mailboxId: messages.mailboxId }),
		eq(messages.status, "received"),
	);
export function evidenceStore(root?: string) {
	const files = createPrivateFiles(["payable", "contract"], root);
	async function transaction<T>(
		database: Database,
		fn: (tx: Tx, pending: string[]) => Promise<T>,
	) {
		const pending: string[] = [];
		let committing = false;
		try {
			return await database.transaction(async (tx) => {
				const value = await fn(tx, pending);
				committing = true;
				return value;
			});
		} finally {
			if (!committing)
				await Promise.all(pending.map((key) => files.deleteObject(key)));
		}
	}
	async function add(
		tx: Tx,
		a: Actor,
		payableId: string,
		source: Evidence,
		pending: string[],
	) {
		const { draft } = rights(a);
		const [bill] = await tx
			.select({ id: payables.id })
			.from(payables)
			.where(
				and(draft, eq(payables.id, payableId), eq(payables.state, "draft")),
			);
		ensure(bill);
		const base = { payableId, ...author(a) };
		if (source.kind === "mail") {
			// Messages and their original attachments are retained by reference. Do not
			// copy correspondence into a payable with a different audience.
			const [mail] = await tx
				.select({ id: messages.id })
				.from(messages)
				.where(and(draft, visibleMail(a), eq(messages.id, source.messageId)));
			ensure(mail);
			await tx.insert(evidence).values({ ...base, messageId: mail.id });
			return;
		}
		await tx
			.insert(evidence)
			.values({ ...base, ...(await upload(source, pending, "payable")) });
	}
	async function upload(
		source: { name: string; body: string },
		pending: string[],
		kind: "payable" | "contract",
	) {
		const bytes = Buffer.from(source.body, "base64");
		ensure(
			bytes.length && bytes.length <= limit,
			"Choose a file up to 4.5 MB.",
		);
		const storageKey = files.createKey(kind);
		await files.putObject(storageKey, bytes);
		pending.push(storageKey);
		return {
			storageKey,
			digest: digest(bytes),
			bytes: bytes.length,
			name: source.name.replace(/[\\/]/g, "_"),
		};
	}
	async function attach(
		tx: Tx,
		a: Actor,
		recordId: string,
		file: { name: string; body: string },
		pending: string[],
	) {
		const [item] = await tx
			.select({ id: vendorRecords.id })
			.from(vendorRecords)
			.where(and(rights(a).changePrivate, eq(vendorRecords.id, recordId)));
		ensure(item);
		await tx
			.insert(attachments)
			.values({ recordId, ...(await upload(file, pending, "contract")) });
	}
	async function downloadRecord(database: Database, a: Actor, id: string) {
		return deliver(() =>
			database
				.select()
				.from(attachments)
				.where(and(rights(a).private, eq(attachments.id, id))),
		);
	}
	async function download(database: Database, a: Actor, id: string) {
		const access = rights(a).bills;
		const lookup = () =>
			database
				.select()
				.from(evidence)
				.where(
					and(access, eq(evidence.id, id), sql`${evidence.messageId} is null`),
				);
		return deliver(lookup);
	}
	async function deliver(
		lookup: () => Promise<
			{
				storageKey: string | null;
				name: string | null;
				bytes: number | null;
				digest: string | null;
			}[]
		>,
	) {
		const [row] = await lookup();
		ensure(row?.storageKey && row.name && row.bytes && row.bytes <= limit);
		const { contentLength, body } = await files.getObject(row.storageKey);
		if (contentLength !== row.bytes) {
			body.destroy();
			throw new Error();
		}
		const bytes = await buffer(body);
		ensure(
			digest(bytes) === row.digest &&
				(await lookup())[0]?.storageKey === row.storageKey,
		);
		const delivery = fileDelivery({
			contentType: "application/octet-stream",
			filename: row.name,
			download: true,
			inlineTypes: [],
		});
		return new Response(new Uint8Array(bytes), {
			headers: { ...delivery.headers, "Cache-Control": "private, no-store" },
		});
	}
	return { transaction, add, download, attach, downloadRecord };
}
export const store = evidenceStore();

const window = 14;
const daysApart = (a: string, b: string) =>
	Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
export type Match = { id: string; other: string; likely: boolean; why: string };

// A likely duplicate needs a written reason before approval. A note only points
// the reviewer at a similar record. A regular bill of the same amount is neither.
export async function duplicates(
	tx: Tx,
	a: Actor,
	allowed: SQL<boolean>,
): Promise<Match[]> {
	const rows = await tx
		.select({
			id: payables.id,
			vendor: payables.vendorId,
			claimant: payables.claimantId,
			credit: sql<boolean>`${payables.kind}='credit'`,
			number: payables.invoiceNumber,
			day: payables.serviceDate,
			cents: payables.cents,
		})
		.from(payables)
		.where(and(allowed, sql`${payables.state} not in ('rejected','void')`));
	const keys = await tx
		.select({ id: evidence.payableId, digest: evidence.digest })
		.from(evidence)
		.where(and(allowed, sql`${evidence.storageKey} is not null`));
	const { mailFiles } = await import("#/db/schema");
	const linked = await tx
		.select({
			id: evidence.payableId,
			messageId: messages.id,
			digest: mailFiles.digest,
		})
		.from(evidence)
		.innerJoin(messages, eq(messages.id, evidence.messageId))
		.leftJoin(mailFiles, eq(mailFiles.messageId, messages.id))
		.where(and(allowed, visibleMail(a)));
	const matches = new Map<string, Match>();
	// Checks run from the strongest to the weakest. The first one found wins.
	function match(x: string, y: string, likely: boolean, why: string) {
		for (const [id, other] of [
			[x, y],
			[y, x],
		])
			if (!matches.has(`${id}/${other}`))
				matches.set(`${id}/${other}`, { id, other, likely, why });
	}
	const payees = new Map<string, typeof rows>();
	for (const row of rows) {
		const key = `${row.vendor ?? row.claimant}/${row.credit}`;
		payees.set(key, [...(payees.get(key) ?? []), row]);
	}
	const number = (value: string) => value.trim().toLowerCase();
	for (const group of payees.values())
		for (const [index, x] of group.entries())
			for (const y of group.slice(index + 1))
				if (number(x.number) === number(y.number))
					match(x.id, y.id, true, "the same invoice number");
				else if (x.cents === y.cents && x.day === y.day)
					match(x.id, y.id, true, "the same amount and date");
				else if (x.cents === y.cents && daysApart(x.day, y.day) <= window)
					match(x.id, y.id, false, "the same amount within two weeks");
	const open = new Set(rows.map((r) => r.id));
	const sources = new Map<string, Set<string>>();
	const track = (id: string, key: string) => {
		if (open.has(id))
			sources.set(key, (sources.get(key) ?? new Set<string>()).add(id));
	};
	for (const row of [...linked, ...keys])
		if (row.digest) track(row.id, `file:${row.digest}`);
	for (const row of linked) track(row.id, `mail:${row.messageId}`);
	for (const shared of sources.values())
		for (const x of shared)
			for (const y of shared)
				if (x < y) match(x, y, false, "the same attached evidence");
	return [...matches.values()];
}
