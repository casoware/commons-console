import { type Level, levelNames } from "./levels";
import type { Action } from "./permissions";

// What a person works as. The offices they hold count together, and the
// application records each change under the one that gives the right.
export const contexts = ["board", "homeowner", "administrator"] as const;
export type Context = (typeof contexts)[number];
/** The rights a person holds in each context they have. */
export type ContextRights = Partial<Record<Context, string[]>>;
/**
 * The name of a context. The rights of the person are named after the level.
 * Somebody may hold some without one, such as an accountant without an office.
 */
export const contextName = (context: Context, level: Level | null) =>
	({
		board: "Board member",
		homeowner: "Homeowner",
		administrator: level ? levelNames[level] : "Personal rights",
	})[context];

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
