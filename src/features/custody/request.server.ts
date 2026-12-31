import { z } from "zod";
import { db } from "#/db";
import { requireActor } from "../access/access.server";
import { MigrationError } from "../migration/files.server";
import { changeCustody, custody, download } from "./custody.server";
import type { Change } from "./model";
export async function read(headers: Headers) {
	try {
		return await custody(db, await requireActor(headers));
	} catch {
		throw new Error("Custody unavailable.");
	}
}
export async function save(headers: Headers, data: Change) {
	try {
		await changeCustody(db, await requireActor(headers), data);
		return null;
	} catch (error) {
		return error instanceof MigrationError
			? error.message
			: "Check access and archive availability, then refresh.";
	}
}
export async function delivery({ request }: { request: Request }) {
	try {
		return await download(
			db,
			await requireActor(request.headers),
			z.uuid().parse(new URL(request.url).searchParams.get("id")),
		);
	} catch {
		return new Response(null, {
			status: 404,
			headers: { "Cache-Control": "private, no-store" },
		});
	}
}
