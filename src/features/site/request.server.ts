import {
	getRequestHeaders,
	setResponseHeader,
} from "@tanstack/react-start/server";
import { db } from "#/db";
import { requireActor } from "#/features/access/access.server";
import { admit } from "#/features/protection/guard.server";
import { askedFor } from "#/features/references/references.server";
import { refusalText, report } from "#/lib/fault.server";
import { fromOwnPage } from "#/lib/origin.server";
import { createSiteImages } from "./images.server";
import { readName } from "./name.server";
import type { Page } from "./pages";
import {
	preview,
	readEditor,
	readPage,
	readShell,
	updatePages,
} from "./pages.server";
import { published, update, workspace } from "./site.server";
export function headers() {
	setResponseHeader("Cache-Control", "private, no-store");
	return getRequestHeaders();
}
// Whether the header offers the way in or the way back.
const signedIn = (from: Headers) =>
	requireActor(from).then(
		() => true,
		() => false,
	);
export async function page(name: Page) {
	const from = headers();
	const member = await signedIn(from);
	const site = await readPage(db, name, member);
	return site && { ...site, signedIn: member };
}
export async function frame() {
	const from = headers();
	return { shell: await readShell(db), signedIn: await signedIn(from) };
}
// Every screen asks for this, so a fault must not take the screen with it.
export async function name() {
	try {
		return await readName(db);
	} catch (error) {
		report(error, "read site name");
		return "";
	}
}
export async function pageEditor() {
	return readEditor(db, await requireActor(headers()));
}
export async function pagePreview(input: {
	content: unknown;
	layout: unknown;
}) {
	return preview(db, await requireActor(headers()), input);
}
export async function changePage(input: unknown) {
	try {
		const actor = await requireActor(headers());
		return { ok: true as const, id: await updatePages(db, actor, input) };
	} catch (error) {
		return {
			ok: false as const,
			message: refusalText(
				error,
				"The change was not saved. Reload the page and try again.",
			),
		};
	}
}
const images = createSiteImages(db);
export async function imageRequest({ request }: { request: Request }) {
	const none = (status: number) =>
		new Response(null, {
			status,
			headers: { "Cache-Control": "private, no-store" },
		});
	try {
		const actor = await requireActor(request.headers).catch(() => null);
		if (request.method === "POST") {
			if (!fromOwnPage(request)) return none(403);
			if (!actor) return none(401);
			return (
				(await admit(db, "upload", request, actor.userId)) ??
				(await images.add(actor, request))
			);
		}
		if (!actor) {
			const limited = await admit(db, "download", request);
			if (limited) return limited;
		}
		const query = new URL(request.url).searchParams;
		if (query.has("logo")) return await images.logo(request);
		const id = await askedFor(db, request, "FILE");
		return await images.read(actor, id, request);
	} catch {
		return none(503);
	}
}
export async function available() {
	return published(db, await requireActor(headers()));
}
export async function edit(forms: boolean) {
	return workspace(db, await requireActor(headers()), forms);
}
export async function save(forms: boolean, data: unknown) {
	return update(db, await requireActor(headers()), forms, data);
}
