import { db } from "#/db";
import { askedFor } from "#/features/references/references.server";
import { refusalText } from "#/lib/fault.server";
import { refused } from "#/lib/public-error";
import { requireActor } from "../access/access.server";
import { changeCustody, custody, download } from "./custody.server";
import type { Change } from "./model";
export async function read(headers: Headers) {
	try {
		return await custody(db, await requireActor(headers));
	} catch (error) {
		throw refused(error, "Custody unavailable.");
	}
}
export async function save(headers: Headers, data: Change) {
	try {
		await changeCustody(db, await requireActor(headers), data);
		return null;
	} catch (error) {
		return refusalText(
			error,
			"Check access and archive availability, then refresh.",
		);
	}
}
export async function delivery({ request }: { request: Request }) {
	try {
		return await download(
			db,
			await requireActor(request.headers),
			await askedFor(db, request, "EXP"),
		);
	} catch {
		return new Response(null, {
			status: 404,
			headers: { "Cache-Control": "private, no-store" },
		});
	}
}
