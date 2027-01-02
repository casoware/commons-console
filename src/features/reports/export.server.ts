import { fileDelivery } from "@formless63/file-delivery";
import { stringify } from "csv-stringify/sync";
import { and } from "drizzle-orm";
import { z } from "zod";
import { db } from "#/db";
import { association } from "#/db/schema";
import { recordOf } from "#/features/references/references.server";
import { spreadsheetSafe } from "#/integrations/import-export/csv.server";
import { can, requireActor } from "../access/access.server";
import { zonedFormat } from "../access/time";
import { requireBilling } from "../billing/model";
import { packet } from "./close.server";
import { type Statement, sheetOf, statementRequest } from "./statement";
import { statementPdf } from "./statement-pdf.server";
import { buildStatement } from "./statements.server";

// An amount below zero starts like a formula. It stays a number all the same,
// or a spreadsheet leaves it out of its sums.
const safe = (cell: string) =>
	/^-\d+\.\d\d$/.test(cell) ? cell : spreadsheetSafe(cell);
/** One statement as a sheet. Several stand under each other, with their names. */
export function statementCsv(statements: readonly Statement[]) {
	const sheets = statements.map((statement) => {
		const { header, rows } = sheetOf(statement);
		// Who opens the file later has to see it there too.
		const old = statement.outdated ? [[statement.outdated]] : [];
		return { title: statement.title, rows: [header, ...rows, ...old] };
	});
	const width = Math.max(
		...sheets.flatMap(({ rows }) => rows.map((row) => row.length)),
	);
	const rows = sheets.flatMap(({ title, rows }) =>
		rows.map((row) => [
			...(sheets.length > 1 ? [title] : []),
			...Array.from({ length: width }, (_, index) => row[index] ?? ""),
		]),
	);
	const names = Array.from(
		{ length: width },
		(_, index) => `Column ${index + 1}`,
	);
	return Buffer.from(
		stringify(
			[...(sheets.length > 1 ? [["Statement", ...names]] : []), ...rows].map(
				(row) => row.map(safe),
			),
			{ record_delimiter: "\r\n", quoted_match: /[\r\n]/ },
		),
	);
}

const query = z.object({
	format: z.enum(["csv", "pdf"]),
	// Shown in the browser, to read or to print.
	view: z.literal("1").optional(),
	// The statements that were kept when a period was closed.
	archive: z.string().max(40).optional(),
	// Of these only what owners get, who need no right to the books for it.
	owners: z.literal("1").optional(),
	part: z.coerce.number().int().nonnegative().optional(),
});
export async function downloadReport({ request }: { request: Request }) {
	const headers = {
		"Cache-Control": "private, no-store",
		"X-Content-Type-Options": "nosniff",
	};
	try {
		const actor = await requireActor(request.headers);
		const params = Object.fromEntries(new URL(request.url).searchParams);
		const { format, view, archive, owners, part } = query.parse(params);
		const { statements, zone, prepared } = await db.transaction(
			async (tx) => {
				if (archive) {
					const { closedAt, statements: kept } = await packet(
						tx,
						actor,
						await recordOf(tx, archive, "CLOSE"),
						{ owners: !!owners, exporting: true },
					);
					const [place] = await tx
						.select({ zone: association.timezone })
						.from(association);
					return {
						zone: place.zone,
						prepared: closedAt,
						statements: part === undefined ? kept : kept.slice(part, part + 1),
					};
				}
				const [ok] = await tx
					.select({ zone: association.timezone })
					.from(association)
					.where(
						and(can(actor, "accounting.view"), can(actor, "accounting.export")),
					);
				requireBilling(ok);
				const { format: _f, view: _v, ...asked } = params;
				return {
					zone: ok.zone,
					prepared: new Date(),
					statements: [
						await buildStatement(tx, actor, statementRequest.parse(asked)),
					],
				};
			},
			{ isolationLevel: "repeatable read", accessMode: "read only" },
		);
		requireBilling(statements.length);
		const bytes =
			format === "csv"
				? statementCsv(statements)
				: await statementPdf(statements, zonedFormat(zone).format(prepared));
		const [first] = statements;
		return new Response(new Uint8Array(bytes), {
			headers: {
				...headers,
				...fileDelivery({
					contentType:
						format === "csv" ? "text/csv;charset=utf-8" : "application/pdf",
					filename: `${statements.length < 2 ? first.title : owners ? "Financial statements" : "Board packet"}, ${first.footer}.${format}`,
					download: !(view && format === "pdf"),
				}).headers,
			},
		});
	} catch {
		return new Response(null, { status: 404, headers });
	}
}
