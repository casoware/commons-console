import { IconSearch } from "@tabler/icons-react";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { useKeys } from "#/components/split-view";
import { type Group, jumpsIn } from "../navigation";

/** Goes to any screen by typing a part of its name, or searches the inbox. */
export function Jump({ groups }: { groups: Group[] }) {
	const router = useRouter();
	const dialog = useRef<HTMLDialogElement>(null);
	const id = useId();
	const [text, setText] = useState("");
	const [at, setAt] = useState(0);
	const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
	const all = groups.flatMap((group) =>
		jumpsIn(group).map((jump) => ({ ...jump, group: group.title })),
	);
	const found = all.filter(({ label, group }) => {
		const name = `${group} ${label}`.toLowerCase();
		return words.every((word) => name.includes(word));
	});
	const q = text.trim().slice(0, 120);
	if (q && all.some((jump) => jump.to === "/app/inbox"))
		found.push({
			to: "/app/inbox",
			search: { folder: "all", q },
			label: `Search conversations for “${q}”`,
			group: "Inbox",
		});
	const chosen = Math.min(at, found.length - 1);
	const show = () => {
		setText("");
		setAt(0);
		dialog.current?.showModal();
	};
	useKeys({ "/": show });
	useEffect(() => {
		const press = (event: KeyboardEvent) => {
			if (event.key !== "k" || !(event.ctrlKey || event.metaKey)) return;
			event.preventDefault();
			if (dialog.current?.open) dialog.current.close();
			else show();
		};
		window.addEventListener("keydown", press);
		return () => window.removeEventListener("keydown", press);
	});
	const go = (index: number) => {
		const jump = found[index];
		if (!jump) return;
		dialog.current?.close();
		void router.navigate({ to: jump.to, search: jump.search ?? {} });
	};
	return (
		<>
			<button
				type="button"
				className="flex min-h-9 items-center gap-2 rounded-lg text-sm text-muted-foreground max-md:size-9 max-md:justify-center max-md:hover:bg-muted md:w-56 md:border md:bg-background md:px-2.5 lg:w-72"
				title="Search or jump (Ctrl K or /)"
				onClick={show}
			>
				<IconSearch size={17} aria-hidden />
				<span className="max-md:sr-only">Search or jump</span>
				<kbd className="ml-auto font-sans text-xs max-md:hidden">Ctrl K</kbd>
			</button>
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it */}
			<dialog
				ref={dialog}
				aria-label="Search or jump"
				className="mx-auto mt-[12vh] w-[min(94vw,34rem)] rounded-lg border bg-popover text-popover-foreground shadow-lg backdrop:bg-black/40"
				onClick={(event) => {
					if (event.target === dialog.current) dialog.current.close();
				}}
			>
				<input
					// biome-ignore lint/a11y/noAutofocus: the dialog is only this field
					autoFocus
					type="text"
					role="combobox"
					aria-label="Screen or search words"
					aria-expanded
					aria-autocomplete="list"
					aria-controls={id}
					aria-activedescendant={found.length ? `${id}-${chosen}` : undefined}
					autoComplete="off"
					className="w-full border-b bg-transparent px-4 py-3 outline-none"
					placeholder="Screen or search words"
					value={text}
					onChange={(event) => {
						setText(event.target.value);
						setAt(0);
					}}
					onKeyDown={(event) => {
						const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
						if (step && found.length) {
							event.preventDefault();
							setAt((chosen + step + found.length) % found.length);
						}
						if (event.key === "Enter") {
							event.preventDefault();
							go(chosen);
						}
					}}
				/>
				<div
					id={id}
					role="listbox"
					aria-label="Results"
					className="max-h-[50vh] overflow-y-auto p-1.5 text-sm"
				>
					{found.map((jump, index) => (
						// biome-ignore lint/a11y/useKeyWithClickEvents: the field above has the keys
						<div
							key={`${jump.to} ${jump.label}`}
							id={`${id}-${index}`}
							role="option"
							tabIndex={-1}
							aria-selected={index === chosen}
							ref={(row) => {
								if (index === chosen) row?.scrollIntoView({ block: "nearest" });
							}}
							className="flex cursor-pointer items-center justify-between gap-3 rounded px-2.5 py-2 aria-selected:bg-accent aria-selected:text-accent-foreground"
							onMouseMove={() => setAt(index)}
							onClick={() => go(index)}
						>
							<span className="min-w-0 truncate">{jump.label}</span>
							{jump.group !== jump.label && (
								<span className="shrink-0 text-xs text-muted-foreground">
									{jump.group}
								</span>
							)}
						</div>
					))}
					{!found.length && (
						<p className="px-2.5 py-2 text-muted-foreground">Nothing found.</p>
					)}
				</div>
			</dialog>
		</>
	);
}
