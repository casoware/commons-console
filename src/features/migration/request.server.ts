import { z } from "zod";
import { db } from "#/db";
import { fromOwnPage } from "#/lib/origin.server";
import { requireActor } from "../access/access.server";
import { MigrationError, store } from "./files.server";
import type { Edit, Trial } from "./input";
import { editPreset } from "./presets.server";
import { loadMigration, tryMapping, updateMigration } from "./preview.server";
import type { PresetEdit } from "./public-model";

export async function read(
	headers: Headers,
	input: { source?: string; preview?: string },
) {
	try {
		return await loadMigration(db, await requireActor(headers), input);
	} catch {
		throw new Error("Source unavailable");
	}
}
export async function save(headers: Headers, input: Edit) {
	try {
		return {
			id: await updateMigration(db, await requireActor(headers), input),
			error: null,
		};
	} catch (error) {
		return {
			id: null,
			error:
				error instanceof MigrationError
					? error.message
					: "Preview unavailable.",
		};
	}
}
export async function probe(headers: Headers, input: Trial) {
	try {
		return {
			result: await tryMapping(db, await requireActor(headers), input),
			error: null,
		};
	} catch (error) {
		return {
			result: null,
			error:
				error instanceof MigrationError
					? error.message
					: "Could not read this sheet.",
		};
	}
}
export async function keepPreset(headers: Headers, input: PresetEdit) {
	try {
		await editPreset(db, await requireActor(headers), input);
		return { error: null };
	} catch (error) {
		return {
			error:
				error instanceof MigrationError
					? error.message
					: "Could not save this mapping.",
		};
	}
}
export async function migrationRequest({ request }: { request: Request }) {
	const headers = { "Cache-Control": "private, no-store" };
	try {
		const actor = await requireActor(request.headers);
		if (request.method === "GET")
			return await store.download(
				db,
				actor,
				z.uuid().parse(new URL(request.url).searchParams.get("id")),
			);
		if (!fromOwnPage(request))
			return new Response(null, { status: 403, headers });
		const id = await store.stage(db, actor, request);
		return Response.json({ id }, { headers });
	} catch (error) {
		if (request.method === "GET")
			return new Response(null, { status: 404, headers });
		// Why the file was refused, for the person who chose it.
		return Response.json(
			{ error: error instanceof MigrationError ? error.message : null },
			{ status: 400, headers },
		);
	}
}

import { AccountingError } from "../accounting/setup.server";
import { BillingError } from "../billing/model";
import { archiveData, migrateHistory } from "./history.server";
import type { HistoryAction } from "./history-model";
export async function readArchive(headers: Headers, query: string) {
	try {
		return await archiveData(db, await requireActor(headers), query);
	} catch {
		throw new Error("Archive unavailable.");
	}
}
export async function runHistory(headers: Headers, input: HistoryAction) {
	try {
		return {
			result: await migrateHistory(db, await requireActor(headers), input),
			error: null,
		};
	} catch (error) {
		return {
			result: null,
			error:
				error instanceof MigrationError ||
				error instanceof AccountingError ||
				error instanceof BillingError
					? error.message
					: "Check authority, setup and source data. No changes applied.",
		};
	}
}
