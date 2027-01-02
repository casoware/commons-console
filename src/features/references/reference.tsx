import { IconCopy, IconLink } from "@tabler/icons-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { type ComponentProps, type ReactNode, useEffect, useRef } from "react";
import { toast } from "sonner";
import { addressOf, type Place, pathOf, placeOfReference } from "./kinds";
import { nameOf } from "./names";
import { useOpened, useOpenRecord } from "./record";

type LinkProps = Pick<
	ComponentProps<"a">,
	"className" | "children" | "title" | "aria-current"
>;
/** A link that opens one record on its screen, with an address to share. */
export function RecordLink({
	id,
	from,
	...props
}: {
	id: string;
	// What the page starts from. See `useOrigin`.
	from?: string;
} & LinkProps) {
	const address = addressOf(nameOf(id) ?? "");
	// Without a reference there is no screen for it.
	return address ? (
		<Link {...props} {...address} state={from ? { from } : undefined} />
	) : (
		<span {...props} />
	);
}

// What stays in the address when a record opens from a list: what the list is
// narrowed to, and its page where that is not the one of the record.
const without = (search: Record<string, unknown>, place: Place) =>
	Object.fromEntries(
		Object.entries(search).filter(([key, value]) => {
			if (key !== "view" && key !== "section") return true;
			return !!place.page && place.page[key] !== value;
		}),
	);
/** A record in a list, which opens it on the same page. */
export function RowLink({
	id,
	version,
	...props
}: { id: string; version?: number } & LinkProps) {
	const reference = nameOf(id) ?? "";
	const address = addressOf(reference);
	const place = placeOfReference(reference);
	return address && place ? (
		<Link
			{...props}
			{...address}
			search={
				((search: Record<string, unknown>) => without(search, place)) as never
			}
			resetScroll={false}
		/>
	) : (
		<span {...props} />
	);
}
/**
 * Closes the open record and shows the page that it is on, narrowed to what the
 * record alone said until now.
 */
export function useBackToList() {
	const navigate = useNavigate();
	const open = useOpenRecord();
	return (at?: Record<string, string | undefined>) => {
		const place = open && placeOfReference(open.reference);
		if (!place) return;
		// The server knows better than the kind, such as for a draft.
		const [key = "view"] = Object.keys(place.page ?? {});
		const page: Record<string, string> = open.page ? { [key]: open.page } : {};
		void navigate({
			to: place.to,
			search: ((search: Record<string, unknown>) => ({
				...search,
				...at,
				// A screen may say that its address names no page.
				...Object.fromEntries(
					Object.entries(page).filter(([key]) => !search[key]),
				),
				version: undefined,
			})) as never,
			resetScroll: false,
		});
	};
}

export const copy = (text: string) =>
	navigator.clipboard.writeText(text).then(
		() => toast.success("Copied"),
		() => toast.error("Copy failed"),
	);
/**
 * An entry of a plain list that an address can name. It is marked and comes
 * into view.
 */
export function RecordItem({
	id,
	className = "",
	...props
}: { id: string } & Omit<ComponentProps<"li">, "id">) {
	const open = useOpenRecord()?.id === id;
	const item = useRef<HTMLLIElement>(null);
	useEffect(() => {
		if (open) item.current?.scrollIntoView({ block: "center" });
	}, [open]);
	return (
		<li
			{...props}
			ref={item}
			aria-current={open ? "true" : undefined}
			className={`${className} ${open ? "rounded-lg bg-muted px-2" : ""}`}
		/>
	);
}
/** The same for an entry that opens in its place. */
export function RecordDetails({
	id,
	children,
	...props
}: {
	// Missing where the address opens the record elsewhere on the page.
	id?: string;
} & Omit<ComponentProps<"details">, "id" | "open">) {
	const named = useOpenRecord()?.id;
	const open = !!named && named === id;
	const item = useRef<HTMLDetailsElement>(null);
	useEffect(() => {
		if (open) item.current?.scrollIntoView({ block: "center" });
	}, [open]);
	return (
		<details {...props} ref={item} open={open}>
			{children}
		</details>
	);
}
const small = "icon-button size-7 min-h-0 min-w-0";
/**
 * What people call the record, with buttons to copy that or a link to it. A
 * superuser can also copy the internal identifier, which support may ask for.
 */
export function Reference({
	id,
	children,
}: {
	id: string;
	// What is said before it instead of the kind of record.
	children?: ReactNode;
}) {
	const reference = nameOf(id);
	const open = useOpened();
	if (!reference) return null;
	const place = placeOfReference(reference);
	return (
		<span className="inline-flex flex-wrap items-center gap-1 text-sm print:gap-2">
			<span className="text-muted-foreground">{children ?? place?.label}</span>
			<span className="font-medium whitespace-nowrap tabular-nums">
				{reference}
			</span>
			<button
				type="button"
				className={`${small} print:hidden`}
				aria-label={`Copy ${reference}`}
				title="Copy the reference"
				onClick={() => copy(reference)}
			>
				<IconCopy size={15} aria-hidden />
			</button>
			{place && (
				<button
					type="button"
					className={`${small} print:hidden`}
					aria-label={`Copy a link to ${reference}`}
					title="Copy a link"
					onClick={() => copy(location.origin + pathOf(reference))}
				>
					<IconLink size={15} aria-hidden />
				</button>
			)}
			{open?.id === id && open.superuser && (
				<details className="print:hidden">
					<summary className="cursor-pointer text-xs text-muted-foreground">
						Details
					</summary>
					<button
						type="button"
						className="text-xs underline"
						onClick={() => copy(id)}
					>
						Copy the internal identifier
					</button>
				</details>
			)}
		</span>
	);
}
