import type { Action } from "./permissions";

// What a person works as. The offices they hold count together, and the
// application records each change under the one that gives the right.
export const contexts = ["board", "homeowner", "administrator"] as const;
export type Context = (typeof contexts)[number];
export const contextNames: Record<Context, string> = {
	board: "Board member",
	homeowner: "Homeowner",
	administrator: "Administrator",
};
/** The rights a person holds in each context they have. */
export type ContextRights = Partial<Record<Context, string[]>>;
/**
 * The name of a context. Somebody may hold rights of their own without being an
 * administrator, such as an accountant who holds no office.
 */
export const contextName = (context: Context, administers: boolean) =>
	context === "administrator" && !administers
		? "Personal rights"
		: contextNames[context];

/** The context that opens a screen which the present one does not, if any. */
export const contextFor = (
	rights: ContextRights,
	needs: Action[][],
): Context | undefined =>
	contexts.find((context) => {
		const held = rights[context];
		return (
			held &&
			needs.every((group) => group.some((action) => held.includes(action)))
		);
	});
