/** The part of an address that stands for this name. */
export const slugOf = (name: string) =>
	name
		.normalize("NFC")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}.]+/gu, "-")
		.replace(/^[-.]+|[-.]+$/g, "") || "document";
/** "Minutes.pdf" and 2 make "Minutes (2).pdf". */
export function numbered(name: string, n: number) {
	if (n < 2) return name;
	const ending = /(?<=.)\.[a-z0-9]{1,8}$/i.exec(name)?.[0] ?? "";
	return `${name.slice(0, name.length - ending.length)} (${n})${ending}`;
}
/** What kind of file it is, by its ending. */
export const kindOf = (name: string) =>
	/(?<=.)\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toUpperCase() ?? "File";
export const sizeOf = (bytes: number) =>
	bytes < 1024 * 1024
		? `${Math.ceil(bytes / 1024)} KB`
		: `${(bytes / 1024 / 1024).toFixed(1)} MB`;
export const maxBytes = 16 * 1024 * 1024;
/** The address of a file for somebody who may open it. */
export const fileAddress = (path: string, version?: number) =>
	`/api/documents?${new URLSearchParams({ file: path, ...(version ? { v: String(version) } : {}) })}`;
