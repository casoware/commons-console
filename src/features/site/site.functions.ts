import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { PublicError, refused } from "#/lib/public-error";
import type { Edit } from "./input";
import { type Change, type Layout, type PageContent, pageList } from "./pages";

// One public page with its frame, or null while the public site is closed.
export const sitePage = createServerFn({ method: "GET" })
	.validator(z.enum(pageList))
	.handler(async ({ data }) => {
		const { page } = await import("./request.server");
		try {
			return await page(data);
		} catch (error) {
			throw new PublicError("Site unavailable", { cause: error });
		}
	});
// Only the frame, for public screens that bring their own content.
export const siteFrame = createServerFn({ method: "GET" }).handler(async () => {
	const { frame } = await import("./request.server");
	try {
		return await frame();
	} catch (error) {
		throw new PublicError("Site unavailable", { cause: error });
	}
});
// The name for the header and tab title of every screen.
export const siteName = createServerFn({ method: "GET" }).handler(async () => {
	const { name } = await import("./request.server");
	return name();
});
export const readPages = createServerFn({ method: "POST" }).handler(
	async () => {
		const { pageEditor } = await import("./request.server");
		try {
			return await pageEditor();
		} catch (error) {
			throw refused(error, "Editor unavailable");
		}
	},
);
export const previewPage = createServerFn({ method: "POST" })
	.validator((input: { content: PageContent; layout: Layout }) => input)
	.handler(async ({ data }) => {
		const { pagePreview } = await import("./request.server");
		try {
			return await pagePreview(data);
		} catch (error) {
			throw refused(error, "Preview unavailable");
		}
	});
export const changePage = createServerFn({ method: "POST" })
	.validator((input: Change) => input)
	.handler(async ({ data }) => {
		const { changePage } = await import("./request.server");
		return changePage(data);
	});
export const availableForms = createServerFn({ method: "POST" }).handler(
	async () => {
		const { available } = await import("./request.server");
		try {
			return await available();
		} catch (error) {
			throw refused(error, "Forms unavailable");
		}
	},
);
export const readWorkspace = createServerFn({ method: "POST" })
	.validator(z.boolean())
	.handler(async ({ data }) => {
		const { edit } = await import("./request.server");
		try {
			return await edit(data);
		} catch (error) {
			throw refused(error, "Editor unavailable");
		}
	});
export const updateWorkspace = createServerFn({ method: "POST" })
	.validator((input: { forms: boolean; change: Edit }) => input)
	.handler(async ({ data }) => {
		const { save } = await import("./request.server");
		try {
			if (typeof data.forms !== "boolean") return null;
			return await save(data.forms, data.change);
		} catch (error) {
			(await import("#/lib/fault.server")).report(error, "update page");
			return null;
		}
	});
