import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { fileDelivery } from "@formless63/file-delivery";
import { column, findHeader } from "@formless63/messy-table";
import { parse } from "csv-parse/sync";
import { and, eq, sql } from "drizzle-orm";
import { unzipSync, zipSync } from "fflate";
import type { db } from "#/db";
import { association, migrationSources as sources } from "#/db/schema";
import {
	type AuditWriter,
	appendAuditEvent,
	createAuditActor,
	createAuditSubject,
} from "#/integrations/audit-log/audit.server";
import { boundedBody } from "#/integrations/import-export/csv.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { type Actor, can } from "../access/access-sql.server";
import { intake, maxColumns, maxRows, maxSource } from "./input";

export type Database = typeof db;
export class MigrationError extends Error {}
export function check(
	condition: unknown,
	message = "Check access and refresh the source.",
): asserts condition {
	if (!condition) throw new MigrationError(message);
}
export const access = (actor: Actor) =>
	sql<boolean>`(${can(actor, "migration.manage")} and ${can(actor, "properties.view")})`;
export const author = (actor: Actor) => ({
	actorId: actor.userId,
	officeId: actor.officeId ?? null,
});
export const hash = (value: Buffer | string) =>
	createHash("sha256").update(value).digest("hex");
export function audit(
	tx: AuditWriter,
	actor: Actor,
	subject: string,
	id: string,
	action: string,
) {
	return appendAuditEvent(tx, {
		actor: createAuditActor("user", actor.userId),
		subject: createAuditSubject(subject, id),
		action: `migration.${action}`,
		metadata: { officeId: actor.officeId ?? null },
	});
}
export function sourceStore(root?: string) {
	const files = createPrivateFiles(["migration"], root);
	async function stage(database: Database, a: Actor, request: Request) {
		const allowed = access(a);
		const [grant] = await database
			.select({ id: association.singleton })
			.from(association)
			.where(allowed);
		check(grant && request.body);
		const get = (key: string) =>
			decodeURIComponent(request.headers.get(`X-${key}`) ?? "");
		const { label, kind } = intake.parse({
			label: get("Label"),
			kind: get("Kind"),
		});
		const name = get("File-Name").trim();
		check(
			name &&
				name.length <= 240 &&
				!/[\\/\p{Cc}]/u.test(name) &&
				Number(request.headers.get("Content-Length")) <= maxSource,
		);
		const input = Readable.fromWeb(
			request.body as Parameters<typeof Readable.fromWeb>[0],
		);
		const {
			bytes,
			byteCount,
			hash: digest,
		} = await boundedBody(input, maxSource, request.signal);
		check(byteCount);
		if (kind !== "reference") await grids(kind, bytes);
		const storageKey = files.createKey("migration");
		await files.putObject(storageKey, bytes, { signal: request.signal });
		let committed = false;
		try {
			const { body } = await files.getObject(storageKey);
			check(
				(await boundedBody(body, maxSource, request.signal)).hash === digest,
			);
			return await database.transaction(async (tx) => {
				const [current] = await tx
					.select({ id: association.singleton })
					.from(association)
					.where(allowed)
					.for("share");
				check(current);
				const [saved] = await tx
					.insert(sources)
					.values({
						...author(a),
						storageKey,
						name,
						label,
						kind,
						digest,
						bytes: byteCount,
					})
					.onConflictDoNothing()
					.returning({ id: sources.id });
				if (saved) {
					await audit(tx, a, "migration_source", saved.id, "stage");
					committed = true;
					return saved.id;
				}
				const [existing] = await tx
					.select({ id: sources.id })
					.from(sources)
					.where(
						and(allowed, eq(sources.digest, digest), eq(sources.kind, kind)),
					);
				check(existing);
				return existing.id;
			});
		} finally {
			if (!committed) await files.deleteObject(storageKey);
		}
	}
	async function read(
		database: Pick<Database, "select">,
		a: Actor,
		id: string,
	) {
		const find = () =>
			database
				.select()
				.from(sources)
				.where(and(access(a), eq(sources.id, id)));
		const [source] = await find();
		check(source);
		const { body } = await files.getObject(source.storageKey);
		const data = await boundedBody(body, maxSource, AbortSignal.timeout(30000));
		check(
			data.hash === source.digest &&
				data.byteCount === source.bytes &&
				(await find())[0]?.storageKey === source.storageKey,
		);
		return { source, bytes: data.bytes };
	}
	async function download(database: Database, a: Actor, id: string) {
		const { source, bytes } = await read(database, a, id);
		const delivery = fileDelivery({
			contentType: "application/octet-stream",
			filename: source.name,
			download: true,
			inlineTypes: [],
		});
		return new Response(new Uint8Array(bytes), {
			headers: { ...delivery.headers, "Cache-Control": "private, no-store" },
		});
	}
	return { stage, read, download };
}
export const store = sourceStore();

const invalid = "Check the format and size of the selected table.";
const clean = (v: unknown) =>
	v == null ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
function validate(data: string[][]) {
	check(data.length > 0 && data.length <= maxRows, invalid);
	for (const row of data)
		check(
			row.length <= maxColumns &&
				row.every((c) => !c.includes("\0") && c.length <= 4096),
			invalid,
		);
	return data;
}
export async function grids(kind: "csv" | "xlsx" | "reference", bytes: Buffer) {
	if (kind === "reference") return [];
	check(bytes.length <= 4 * 1024 * 1024, invalid);
	if (kind === "csv") {
		const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		let count = 0;
		const data = parse(text, {
			bom: true,
			relax_column_count: true,
			max_record_size: 262144,
			on_record: (record: string[]) => {
				check(++count <= maxRows && record.length <= maxColumns, invalid);
				return record;
			},
		}) as string[][];
		return [{ sheet: "CSV", data: validate(data) }];
	}
	let expanded = 0,
		parts = 0,
		cells = 0;
	const archive = unzipSync(bytes, {
		filter: (part) => {
			expanded += Math.max(part.originalSize, part.size);
			check(
				expanded <= maxSource &&
					++parts <= 384 &&
					!part.name.split("/").includes("..") &&
					!part.name.startsWith("/"),
				invalid,
			);
			return true;
		},
	});
	// Reject sparse row and column references before the workbook reader builds
	// its rectangular grid. Re-pack only checked bytes for the second parser.
	for (const [name, content] of Object.entries(archive)) {
		if (!name.endsWith(".xml")) continue;
		const xml = new TextDecoder("utf-8", { fatal: true }).decode(content);
		check(!/<!DOCTYPE/i.test(xml), invalid);
		if (!/<(?:\w+:)?worksheet\b/.test(xml)) continue;
		for (const match of xml.matchAll(/\s(?:r|ref)\s*=\s*["']([^"']+)["']/g)) {
			for (const ref of match[1].split(":")) {
				const address = /^([A-Z]{0,2})([0-9]{1,4})$/.exec(ref);
				check(
					address &&
						Number(address[2]) <= maxRows &&
						[...address[1]].reduce(
							(v, c) => 26 * v + c.charCodeAt(0) - 64,
							0,
						) <= maxColumns,
					invalid,
				);
			}
		}
		cells += xml.match(/<(?:\w+:)?c\b/g)?.length ?? 0;
		check(cells <= 200000, invalid);
	}
	const { default: readWorkbook } = await import("read-excel-file/node");
	const sheets = await readWorkbook(
		Buffer.from(zipSync(archive, { level: 0 })),
		{ worker: false, trim: false, parseNumber: (value) => value },
	);
	check(sheets.length > 0 && sheets.length <= 32, invalid);
	return sheets.map(({ data, sheet }) => ({
		sheet,
		data: data.length ? validate(data.map((r) => r.map(clean))) : [],
	}));
}

const guesses: Record<string, string[]> = {
	lot: ["Lot", "Lot ID", "Property ID", "Property", "Parcel", "Unit"],
	street: ["Address", "Street address", "Property address", "Street"],
	name: ["Owner", "Name", "Full name", "Owner name"],
	email: ["Email", "Email address"],
	person: ["Person ID", "Owner ID", "Member ID"],
	source: ["ID", "Source ID", "Row ID"],
	phone: ["Phone", "Telephone"],
	mailing: ["Mailing address"],
	starts: ["Effective date", "Ownership start"],
	amount: ["Balance", "Amount", "Total"],
};
export function suggested(data: string[][]) {
	const table = findHeader(
		data,
		Object.fromEntries(
			Object.entries(guesses).map(([key, names]) => [key, column(names)]),
		),
		{ scanRows: 50, minColumns: 1 },
	);
	return {
		header: table?.row ?? 0,
		mapping: Object.fromEntries(table?.positions ?? []),
	};
}
