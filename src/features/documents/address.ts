import { z } from "zod";
import { type Browse, views } from "./input";

export const librarySearch = z.object({
	view: z.enum(views).optional().catch(undefined),
	q: z.string().trim().min(2).max(256).optional().catch(undefined),
	page: z.coerce.number().int().min(2).max(100000).optional().catch(undefined),
});
export type LibrarySearch = z.infer<typeof librarySearch>;
/** Where a folder or document of the signed-in library is. */
export const at = (path: string, search: LibrarySearch = {}) =>
	path
		? {
				to: "/app/documents/$" as const,
				params: { _splat: path },
				search,
			}
		: { to: "/app/documents" as const, search };
export const browseOf = (
	path: string | undefined,
	search: LibrarySearch,
): Browse => ({ path: path ?? "", ...search });
