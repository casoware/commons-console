// Adapted from the ReUI kanban, on dnd-kit. See THIRD-PARTY-NOTICES.md.
import {
	type Announcements,
	closestCenter,
	DndContext,
	DragOverlay,
	KeyboardSensor,
	MouseSensor,
	pointerWithin,
	TouchSensor,
	useDraggable,
	useDroppable,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import { IconGripVertical } from "@tabler/icons-react";
import { type ReactNode, useId, useState } from "react";
import { cn } from "#/lib/utils";

export type KanbanColumn<C extends string> = { id: C; title: string };
type Cards<T, C extends string> = {
	columns: KanbanColumn<C>[];
	items: T[];
	itemId: (item: T) => string;
	/** What the screen reader calls a card. */
	itemName: (item: T) => string;
	columnOf: (item: T) => C;
	/** Whether this person may move the card at all. */
	movable: (item: T) => boolean;
	onMove: (item: T, to: C) => void;
	children: (item: T) => ReactNode;
};

/**
 * Records in columns by their state. A card goes to another column by pointer or
 * touch, or from its handle with Space, the arrow keys and Space again. The
 * order inside a column is the one of the list and nobody sets it here.
 */
export function Kanban<T, C extends string>({
	columns,
	items,
	itemId,
	itemName,
	columnOf,
	movable,
	onMove,
	children,
}: Cards<T, C>) {
	const [active, setActive] = useState<string>();
	const sensors = useSensors(
		useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
		useSensor(TouchSensor, {
			activationConstraint: { delay: 250, tolerance: 5 },
		}),
		useSensor(KeyboardSensor, {
			// From column to column, not by pixels.
			coordinateGetter: (event, { context, currentCoordinates }) => {
				const step =
					event.code === "ArrowRight" || event.code === "ArrowDown"
						? 1
						: event.code === "ArrowLeft" || event.code === "ArrowUp"
							? -1
							: 0;
				if (!step) return;
				event.preventDefault();
				const at = columns.findIndex(
					({ id }) => id === (context.over?.id ?? context.active?.data.current),
				);
				const next = columns[at + step];
				const rect = next && context.droppableRects.get(next.id);
				return rect
					? { x: rect.left + 8, y: rect.top + 40 }
					: currentCoordinates;
			},
		}),
	);
	const find = (id: unknown) => items.find((item) => itemId(item) === id);
	const name = (id: unknown) => {
		const item = find(id);
		return item === undefined ? "The card" : itemName(item);
	};
	const title = (id: unknown) => columns.find((one) => one.id === id)?.title;
	const say: Announcements = {
		onDragStart: ({ active }) => `Picked up ${name(active.id)}.`,
		onDragOver: ({ active, over }) =>
			over ? `${name(active.id)} is over ${title(over.id)}.` : undefined,
		onDragEnd: ({ active, over }) =>
			over
				? `${name(active.id)} was dropped on ${title(over.id)}.`
				: `${name(active.id)} stays where it was.`,
		onDragCancel: ({ active }) => `${name(active.id)} stays where it was.`,
	};
	const held = find(active);
	return (
		<DndContext
			id={useId()}
			sensors={sensors}
			collisionDetection={(args) =>
				args.pointerCoordinates ? pointerWithin(args) : closestCenter(args)
			}
			accessibility={{
				announcements: say,
				screenReaderInstructions: {
					draggable:
						"Press Space to pick the card up, the arrow keys to choose a column, Space to drop it and Escape to leave it where it was.",
				},
			}}
			onDragStart={({ active }) => setActive(String(active.id))}
			onDragCancel={() => setActive(undefined)}
			onDragEnd={({ active, over }) => {
				setActive(undefined);
				const item = find(active.id);
				const to = columns.find((one) => one.id === over?.id)?.id;
				if (item !== undefined && to && to !== columnOf(item)) onMove(item, to);
			}}
		>
			<div className="grid auto-cols-[minmax(15rem,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2">
				{columns.map((column) => {
					const rows = items.filter((item) => columnOf(item) === column.id);
					return (
						<Column key={column.id} column={column} count={rows.length}>
							{rows.map((item) => (
								<Card
									key={itemId(item)}
									id={itemId(item)}
									name={itemName(item)}
									column={column.id}
									movable={movable(item)}
								>
									{children(item)}
								</Card>
							))}
						</Column>
					);
				})}
			</div>
			<DragOverlay dropAnimation={null}>
				{held !== undefined && (
					<div className={cn(card, "cursor-grabbing pl-6 shadow-lg")}>
						{children(held)}
					</div>
				)}
			</DragOverlay>
		</DndContext>
	);
}
const card = "relative border bg-card px-2.5 py-2 text-sm";
function Column({
	column,
	count,
	children,
}: {
	column: KanbanColumn<string>;
	count: number;
	children: ReactNode;
}) {
	const { setNodeRef, isOver } = useDroppable({ id: column.id });
	const id = useId();
	return (
		<section
			ref={setNodeRef}
			aria-labelledby={id}
			className={cn(
				"flex min-h-40 min-w-0 flex-col gap-2 border-t-2 bg-muted/40 p-2",
				isOver && "border-primary bg-muted",
			)}
		>
			<h2 id={id} className="flex items-baseline gap-2 text-sm font-semibold">
				{column.title}
				<span className="text-xs font-normal tabular-nums text-muted-foreground">
					{count}
				</span>
			</h2>
			<ul className="space-y-1.5">{children}</ul>
		</section>
	);
}
function Card({
	id,
	name,
	column,
	movable,
	children,
}: {
	id: string;
	name: string;
	column: string;
	movable: boolean;
	children: ReactNode;
}) {
	const { setNodeRef, setActivatorNodeRef, attributes, listeners, isDragging } =
		useDraggable({ id, data: column as never, disabled: !movable });
	return (
		<li
			ref={setNodeRef}
			{...listeners}
			className={cn(
				card,
				movable && "cursor-grab pl-6",
				isDragging && "opacity-40",
			)}
		>
			{movable && (
				<button
					type="button"
					ref={setActivatorNodeRef}
					{...attributes}
					aria-label={`Move ${name}`}
					title="Move"
					className="absolute top-1.5 left-0.5 grid size-5 cursor-grab place-items-center text-muted-foreground"
				>
					<IconGripVertical size={14} aria-hidden />
				</button>
			)}
			{children}
		</li>
	);
}
