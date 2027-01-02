// The record that an address names, for the screen that shows it.
import { redirect, useLocation, useMatches } from "@tanstack/react-router";
import {
	type Kind,
	type Place,
	placeOfReference,
	places,
	readReference,
	type Screen,
} from "./kinds";
import { idOf } from "./names";
import { openReference, referenceInMail } from "./references.functions";

declare module "@tanstack/react-router" {
	interface StaticDataRouteOption {
		/** The address names a record, which the screen above it shows. */
		record?: true;
	}
}
export type Opened = NonNullable<Awaited<ReturnType<typeof openReference>>>;

/**
 * The route below a screen that names a record, such as /app/matters/MAT-K7Q42.
 * It draws nothing. The screen reads the record with `useOpenRecord`.
 */
export const recordRoute = (screen: Screen) => ({
	staticData: { record: true as const },
	gcTime: 0,
	preload: false,
	loader: async ({ params }: { params: { _splat?: string } }) => {
		const path = params._splat ?? "";
		const found = await openReference({
			data: { screen, reference: path.split("/")[0] },
		});
		if (!found) return null;
		// What follows the reference may be old or missing.
		const now = [found.reference, found.words].filter(Boolean).join("/");
		if (path !== now)
			throw redirect({
				to: `${screen}/$`,
				params: { _splat: now },
				search: true,
				replace: true,
			});
		return found;
	},
});

/** Opens the record that a message names by its ID. See `referenceInMail`. */
export async function openFromMail(screen: Screen, id: string) {
	const reference = await referenceInMail({ data: { screen, id } });
	throw redirect({
		to: `${screen}/$`,
		// The page says that there is no such record.
		params: { _splat: reference ?? "unknown" },
		search: {} as never,
		replace: true,
	});
}

const named = <T>(
	read: (match: { status: string; loaderData?: unknown }) => T,
) =>
	useMatches({
		select: (matches) => {
			const match = matches.find((one) => one.staticData.record);
			return match && read(match);
		},
	});
/** What the server says about the record that the address names. */
export const useOpened = () =>
	named((match) => (match.loaderData as Opened | null) ?? undefined);
/** Why the address names a record that does not show. */
export const useRecordProblem = () =>
	named((match) =>
		match.status === "error"
			? "The record did not load. Refresh to try again."
			: match.status === "success" && !match.loaderData
				? "There is no such record, or your rights do not open it."
				: undefined,
	);

export type OpenRecord = {
	reference: string;
	kind: Kind;
	// Its ID, as soon as this tab has read the record or the server has answered.
	id?: string;
	// The page of the screen that it is on.
	page?: string;
};
const pageOfKind = (kind: Kind) => {
	const place: Place = places[kind];
	return Object.values(place.page ?? {})[0];
};
/** The record that the address names. */
export function useOpenRecord(): OpenRecord | undefined {
	const reference = useLocation({
		select: (at) => readReference(at.pathname.split("/")[3])?.reference,
	});
	const opened = useOpened();
	const place = reference && placeOfReference(reference);
	if (!place) return undefined;
	const kind = readReference(reference)?.prefix as Kind;
	const answer = opened?.reference === reference ? opened : undefined;
	return {
		reference,
		kind,
		id: answer?.id ?? idOf(reference),
		page: answer?.page ?? pageOfKind(kind),
	};
}
/** The page that is open: what the address says, or where the record is. */
export const pageIn = <T extends string>(
	pages: readonly T[],
	said: T | undefined,
	record: OpenRecord | undefined,
) => said ?? pages.find((page) => page === record?.page);
/** The ID of that record, if it is one of these kinds. */
export const idIf = (record: OpenRecord | undefined, ...kinds: Kind[]) =>
	record && kinds.includes(record.kind) ? record.id : undefined;
