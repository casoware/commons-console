import { createFileRoute } from "@tanstack/react-router";
import { librarySearch } from "#/features/documents/address";
import { PublicLibrary } from "#/features/documents/public-library";
import {
	NoRecord,
	publicPage,
	RecordsError,
} from "#/features/documents/public-page";

export const Route = createFileRoute("/records/$")({
	validateSearch: librarySearch,
	loaderDeps: ({ search }) => search,
	loader: ({ params, deps }) => publicPage(params._splat ?? "", deps),
	component: () => (
		<PublicLibrary data={Route.useLoaderData()} search={Route.useSearch()} />
	),
	notFoundComponent: NoRecord,
	errorComponent: RecordsError,
});
