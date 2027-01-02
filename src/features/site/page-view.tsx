// The opening of the home page, the cards and the questions are adapted from
// Tailark blocks. See THIRD-PARTY-NOTICES.md.
import {
	IconCalendarEvent,
	IconCalendarPlus,
	IconDownload,
	IconExternalLink,
	IconFileText,
	IconForms,
	IconHome,
	IconKey,
	IconMail,
	IconMapPin,
	IconMessage,
	IconNews,
	IconPin,
	IconPlus,
	IconUser,
} from "@tabler/icons-react";
import type { ReactNode } from "react";
import { BlurFade } from "#/components/ui/blur-fade";
import { fileOf } from "#/features/references/names";
import { type Picture, scenes } from "./pages";
import type { FilledPage, FilledSection } from "./pages.server";
import { Body, button, primary } from "./published";
import { arrow, PageHeading } from "./shell";

const link = "font-medium text-primary underline underline-offset-4";
const card =
	"theme-panel min-w-0 rounded-xl border bg-card p-5 text-card-foreground @2xl:p-6";

// The drawing shows autumn by day and winter by night, in light and dark mode.
export function PictureView({
	picture,
	className = "",
}: {
	picture: NonNullable<Picture>;
	className?: string;
}) {
	const shape = `theme-frame w-full rounded-lg border object-cover ${className}`;
	if (picture.kind === "photo")
		return (
			<img
				src={fileOf("site-image", picture.id)}
				alt={picture.alt}
				className={shape}
			/>
		);
	const part = `#svgView(viewBox(${scenes[picture.scene].box}))`;
	return (
		<>
			<img
				src={`/site/commons-day.svg${part}`}
				alt=""
				className={`${shape} dark:hidden`}
			/>
			<img
				src={`/site/commons-night.svg${part}`}
				alt=""
				loading="lazy"
				className={`${shape} hidden dark:block`}
			/>
		</>
	);
}
function Buttons({
	rows,
	lead = false,
}: {
	rows: FilledPage["buttons"];
	lead?: boolean;
}) {
	if (!rows.length) return null;
	return (
		<div className="flex flex-wrap gap-3 pt-1">
			{rows.map((row, index) => (
				<a
					key={row.label + row.href}
					href={row.href}
					className={lead && !index ? primary : button}
				>
					{row.label}
				</a>
			))}
		</div>
	);
}
// A card shows where it leads.
const leads = [
	[/^\/(app|sign-in)/, IconUser],
	[/^\/forms/, IconForms],
	[/^\/(records|documents)/, IconFileText],
	[/^\/contact/, IconMessage],
	[/^\/events/, IconCalendarEvent],
	[/^\/news/, IconNews],
	[/^\/resale/, IconKey],
	[/^https:/, IconExternalLink],
] as const;
const leadOf = (href: string) =>
	leads.find(([start]) => start.test(href))?.[1] ?? IconHome;
const Empty = ({ children }: { children: ReactNode }) => (
	<p className="text-muted-foreground">{children}</p>
);
const More = ({ href, children }: { href: string; children: ReactNode }) => (
	<p className="pt-3">
		<a
			className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
			href={href}
		>
			{children} {arrow}
		</a>
	</p>
);

function Events({ row }: { row: FilledSection & { kind: "events" } }) {
	return (
		<>
			{!row.items.length && (
				<Empty>
					{row.when === "upcoming"
						? "Nothing on the calendar yet. Check back soon."
						: "No earlier meetings to show."}
				</Empty>
			)}
			<ul className="divide-y">
				{row.items.map((item) => (
					<li key={item.id} className="flex gap-4 py-4 first:pt-0 last:pb-0">
						<p
							aria-hidden
							className="h-fit w-14 shrink-0 overflow-hidden rounded-md border bg-background text-center"
						>
							<span className="block bg-sidebar-primary py-0.5 text-xs font-bold uppercase text-sidebar-primary-foreground">
								{item.month}
							</span>
							<span className="block py-1 font-serif text-2xl font-bold leading-tight">
								{item.date}
							</span>
						</p>
						<div className="min-w-0 flex-1 space-y-1">
							<h3 className="text-lg font-semibold leading-snug">
								{item.title}
							</h3>
							<p>{item.when}</p>
							{item.location && (
								<p className="flex gap-1.5 text-muted-foreground">
									<IconMapPin
										className="mt-0.5 shrink-0"
										size={17}
										aria-hidden
									/>
									{item.location}
								</p>
							)}
							{(item.agenda || item.minutes || item.file) && (
								<details>
									<summary className="w-fit cursor-pointer py-1 font-medium text-primary">
										{item.minutes ? "Agenda and minutes" : "Agenda"}
									</summary>
									<div className="space-y-3 py-2">
										<Body text={item.agenda} />
										{item.file && (
											<a className={link} href={item.file.href}>
												{item.file.name}
											</a>
										)}
										{item.minutes && (
											<>
												<h4 className="font-semibold">Approved minutes</h4>
												<Body text={item.minutes} />
											</>
										)}
										{item.decisions.map((entry) => (
											<p key={entry.title + entry.rationale}>
												<strong>
													{entry.title} · {entry.decision}
												</strong>{" "}
												{entry.rationale}
											</p>
										))}
									</div>
								</details>
							)}
							<p className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-sm">
								{row.when === "upcoming" && (
									<a
										className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
										href={fileOf("meeting", item.id, { format: "ics" })}
									>
										<IconCalendarPlus size={17} aria-hidden />
										Add to calendar
									</a>
								)}
								{item.remoteUrl && (
									<a
										className="font-medium text-primary hover:underline"
										href={item.remoteUrl}
										rel="noreferrer"
									>
										Join online
									</a>
								)}
								<a
									className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
									href={fileOf("meeting", item.id, { format: "pdf" })}
								>
									<IconDownload size={17} aria-hidden />
									Meeting packet
								</a>
							</p>
						</div>
					</li>
				))}
			</ul>
			{row.more && <More href="/events">All events</More>}
		</>
	);
}
function News({ row }: { row: FilledSection & { kind: "news" } }) {
	return (
		<>
			{!row.items.length && <Empty>No news right now. Check back soon.</Empty>}
			<div className="divide-y">
				{row.items.map((item) => (
					<article
						key={item.id}
						id={row.full ? item.reference : undefined}
						className={`scroll-mt-4 space-y-1.5 first:pt-0 last:pb-0 ${row.full ? "py-7" : "py-4"}`}
					>
						<p className="flex items-center gap-1.5 text-sm text-muted-foreground">
							{item.pinned && <IconPin size={16} aria-label="Pinned" />}
							{item.date}
						</p>
						<h3
							className={`font-semibold leading-snug ${row.full ? "font-serif text-2xl" : "text-lg"}`}
						>
							{row.full ? (
								item.title
							) : (
								<a className="hover:underline" href={`/news#${item.reference}`}>
									{item.title}
								</a>
							)}
						</h3>
						{row.full ? <Body text={item.body} /> : <p>{item.body}</p>}
					</article>
				))}
			</div>
			{row.more && !row.full && <More href="/news">All news</More>}
		</>
	);
}
function Content({ row }: { row: FilledSection }) {
	switch (row.kind) {
		case "text": {
			const copy = (
				<div className="min-w-0 space-y-4">
					{row.heading && (
						<h2 className="text-2xl font-bold leading-snug">{row.heading}</h2>
					)}
					<Body text={row.text} />
					<Buttons rows={row.buttons} />
				</div>
			);
			if (!row.picture) return copy;
			return (
				<div
					className={
						row.half
							? "space-y-5"
							: "grid items-center gap-6 @3xl:grid-cols-2 @3xl:gap-10"
					}
				>
					<PictureView picture={row.picture} className="aspect-2/1" />
					{copy}
				</div>
			);
		}
		case "cards":
			return (
				<ul className="grid gap-4 @2xl:grid-cols-2 @4xl:grid-cols-3">
					{row.cards.map((item) => {
						const Lead = leadOf(item.href);
						return (
							<li key={item.title + item.href}>
								<a
									href={item.href}
									className={`${card} group flex h-full flex-col gap-2`}
								>
									<span className="mb-1 flex items-center justify-between gap-3 text-primary">
										<span className="grid size-10 place-items-center rounded-md border bg-background">
											<Lead size={22} aria-hidden />
										</span>
										<span className="transition-transform group-hover:translate-x-1 motion-reduce:transition-none">
											{arrow}
										</span>
									</span>
									<span className="text-balance text-lg font-semibold leading-snug group-hover:underline">
										{item.title}
									</span>
									<span className="text-muted-foreground">{item.text}</span>
								</a>
							</li>
						);
					})}
				</ul>
			);
		case "photos":
			return (
				<ul className="grid grid-cols-2 gap-4 @3xl:grid-cols-4">
					{row.photos.map((photo) => (
						<li key={photo.id}>
							<PictureView picture={photo} className="aspect-4/3" />
						</li>
					))}
				</ul>
			);
		case "news":
			return <News row={row} />;
		case "events":
			return <Events row={row} />;
		case "documents":
			return (
				<div className="space-y-6">
					<Body text={row.text} />
					{!row.groups.length && (
						<Empty>Nothing has been released here yet.</Empty>
					)}
					{row.groups.map((group) => (
						<div key={group.path} className="space-y-2">
							{row.groups.length > 1 && (
								<h3 className="text-lg font-semibold">{group.name}</h3>
							)}
							<ul className="divide-y">
								{group.items.map((item) => (
									<li key={item.href}>
										<a
											href={item.href}
											className="group flex items-start gap-3 py-3"
										>
											<IconFileText
												className="mt-0.5 shrink-0 text-primary"
												size={20}
												aria-hidden
											/>
											<span className="min-w-0">
												<span className="block font-medium group-hover:underline">
													{item.name}
												</span>
												<span className="block text-sm text-muted-foreground">
													{item.detail}
												</span>
											</span>
										</a>
									</li>
								))}
							</ul>
							{group.more && (
								<More href={`/records/${group.path}`}>Older documents</More>
							)}
						</div>
					))}
				</div>
			);
		case "forms":
			return (
				<div className="space-y-4">
					<Body text={row.text} />
					{!row.items.length && (
						<Empty>
							This is not online yet. Ask the board and a volunteer will help.
						</Empty>
					)}
					{row.items.map((item) => (
						<div key={item.id} className="space-y-2">
							{row.items.length > 1 && (
								<h3 className="text-lg font-semibold">{item.title}</h3>
							)}
							{item.text && <p>{item.text}</p>}
							{item.until && (
								<p className="text-sm text-muted-foreground">
									Open until {item.until}
								</p>
							)}
							<a href={item.href} className={primary}>
								{item.title}
							</a>
						</div>
					))}
				</div>
			);
		case "contact":
			return (
				<div className="space-y-5">
					<Body text={row.text} />
					{!row.address && !row.email && !row.people.length && (
						<Empty>Contact details have not been added yet.</Empty>
					)}
					{row.address && (
						<div className="flex gap-3">
							<IconMapPin
								className="mt-0.5 shrink-0 text-primary"
								size={20}
								aria-hidden
							/>
							<address className="whitespace-pre-line not-italic">
								{row.address}
							</address>
						</div>
					)}
					{row.email && (
						<div className="flex gap-3">
							<IconMail
								className="mt-0.5 shrink-0 text-primary"
								size={20}
								aria-hidden
							/>
							<a className={link} href={`mailto:${row.email}`}>
								{row.email}
							</a>
						</div>
					)}
					{row.people.map((item) => (
						<div key={item.id} className="space-y-1">
							<h3 className="font-semibold">{item.title}</h3>
							<Body text={item.body} />
							{item.email && (
								<a className={link} href={`mailto:${item.email}`}>
									{item.email}
								</a>
							)}
						</div>
					))}
				</div>
			);
		case "questions":
			return (
				<div className="divide-y">
					{row.items.map((item) => (
						<details key={item.id} className="group py-3 first:pt-0 last:pb-0">
							<summary className="flex cursor-pointer list-none items-start justify-between gap-4 text-lg font-medium hover:underline [&::-webkit-details-marker]:hidden">
								{item.title}
								<IconPlus
									size={20}
									aria-hidden
									className="mt-1 shrink-0 text-primary transition-transform group-open:rotate-45 motion-reduce:transition-none"
								/>
							</summary>
							<div className="max-w-prose pt-2">
								<Body text={item.body} />
							</div>
						</details>
					))}
				</div>
			);
		case "closing":
			return (
				<div className="divide-y">
					{row.items.map((item) => (
						<article
							key={item.id}
							className="space-y-1.5 py-4 first:pt-0 last:pb-0"
						>
							<h3 className="text-lg font-semibold">{item.title}</h3>
							<Body text={item.body} />
						</article>
					))}
				</div>
			);
	}
}
// A list nobody filled yet leaves no empty box behind.
function hidden(row: FilledSection) {
	return (
		((row.kind === "questions" || row.kind === "closing") &&
			!row.items.length) ||
		(row.kind === "events" && row.when === "past" && !row.items.length) ||
		(row.kind === "cards" && !row.cards.length)
	);
}
function SectionView({ row }: { row: FilledSection }) {
	// Cards and photos have frames of their own. So does wide text with a picture.
	const open =
		row.kind === "cards" || row.kind === "photos" || row.kind === "text";
	// Wide questions stand beside their heading.
	const beside = row.kind === "questions" && !row.half && !!row.heading;
	return (
		<BlurFade className={`min-w-0 ${row.half ? "" : "@3xl:col-span-2"}`}>
			<section
				className={`min-w-0 ${beside ? "grid gap-x-10 gap-y-4 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]" : "space-y-4"} ${open && !row.half ? "py-2" : card}`}
			>
				{row.heading && row.kind !== "text" && (
					<h2 className="text-balance text-2xl font-bold leading-snug">
						{row.heading}
					</h2>
				)}
				<Content row={row} />
			</section>
		</BlurFade>
	);
}
export function PageView({
	page,
	home = false,
}: {
	page: FilledPage;
	home?: boolean;
}) {
	const { picture } = page;
	const words = (
		<>
			<div className="text-lg leading-relaxed">
				<Body text={page.intro} />
			</div>
			<Buttons rows={page.buttons} lead />
		</>
	);
	return (
		<div className="mx-auto w-full max-w-6xl space-y-8 px-4 py-6 @2xl:px-6 @2xl:py-8">
			{home && picture ? (
				<div>
					<PictureView
						picture={picture}
						className="aspect-3/2 object-top @2xl:aspect-5/2"
					/>
					<div
						className={`${card} relative mx-3 -mt-10 grid gap-x-10 gap-y-3 @2xl:mx-10 @2xl:-mt-16 @2xl:p-9 @4xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]`}
					>
						<h1 className="text-balance text-3xl font-bold leading-tight tracking-tight @2xl:text-5xl">
							{page.title}
						</h1>
						<div className="space-y-3">{words}</div>
					</div>
				</div>
			) : (
				<div
					className={
						picture
							? "grid items-center gap-6 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] @3xl:gap-10"
							: "max-w-3xl"
					}
				>
					<PageHeading title={page.title}>{words}</PageHeading>
					{picture && <PictureView picture={picture} className="aspect-2/1" />}
				</div>
			)}
			<div className="grid items-start gap-6 @3xl:grid-cols-2">
				{page.sections
					.filter((row) => !hidden(row))
					.map((row, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: the sections of a published page have no other identity
						<SectionView key={index} row={row} />
					))}
			</div>
		</div>
	);
}
