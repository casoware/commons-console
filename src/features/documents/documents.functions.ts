import { createServerFn } from "@tanstack/react-start";
import { PublicError, refused } from "#/lib/public-error";
import {
	audienceInput,
	browseInput,
	homesInput,
	openEvidenceInput,
	shareInput,
	treeInput,
} from "./input";

async function context() {
	const { getRequestHeaders, setResponseHeader } = await import(
		"@tanstack/react-start/server"
	);
	setResponseHeader("Cache-Control", "private, no-store");
	const { documentActor, explain, library } = await import("./request.server");
	return { actor: await documentActor(getRequestHeaders()), explain, library };
}
type Context = Awaited<ReturnType<typeof context>>;
// For somebody signed in, with a refusal they can read.
async function read<T>(
	text: string,
	work: (
		actor: NonNullable<Context["actor"]>,
		library: Context["library"],
	) => Promise<T>,
) {
	try {
		const { actor, library } = await context();
		if (actor) return await work(actor, library);
	} catch (error) {
		throw refused(error, text);
	}
	throw new PublicError(text);
}
const signedOut = { ok: false as const, message: "Sign in again." };
async function change(
	work: (
		actor: NonNullable<Context["actor"]>,
		library: Context["library"],
	) => Promise<unknown>,
) {
	const { actor, explain, library } = await context();
	return actor ? explain(() => work(actor, library)) : signedOut;
}

export const browseLibrary = createServerFn({ method: "POST" })
	.validator(browseInput)
	.handler(({ data }) =>
		read("Documents unavailable", (actor, library) =>
			library.browse(actor, data),
		),
	);
export const browsePublicLibrary = createServerFn({ method: "POST" })
	.validator(browseInput)
	.handler(async ({ data }) => {
		const { gate } = await import("../protection/guard.server");
		await gate("lookup");
		try {
			const { library } = await context();
			return await library.browse(null, data);
		} catch (error) {
			throw new PublicError("Documents unavailable", { cause: error });
		}
	});
export const exportDocuments = createServerFn({ method: "POST" }).handler(() =>
	read("Export unavailable", (actor, library) => library.index(actor)),
);
export const reviewDocumentAudience = createServerFn({ method: "POST" })
	.validator(audienceInput)
	.handler(({ data }) =>
		read("The library is unavailable. Refresh the page.", (actor, library) =>
			library.review(actor, data),
		),
	);
export const findDocumentHomes = createServerFn({ method: "POST" })
	.validator(homesInput)
	.handler(({ data }) =>
		read("Homes unavailable", (actor, library) => library.homes(actor, data)),
	);
export const changeLibrary = createServerFn({ method: "POST" })
	.validator(treeInput)
	.handler(({ data }) =>
		change((actor, library) => library.change(actor, data)),
	);
export const changeDocumentAudience = createServerFn({ method: "POST" })
	.validator(audienceInput)
	.handler(({ data }) => change((actor, library) => library.open(actor, data)));
export const shareDocument = createServerFn({ method: "POST" })
	.validator(shareInput)
	.handler(({ data }) =>
		change((actor, library) => library.share(actor, data)),
	);
export const openEarlierEvidence = createServerFn({ method: "POST" })
	.validator(openEvidenceInput)
	.handler(({ data }) =>
		change((actor, library) => library.openEvidence(actor, data)),
	);
