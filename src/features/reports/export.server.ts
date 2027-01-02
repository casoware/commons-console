import { fileDelivery } from "@formless63/file-delivery";
import { and } from "drizzle-orm";
import { z } from "zod";
import { db } from "#/db";
import { association } from "#/db/schema";
import { recordOf } from "#/features/references/references.server";
import { transferConfig } from "#/integrations/import-export/config.server";
import { exportCsv } from "#/integrations/import-export/csv.server";
import { can, requireActor } from "../access/access.server";
import { zonedFormat } from "../access/time";
import { requireBilling } from "../billing/model";
import { archived } from "./close.server";
import { type Statement, sheetOf, statementRequest } from "./statement";
import { statementPdf } from "./statement-pdf.server";
import { buildStatement } from "./statements.server";

/** One statement as a sheet. Several stand under each other, with their names. */
export function statementCsv(statements: readonly Statement[]) {
	if (statements.length === 1) {
		const { header, rows } = sheetOf(statements[0]);
		return exportCsv(rows, header, transferConfig());
	}
	const sheets = statements.map((statement) => ({
		title: statement.title,
		...sheetOf(statement),
	}));
	const width = Math.max(...sheets.map(({ header }) => header.length));
	const fill = (row: readonly string[]) => [
		...row,
		...Array.from({ length: width - row.length }, () => ""),
	];
	return exportCsv(
		sheets.flatMap(({ title, header, rows }) => [
			[title, ...fill(header)],
			...rows.map((row) => [title, ...fill(row)]),
		]),
		[
			"Statement",
			...Array.from({ length: width }, (_, index) => `Column ${index + 1}`),
		],
		transferConfig(),
	);
}

const query = z.object({
	format: z.enum(["csv", "pdf"]),
	// Shown in the browser, to read or to print.
	view: z.literal("1").optional(),
	// The statements that were kept when a period was closed.
	archive: z.string().max(40).optional(),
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
		const { format, view, archive, part } = query.parse(params);
		const { statements, zone } = await db.transaction(
			async (tx) => {
				const [ok] = await tx
					.select({ zone: association.timezone })
					.from(association)
					.where(
						and(can(actor, "accounting.view"), can(actor, "accounting.export")),
					);
				requireBilling(ok);
				if (archive) {
					const { snapshot } = await archived(
						tx,
						actor,
						await recordOf(tx, archive, "CLOSE"),
					);
					const kept = snapshot.statements ?? [];
					return {
						zone: ok.zone,
						statements: part === undefined ? kept : kept.slice(part, part + 1),
					};
				}
				const { format: _f, view: _v, ...asked } = params;
				return {
					zone: ok.zone,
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
				: await statementPdf(statements, zonedFormat(zone).format(new Date()));
		const [first] = statements;
		return new Response(new Uint8Array(bytes), {
			headers: {
				...headers,
				...fileDelivery({
					contentType:
						format === "csv" ? "text/csv;charset=utf-8" : "application/pdf",
					filename: `${statements.length > 1 ? "Board packet" : first.title}, ${first.period}.${format}`,
					download: !(view && format === "pdf"),
				}).headers,
			},
		});
	} catch {
		return new Response(null, { status: 404, headers });
	}
}
