import { fileDelivery } from "@formless63/file-delivery";
import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { association } from "#/db/schema";
import { transferConfig } from "#/integrations/import-export/config.server";
import { exportCsv } from "#/integrations/import-export/csv.server";
import { refusalText } from "#/lib/fault.server";
import { refused } from "#/lib/public-error";
import { can, requireActor } from "../access/access.server";
import type { Change } from "./input";
import { transferKinds } from "./model";
import { changeOwnership, readHome, readOwnership } from "./ownership.server";

export async function load() {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await readOwnership(db, await requireActor(getRequestHeaders()));
	} catch (error) {
		throw refused(error, "Ownership records unavailable");
	}
}
export async function loadHome(id: string) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		return await readHome(db, await requireActor(getRequestHeaders()), id);
	} catch (error) {
		throw refused(error, "Ownership records unavailable");
	}
}
export async function save(input: Change) {
	setResponseHeader("Cache-Control", "private, no-store");
	try {
		await changeOwnership(db, await requireActor(getRequestHeaders()), input);
		return { ok: true as const };
	} catch (error) {
		return {
			ok: false as const,
			message: refusalText(
				error,
				"Could not save the record. Refresh and try again.",
			),
		};
	}
}
const states = {
	pending: "Recorded transfer not applied",
	unclear: "Order of deeds unclear",
	differs: "Differs from the roster",
	ahead: "Roster is newer than the deeds",
	agrees: "Agrees",
	none: "No public record",
};
// Every home with its owners of record, in street order.
export async function downloadOwnership({ request }: { request: Request }) {
	const headers = {
		"Cache-Control": "private, no-store",
		"X-Content-Type-Options": "nosniff",
	};
	try {
		const actor = await requireActor(request.headers);
		const { homes } = await readOwnership(db, actor);
		const file = exportCsv(
			homes.map((h) => [
				h.street,
				h.lot,
				h.owners.join("; "),
				h.since,
				h.householdSince,
				h.last?.day,
				h.last && transferKinds[h.last.kind],
				h.last?.cents == null ? "" : (h.last.cents / 100).toFixed(2),
				h.roster.join("; "),
				states[h.state],
				h.entity ? "Yes" : "No",
				h.elsewhere ? "Yes" : "No",
				h.silent ? "No" : "Yes",
			]),
			[
				"Street address",
				"Lot ID",
				"Owners of record",
				"Owners since",
				"Household since",
				"Last transfer",
				"Kind of transfer",
				"Price (USD)",
				"Owners on the roster",
				"Roster and record",
				"Trust or company",
				"Mail goes elsewhere",
				"Contact on file",
			],
			transferConfig(),
		);
		// The right may have ended while the file was made.
		const [still] = await db
			.select({ id: association.singleton })
			.from(association)
			.where(can(actor, "properties.view"));
		if (!still) return new Response(null, { status: 404, headers });
		return new Response(file, {
			headers: {
				...headers,
				...fileDelivery({
					contentType: "text/csv; charset=utf-8",
					filename: "ownership.csv",
					download: true,
				}).headers,
			},
		});
	} catch {
		return new Response(null, { status: 404, headers });
	}
}
