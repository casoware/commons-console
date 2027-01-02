import { db } from "#/db";
import { askedFor } from "#/features/references/references.server";
import { refusalText } from "#/lib/fault.server";
import { fromOwnPage } from "#/lib/origin.server";
import { isPublic, refused } from "#/lib/public-error";
import { requireActor } from "../access/access.server";
import { store } from "./files.server";
import { archiveData, migrateHistory } from "./history.server";
import type { HistoryAction } from "./history-model";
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
	} catch (error) {
		throw refused(error, "Source unavailable");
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
			error: refusalText(error, "Preview unavailable."),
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
			error: refusalText(error, "Could not read this sheet."),
		};
	}
}
export async function keepPreset(headers: Headers, input: PresetEdit) {
	try {
		await editPreset(db, await requireActor(headers), input);
		return { error: null };
	} catch (error) {
		return {
			error: refusalText(error, "Could not save this mapping."),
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
				await askedFor(db, request, "SRC"),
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
			{ error: isPublic(error) ? error.message : null },
			{ status: 400, headers },
		);
	}
}

export async function readArchive(headers: Headers, query: string) {
	try {
		return await archiveData(db, await requireActor(headers), query);
	} catch (error) {
		throw refused(error, "Archive unavailable.");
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
			error: refusalText(
				error,
				"Check authority, setup and source data. No changes applied.",
			),
		};
	}
}
