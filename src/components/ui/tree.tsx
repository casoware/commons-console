// Adapted from the ReUI tree, which draws a tree of Headless Tree. See
// THIRD-PARTY-NOTICES.md.
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import type { ItemInstance, TreeInstance } from "@headless-tree/core";
import { IconChevronRight } from "@tabler/icons-react";
import type { ComponentProps } from "react";
import { cn } from "#/lib/utils";

/** The container of a tree that `useTree` of Headless Tree returns. */
export function Tree<T>({
	tree,
	label,
	className,
	...props
}: ComponentProps<"div"> & { tree: TreeInstance<T>; label: string }) {
	return (
		<div
			{...mergeProps<"div">(tree.getContainerProps(label), props)}
			className={cn("flex flex-col outline-none", className)}
		/>
	);
}
/** One entry. `render` makes it a link where it has an address. */
export function TreeItem<T>({
	item,
	expandable,
	className,
	render,
	style,
	...props
}: useRender.ComponentProps<"button"> & {
	item: ItemInstance<T>;
	// Whether something is inside. A folder without children has no arrow.
	expandable: boolean;
}) {
	return useRender({
		defaultTagName: "button",
		render,
		props: mergeProps<"button">(
			{
				...item.getProps(),
				"aria-expanded": expandable ? item.isExpanded() : undefined,
				className: cn("section-link gap-1.5 pr-1.5", className),
				style: {
					...style,
					paddingLeft: `${item.getItemMeta().level * 0.875 + 0.125}rem`,
				},
			},
			props,
		),
	});
}
/** Opens and closes an entry with the pointer. The arrow keys do the same. */
export function TreeToggle<T>({
	item,
	expandable,
}: {
	item: ItemInstance<T>;
	expandable: boolean;
}) {
	return (
		<span
			aria-hidden
			className={cn(
				"grid size-5 shrink-0 place-items-center rounded",
				expandable ? "hover:bg-muted" : "invisible",
			)}
			onClick={(event) => {
				event.preventDefault();
				event.stopPropagation();
				if (item.isExpanded()) item.collapse();
				else item.expand();
			}}
		>
			<IconChevronRight
				size={14}
				className={item.isExpanded() ? "rotate-90" : ""}
			/>
		</span>
	);
}
