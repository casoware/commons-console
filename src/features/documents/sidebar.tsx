import {
	IconAlarm,
	IconArchive,
	IconChecklist,
	IconFolderPlus,
	IconHome,
	IconWorldShare,
} from "@tabler/icons-react";
import { SectionGroup, SectionLink } from "#/components/section";
import { at } from "./address";
import { useDesk } from "./desk";
import { FolderTree } from "./tree";

/** The folders of the library and the lists that go across them. */
export function LibraryNav({ current }: { current: string | null }) {
	const { data, search, open } = useDesk();
	const { rights, board, shared, due } = data;
	const { view } = search;
	return (
		<>
			<SectionGroup
				title="Folders"
				action={
					rights.folders && (
						<button
							type="button"
							className="icon-button size-7"
							aria-label="New folder"
							title="New folder"
							onClick={() => open({ kind: "create", parentId: current })}
						>
							<IconFolderPlus size={16} aria-hidden />
						</button>
					)
				}
			>
				<FolderTree current={view || search.q ? "none" : current} />
			</SectionGroup>
			{(shared > 0 || board || rights.evidence.length > 0) && (
				<SectionGroup title="Lists">
					{shared > 0 && (
						<SectionLink
							{...at("", { view: "shared" })}
							icon={IconHome}
							current={view === "shared"}
							count={shared}
							countLabel="documents"
						>
							Shared with my home
						</SectionLink>
					)}
					{board && (
						<>
							<SectionLink
								{...at("", { view: "open" })}
								icon={IconWorldShare}
								current={view === "open"}
								title="Everything that somebody besides the board can open"
							>
								Open to others
							</SectionLink>
							<SectionLink
								{...at("", { view: "due" })}
								icon={IconAlarm}
								current={view === "due"}
								count={due}
								countLabel="due"
							>
								Reminders due
							</SectionLink>
							<SectionLink
								{...at("", { view: "checklist" })}
								icon={IconChecklist}
								current={view === "checklist"}
							>
								Checklist
							</SectionLink>
						</>
					)}
					{rights.evidence.length > 0 && (
						<SectionLink
							{...at("", { view: "evidence" })}
							icon={IconArchive}
							current={view === "evidence"}
							count={rights.evidence.length}
							countLabel="kinds"
						>
							Earlier evidence
						</SectionLink>
					)}
				</SectionGroup>
			)}
		</>
	);
}
