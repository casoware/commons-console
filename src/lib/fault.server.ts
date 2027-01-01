import { getLogger } from "#/integrations/observability/runtime.server";
import { faultOf, isPublic, publicError } from "./public-error";

const named = (value: unknown) =>
	typeof value === "string" && /^\w{1,80}$/.test(value) ? value : undefined;

// Messages can hold what somebody typed, a statement or its values. The codes
// and the places in the source cannot, and they are enough to find the fault.
export function describeFault(error: unknown) {
	const found = [];
	for (let at = error; at instanceof Error && found.length < 4; at = at.cause) {
		const { code, constraint, table } = at as unknown as Record<
			string,
			unknown
		>;
		const stack = at.stack ?? "";
		const start = stack.indexOf(at.message) + at.message.length;
		found.push({
			type: named(at.name),
			code: named(code),
			constraint: named(constraint),
			table: named(table),
			at: [...stack.slice(start).matchAll(/^\s+at (.{1,200})$/gm)]
				.slice(0, 6)
				.map(([, place]) => place),
		});
	}
	return found;
}
/** Log a fault. A refusal written for the reader is not one. */
export function report(error: unknown, operation: string) {
	const fault = faultOf(error);
	if (fault === undefined) return;
	getLogger().error(
		{ component: "server-function", operation, faults: describeFault(fault) },
		"Unexpected error",
	);
}
/** What a failed server function sends, after logging the fault it hides. */
export function sendable(error: unknown) {
	report(error, "call");
	return publicError(error);
}
/** The refusal's own message, or this text after logging the fault. */
export function refusalText(error: unknown, text: string) {
	report(error, text);
	return isPublic(error) ? error.message : text;
}
