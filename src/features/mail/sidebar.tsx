import {
	IconAlertTriangle,
	IconPencil,
	IconSettings,
	IconX,
} from "@tabler/icons-react";
import { useState } from "react";
import { SectionGroup, SectionLink } from "#/components/section";
import { button } from "#/features/account/security";
import { type InboxSearch, mailboxKey } from "./address";
import { type Folder, folders, moreFolders } from "./folders";
import type { Lookup } from "./input";
import { type Inbox, syncStatus, type Update } from "./view";

/** What the sidebar of the inbox offers: mailboxes, folders, tags, searches. */
export function InboxNav({
	data,
	filter,
	settings,
	update,
	compose,
}: {
	data: Inbox;
	filter: Lookup;
	// Whether the page shows the settings of the mailbox.
	settings: boolean;
	update: Update;
	// Missing when this person can write from no mailbox.
	compose?: () => void;
}) {
	const { available, counts, tags, searches } = data;
	const [naming, setNaming] = useState(false);
	const box = available.find((b) => b.id === filter.mailboxId);
	const mailbox = box ? mailboxKey(box, available) : "all";
	const plain = !filter.q && !filter.tag && !settings;
	const entry = (folder: Folder, title: string) => {
		const n = folder in counts ? counts[folder as keyof typeof counts] : 0;
		return (
			<SectionLink
				key={folder}
				to="/app/inbox"
				search={{ folder, mailbox }}
				current={plain && filter.view === folder}
				count={folder === "resolved" ? 0 : n}
				countLabel="conversations"
			>
				{title}
			</SectionLink>
		);
	};
	const managed = available.filter((b) => b.manage && (!box || b === box));
	const kept = { mailboxId: filter.mailboxId, view: filter.view } as const;
	return (
		<>
			{compose && (
				<button
					type="button"
					className={`${button} mb-4 w-full gap-2`}
					onClick={compose}
				>
					<IconPencil size={16} aria-hidden />
					Compose
				</button>
			)}
			{available.length > 1 && (
				<SectionGroup title="Mailboxes">
					<SectionLink
						to="/app/inbox"
						search={{ folder: filter.view, mailbox: "all" }}
						current={!box}
					>
						All mailboxes
					</SectionLink>
					{available.map((b) => {
						const sync = syncStatus(b);
						return (
							<SectionLink
								key={b.id}
								to="/app/inbox"
								search={{
									folder: filter.view,
									mailbox: mailboxKey(b, available),
								}}
								current={b === box}
								icon={sync.warning ? IconAlertTriangle : undefined}
								title={`${b.address}\n${sync.text}`}
								count={b.open}
								countLabel="open"
							>
								{b.title}
							</SectionLink>
						);
					})}
				</SectionGroup>
			)}
			<SectionGroup title="Folders">
				{Object.entries(folders).map(([id, title]) =>
					entry(id as Folder, title),
				)}
			</SectionGroup>
			<SectionGroup title="More">
				{Object.entries(moreFolders).map(([id, title]) =>
					entry(id as Folder, title),
				)}
			</SectionGroup>
			{tags.length > 0 && (
				<SectionGroup title="Tags">
					{tags.map(({ tag, n }) => (
						<SectionLink
							key={tag}
							to="/app/inbox"
							search={{ folder: "all", mailbox, tag }}
							current={!settings && filter.tag === tag}
							count={n}
							countLabel="not closed"
						>
							{tag}
						</SectionLink>
					))}
				</SectionGroup>
			)}
			{(searches.length > 0 || !plain) && !settings && (
				<SectionGroup title="Saved searches">
					{searches.map((saved) => {
						const at = available.find((b) => b.id === saved.mailboxId);
						const search: InboxSearch = {
							folder: saved.view,
							mailbox: at ? mailboxKey(at, available) : "all",
							...(saved.q ? { q: saved.q } : {}),
							...(saved.tag ? { tag: saved.tag } : {}),
						};
						return (
							<div key={saved.id} className="group flex items-center">
								<SectionLink
									to="/app/inbox"
									search={search}
									current={
										filter.q === saved.q &&
										filter.view === saved.view &&
										(filter.tag ?? null) === saved.tag &&
										(filter.mailboxId ?? null) === saved.mailboxId
									}
								>
									{saved.name}
								</SectionLink>
								<button
									type="button"
									className="icon-button size-7 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
									aria-label={`Remove the saved search ${saved.name}`}
									title="Remove"
									onClick={() =>
										update({ kind: "dropSearch", searchId: saved.id })
									}
								>
									<IconX size={14} aria-hidden />
								</button>
							</div>
						);
					})}
					{!plain &&
						(naming ? (
							<form
								className="flex items-center gap-1 px-2.5 py-1"
								onSubmit={async (event) => {
									event.preventDefault();
									const name = String(
										new FormData(event.currentTarget).get("name") ?? "",
									).trim();
									if (
										await update({
											kind: "keepSearch",
											name,
											within: { ...kept, q: filter.q, tag: filter.tag },
										})
									)
										setNaming(false);
								}}
							>
								<input
									// biome-ignore lint/a11y/noAutofocus: opened to type the name
									autoFocus
									name="name"
									className="field w-full min-w-0"
									aria-label="Name of this search"
									placeholder="Name"
									defaultValue={filter.q || filter.tag}
									required
									maxLength={60}
									onKeyDown={(event) => {
										if (event.key === "Escape") setNaming(false);
									}}
								/>
								<button type="submit" className="px-1 text-sm underline">
									Save
								</button>
							</form>
						) : (
							<button
								type="button"
								className="px-2.5 py-1 text-sm underline underline-offset-4"
								onClick={() => setNaming(true)}
							>
								Save this search
							</button>
						))}
				</SectionGroup>
			)}
			{managed.length > 0 && (
				<SectionGroup title={managed.length > 1 ? "Mailbox settings" : ""}>
					{managed.map((b) => (
						<SectionLink
							key={b.id}
							to="/app/inbox"
							search={{
								mailbox: mailboxKey(b, available),
								view: "settings",
							}}
							icon={managed.length > 1 ? undefined : IconSettings}
							current={settings && b === box}
							count={b.held}
							countLabel="set aside"
						>
							{managed.length > 1 ? b.title : "Mailbox settings"}
						</SectionLink>
					))}
				</SectionGroup>
			)}
		</>
	);
}
