// The references of the records that the browser has read, by ID. They arrive
// with the answer of every server function, so a screen that names a record can
// always link to it. See `referenceMiddleware`.
import {
	createIsomorphicFn,
	getGlobalStartContext,
} from "@tanstack/react-start";

import { filePath } from "./kinds";

export type Names = Partial<Record<string, string>>;
const read: Names = {};
/** Those of this request on the server, and of this tab in the browser. */
export const names = createIsomorphicFn()
	.client(() => read)
	.server((): Names => {
		const context: { names?: Names } | undefined = getGlobalStartContext();
		return context?.names ?? {};
	});
export const nameOf = (id: string | null | undefined) =>
	id ? names()[id] : undefined;
export const remember = (more?: Names) => void Object.assign(names(), more);
/** The address of a file. The server checks who may have it. */
export const fileOf = (
	route: string,
	id: string | null | undefined,
	more?: Record<string, string>,
) => filePath(route, nameOf(id) ?? "", more);
/** The record that this tab knows by this reference. */
export function idOf(reference: string) {
	for (const [id, name] of Object.entries(names()))
		if (name === reference) return id;
}
