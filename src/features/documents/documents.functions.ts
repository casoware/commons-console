import { createServerFn } from "@tanstack/react-start";
import { PublicError, refused } from "#/lib/public-error";
import {
	keeperInput,
	listInput,
	openEvidenceInput,
	openReleasesInput,
	reassignInput,
	releaseInput,
} from "./input";

async function context() {
	const { getRequestHeaders, setResponseHeader } = await import(
		"@tanstack/react-start/server"
	);
	setResponseHeader("Cache-Control", "private, no-store");
	const { documentActor, explain, library } = await import("./request.server");
	return { actor: await documentActor(getRequestHeaders()), explain, library };
}
export const listDocuments = createServerFn({ method: "POST" })
	.validator(listInput)
	.handler(async ({ data }) => {
		try {
			const { actor, library } = await context();
			if (actor) return await library.list(actor, data);
		} catch (error) {
			throw refused(error, "Documents unavailable");
		}
		throw new PublicError("Documents unavailable");
	});
export const listPublicDocuments = createServerFn({ method: "POST" })
	.validator(listInput)
	.handler(async ({ data }) => {
		const { gate } = await import("../protection/guard.server");
		await gate("lookup");
		try {
			const { library } = await context();
			return await library.list(null, data);
		} catch (error) {
			throw new PublicError("Documents unavailable", { cause: error });
		}
	});
export const exportDocuments = createServerFn({ method: "POST" })
	.validator(listInput)
	.handler(async ({ data }) => {
		try {
			const { actor, library } = await context();
			if (actor) return await library.list(actor, data, true);
		} catch (error) {
			throw refused(error, "Export unavailable");
		}
		throw new PublicError("Export unavailable");
	});
export const readOptions = createServerFn({ method: "POST" }).handler(
	async () => {
		try {
			const { actor, library } = await context();
			if (actor) return await library.options(actor);
		} catch (error) {
			throw refused(error, "Documents unavailable");
		}
		throw new PublicError("Documents unavailable");
	},
);
export const listDocumentKeepers = createServerFn({ method: "POST" })
	.validator(keeperInput)
	.handler(async ({ data }) => {
		try {
			const { actor, library } = await context();
			if (actor) return await library.keepers(actor, data);
		} catch (error) {
			throw refused(error, "Documents unavailable");
		}
		throw new PublicError("Documents unavailable");
	});
export const listOtherReleases = createServerFn({ method: "POST" })
	.validator(openReleasesInput)
	.handler(async ({ data }) => {
		try {
			const { actor, library } = await context();
			if (actor) return await library.openReleases(actor, data);
		} catch (error) {
			throw refused(error, "Documents unavailable");
		}
		throw new PublicError("Documents unavailable");
	});
const signedOut = { ok: false as const, message: "Sign in again." };
export const changeRelease = createServerFn({ method: "POST" })
	.validator(releaseInput)
	.handler(async ({ data }) => {
		const { actor, explain, library } = await context();
		return actor ? explain(() => library.release(actor, data)) : signedOut;
	});
export const openEarlierEvidence = createServerFn({ method: "POST" })
	.validator(openEvidenceInput)
	.handler(async ({ data }) => {
		const { actor, explain, library } = await context();
		return actor ? explain(() => library.openEvidence(actor, data)) : signedOut;
	});
export const reassignDocuments = createServerFn({ method: "POST" })
	.validator(reassignInput)
	.handler(async ({ data }) => {
		const { actor, explain, library } = await context();
		return actor ? explain(() => library.reassign(actor, data)) : signedOut;
	});
