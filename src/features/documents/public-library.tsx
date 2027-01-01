import {
	IconChevronRight,
	IconDownload,
	IconFolder,
	IconSearch,
} from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { LibrarySearch } from "./address";
import type { LibraryPage } from "./browse.server";
import { datesOf, FileMark } from "./list";
import { fileAddress, kindOf, sizeOf } from "./names";
import { Preview } from "./preview";
import { button, count, day, primary } from "./styles";

const to = (path: string, search: LibrarySearch = {}) =>
	path
		? { to: "/records/$" as const, params: { _splat: path }, search }
		: { to: "/records" as const, search };

/** The public folders and documents, for everybody and without a script. */
export function PublicLibrary({
	data,
	search,
}: {
	data: LibraryPage;
	search: LibrarySearch;
}) {
	const { tree, open } = data;
	const { q } = search;
	const page = search.page ?? 1;
	const folder = tree.find((place) => place.id === data.at?.folderId);
	const inside = tree.filter(
		(place) => place.parentId === (folder?.id ?? null),
	);
	const above = [];
	for (
		let one = open ? folder : tree.find((p) => p.id === folder?.parentId);
		one;
		one = tree.find((place) => place.id === one?.parentId)
	)
		above.unshift(one);
	return (
		<section className="space-y-5">
			<header className="space-y-1">
				{(folder || open) && (
					<nav
						aria-label="Folders above"
						className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground"
					>
						<Link {...to("")} className="underline underline-offset-4">
							Public records
						</Link>
						{above.map((place) => (
							<span key={place.id} className="flex items-center gap-1">
								<IconChevronRight size={14} aria-hidden />
								<Link
									{...to(place.path)}
									className="underline underline-offset-4"
								>
									{place.name}
								</Link>
							</span>
						))}
					</nav>
				)}
				<h1 className="text-3xl font-semibold tracking-tight break-words">
					{open?.name ??
						(q ? `Results for “${q}”` : (folder?.name ?? "Public records"))}
				</h1>
			</header>
			{open ? (
				<Single data={data} />
			) : (
				<>
					<form
						action="/records"
						className="flex max-w-md items-center gap-2"
						aria-label="Search the public records"
					>
						<input
							type="search"
							name="q"
							aria-label="Search the public records"
							placeholder="Search by name"
							minLength={2}
							maxLength={256}
							defaultValue={q}
							className="field min-h-10 min-w-0 flex-1"
						/>
						<button type="submit" className={`${button} min-h-10`}>
							<IconSearch size={16} aria-hidden />
							Search
						</button>
					</form>
					{!q && inside.length > 0 && (
						<ul className="grid gap-2 @xl:grid-cols-2 @4xl:grid-cols-3">
							{inside.map((place) => (
								<li key={place.id}>
									<Link
										{...to(place.path)}
										className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5 hover:bg-muted"
									>
										<IconFolder
											size={20}
											className="shrink-0 text-primary-ink"
											aria-hidden
										/>
										<span className="min-w-0 flex-1 font-medium break-words">
											{place.name}
										</span>
										<span className="text-sm text-muted-foreground">
											{count(place.holds.public, "document")}
										</span>
									</Link>
								</li>
							))}
						</ul>
					)}
					{data.rows.length > 0 && (
						<ul className="divide-y rounded-lg border bg-card">
							{data.rows.map((row) => (
								<li
									key={row.documentId}
									className="flex items-center gap-3 px-3 py-2"
								>
									<span className="text-muted-foreground">
										<FileMark name={row.name} size={20} />
									</span>
									<span className="min-w-0 flex-1">
										<Link
											{...to(row.path)}
											className="font-medium break-words hover:underline"
										>
											{row.name}
										</Link>
										<span className="block text-sm text-muted-foreground">
											{[
												kindOf(row.name),
												sizeOf(row.byteCount),
												day(row.createdAt),
												datesOf(row),
											]
												.filter(Boolean)
												.join(" · ")}
										</span>
									</span>
									<a
										className="icon-button"
										href={fileAddress(row.path)}
										download
										aria-label={`Download ${row.name}`}
										title="Download"
									>
										<IconDownload size={18} aria-hidden />
									</a>
								</li>
							))}
						</ul>
					)}
					{q && data.total > data.rows.length && (
						<p className="text-sm">
							The {data.rows.length} best of {data.total} results.
						</p>
					)}
					{!data.rows.length && (q || !inside.length) && (
						<p>{q ? "Nothing found." : "No public records yet."}</p>
					)}
					{(page > 1 || data.more) && (
						<nav aria-label="Pages" className="flex items-center gap-3">
							{page > 1 && (
								<Link
									{...to(data.path, {
										...search,
										page: page > 2 ? page - 1 : undefined,
									})}
									className={button}
								>
									Previous
								</Link>
							)}
							<span>Page {page}</span>
							{data.more && (
								<Link
									{...to(data.path, { ...search, page: page + 1 })}
									className={button}
								>
									Next
								</Link>
							)}
						</nav>
					)}
				</>
			)}
		</section>
	);
}
function Single({ data }: { data: LibraryPage }) {
	const [preview, setPreview] = useState(false);
	const { open } = data;
	if (!open) return null;
	return (
		<div className="space-y-4">
			<p className="text-muted-foreground">
				{[
					kindOf(open.name),
					sizeOf(open.byteCount),
					day(open.createdAt),
					datesOf(open),
				]
					.filter(Boolean)
					.join(" · ")}
			</p>
			<div className="flex flex-wrap gap-2">
				<a className={primary} href={fileAddress(open.path)} download>
					<IconDownload size={16} aria-hidden />
					Download
				</a>
				<button
					type="button"
					className={button}
					onClick={() => setPreview(true)}
				>
					Preview
				</button>
			</div>
			{open.versions.length > 1 && (
				<div>
					<h2 className="font-semibold">Earlier versions</h2>
					<ul className="divide-y">
						{open.versions.slice(1).map((version) => (
							<li key={version.versionId} className="py-1.5">
								<a
									href={fileAddress(open.path, version.version)}
									download
									className="underline underline-offset-4"
								>
									Version {version.version}, {day(version.createdAt)}
								</a>
							</li>
						))}
					</ul>
				</div>
			)}
			{preview && (
				<Preview
					name={open.name}
					fileName={open.fileName}
					href={fileAddress(open.path)}
					close={() => setPreview(false)}
				/>
			)}
		</div>
	);
}
