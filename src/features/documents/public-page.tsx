import { Link, notFound, redirect } from "@tanstack/react-router";
import { limitText } from "../protection/model";
import type { LibrarySearch } from "./address";
import { browsePublicLibrary } from "./documents.functions";

/** What a visitor asked for. An address as the board has it leads to the public one. */
export async function publicPage(
	path: string,
	{ q, page }: Omit<LibrarySearch, "view">,
) {
	const data = await browsePublicLibrary({ data: { path, q, page } });
	if (!data.at) throw notFound();
	if (path && data.path !== path)
		throw redirect({
			to: "/records/$",
			params: { _splat: data.path },
			search: { q, page },
			statusCode: 302,
		});
	return data;
}
export function NoRecord() {
	return (
		<section className="space-y-3">
			<h1 className="text-3xl font-semibold tracking-tight">Not available</h1>
			<p>
				There is no public record at this address. It may have been moved or
				withdrawn.
			</p>
			<p>
				<Link to="/records" className="underline underline-offset-4">
					All public records
				</Link>
			</p>
		</section>
	);
}
export function RecordsError({ error }: { error: unknown }) {
	return (
		<section className="space-y-3">
			<h1 className="text-3xl font-semibold tracking-tight">Public records</h1>
			<p role="alert">
				{limitText(error) ??
					"The records are unavailable. Refresh to try again."}
			</p>
		</section>
	);
}
