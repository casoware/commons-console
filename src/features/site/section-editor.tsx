import {
	IconArrowDown,
	IconArrowUp,
	IconPlus,
	IconTrash,
} from "@tabler/icons-react";
import { ClientOnly } from "@tanstack/react-router";
import { lazy, type ReactNode, Suspense, useState } from "react";
import { DialogButton, useClose } from "#/components/dialog";
import { categories } from "../documents/input";
import { templates } from "../forms/templates";
import {
	type Button,
	type Kind,
	kinds,
	type PageContent,
	pageList,
	type Section,
} from "./pages";
import { type Library, PhotoField, PictureField } from "./picture-field";
import { button, field, panel } from "./published";

const RichField = lazy(() => import("./rich-field"));

export type Choices = {
	pages: Record<(typeof pageList)[number], string>;
	forms: { id: string; title: string }[];
	library: Library;
};
// Forms that visitors can usually be asked for, by what they are for. The
// choice stays right when a new version of the form is published.
const openForms = templates.filter((row) =>
	["contact", "registration", "closing", "service", "volunteer"].includes(
		row.key,
	),
);
function formChoices({ forms }: Choices) {
	return [
		...openForms.map((row) => ({ value: row.key, label: row.title })),
		...forms.map((row) => ({
			value: row.id,
			label: `${row.title} (this form only)`,
		})),
	];
}
const order = <T,>(rows: T[], from: number, by: number) => {
	const next = [...rows];
	const [row] = next.splice(from, 1);
	next.splice(from + by, 0, row);
	return next;
};
const replace = <T,>(rows: T[], at: number, row: T) =>
	rows.map((old, index) => (index === at ? row : old));

export function Arrange({
	name,
	index,
	count,
	move,
	remove,
}: {
	name: string;
	index: number;
	count: number;
	move: (by: number) => void;
	remove?: () => void;
}) {
	const icon =
		"rounded-md border bg-card p-2 hover:bg-muted disabled:opacity-40";
	return (
		<span className="flex shrink-0 gap-1">
			<button
				type="button"
				className={icon}
				disabled={!index}
				aria-label={`Move ${name} up`}
				title="Move up"
				onClick={() => move(-1)}
			>
				<IconArrowUp size={16} aria-hidden />
			</button>
			<button
				type="button"
				className={icon}
				disabled={index === count - 1}
				aria-label={`Move ${name} down`}
				title="Move down"
				onClick={() => move(1)}
			>
				<IconArrowDown size={16} aria-hidden />
			</button>
			{remove && (
				<button
					type="button"
					className={icon}
					aria-label={`Remove ${name}`}
					title="Remove"
					onClick={remove}
				>
					<IconTrash size={16} aria-hidden />
				</button>
			)}
		</span>
	);
}
export function TextField({
	label,
	value,
	set,
	length = 120,
}: {
	label: string;
	value: string;
	set: (value: string) => void;
	length?: number;
}) {
	return (
		<label className="block min-w-0">
			{label}
			<input
				className={field}
				maxLength={length}
				value={value}
				onChange={(event) => set(event.target.value)}
			/>
		</label>
	);
}
export function WordsField({
	id,
	label,
	value,
	set,
}: {
	id: string;
	label: string;
	value: string;
	set: (value: string) => void;
}) {
	const loading = <p role="status">Loading the editor…</p>;
	return (
		// biome-ignore lint/a11y/useSemanticElements: the editor brings its own controls
		<div role="group" aria-label={label} className="min-w-0 space-y-1">
			<span>{label}</span>
			<div className="rounded-lg border bg-background">
				<ClientOnly fallback={loading}>
					<Suspense fallback={loading}>
						<RichField id={id} value={value} set={set} />
					</Suspense>
				</ClientOnly>
			</div>
		</div>
	);
}
function TargetField({
	value,
	set,
	choices,
}: {
	value: Button["target"];
	set: (value: Button["target"]) => void;
	choices: Choices;
}) {
	const forms = formChoices(choices);
	const fixed = [
		...pageList.map((page) => ({
			value: `page:${page}`,
			label: choices.pages[page],
		})),
		{ value: "sign-in", label: "Sign in" },
		{ value: "records", label: "Search of public documents" },
	];
	const outside =
		!value.startsWith("form:") && !fixed.some((row) => row.value === value);
	const gone =
		value.startsWith("form:") &&
		!forms.some((row) => `form:${row.value}` === value);
	return (
		<div className="grid min-w-0 gap-3 sm:grid-cols-2">
			<label className="min-w-0">
				Goes to
				<select
					className={field}
					value={outside ? "" : value}
					onChange={(event) =>
						set((event.target.value || "https://") as Button["target"])
					}
				>
					<optgroup label="This website">
						{fixed.map((row) => (
							<option key={row.value} value={row.value}>
								{row.label}
							</option>
						))}
					</optgroup>
					<optgroup label="Forms">
						{forms.map((row) => (
							<option key={row.value} value={`form:${row.value}`}>
								{row.label}
							</option>
						))}
						{gone && <option value={value}>A form that is closed now</option>}
					</optgroup>
					<option value="">Another website…</option>
				</select>
			</label>
			{outside && (
				<label className="min-w-0">
					Address, starting with https://
					<input
						type="url"
						className={field}
						maxLength={1000}
						value={value}
						onChange={(event) => set(event.target.value as Button["target"])}
					/>
				</label>
			)}
		</div>
	);
}
export function ButtonsField({
	value,
	set,
	choices,
}: {
	value: Button[];
	set: (value: Button[]) => void;
	choices: Choices;
}) {
	return (
		<fieldset className="min-w-0 space-y-3">
			<legend className="mb-1">Buttons</legend>
			{value.map((row, index) => (
				<div
					// biome-ignore lint/suspicious/noArrayIndexKey: every control in the row is controlled
					key={index}
					className="flex flex-wrap items-end gap-3 border-l-2 pl-3"
				>
					<div className="min-w-40 flex-1">
						<TextField
							label="Button text"
							length={60}
							value={row.label}
							set={(label) => set(replace(value, index, { ...row, label }))}
						/>
					</div>
					<div className="min-w-48 flex-2">
						<TargetField
							value={row.target}
							choices={choices}
							set={(target) => set(replace(value, index, { ...row, target }))}
						/>
					</div>
					<Arrange
						name={row.label || "button"}
						index={index}
						count={value.length}
						move={(by) => set(order(value, index, by))}
						remove={() => set(value.filter((_, at) => at !== index))}
					/>
				</div>
			))}
			{value.length < 4 && (
				<button
					type="button"
					className={button}
					onClick={() => set([...value, { label: "", target: "page:contact" }])}
				>
					<IconPlus size={16} aria-hidden /> Add a button
				</button>
			)}
		</fieldset>
	);
}
function Check({
	children,
	value,
	set,
}: {
	children: ReactNode;
	value: boolean;
	set: (value: boolean) => void;
}) {
	return (
		<label className="flex items-center gap-2">
			<input
				type="checkbox"
				checked={value}
				onChange={(event) => set(event.target.checked)}
			/>
			{children}
		</label>
	);
}
function CountField({
	value,
	set,
	label,
}: {
	value: number;
	set: (value: number) => void;
	label: string;
}) {
	return (
		<label className="block w-40">
			{label}
			<input
				type="number"
				min={1}
				max={20}
				className={field}
				value={value || ""}
				onChange={(event) => set(event.target.valueAsNumber || 0)}
			/>
		</label>
	);
}
const categoryLabels: Record<(typeof categories)[number], string> = {
	rules: "Rules",
	policies: "Policies",
	minutes: "Minutes",
	budgets: "Budgets",
	insurance: "Insurance",
	contracts: "Contracts",
	forms: "Printable forms",
	other: "Other",
};
function Pick<T extends string>({
	legend,
	rows,
	value,
	set,
}: {
	legend: string;
	rows: { value: T; label: string }[];
	value: T[];
	set: (value: T[]) => void;
}) {
	return (
		<fieldset>
			<legend className="mb-1">{legend}</legend>
			<div className="flex flex-wrap gap-x-4 gap-y-2">
				{rows.map((row) => (
					<Check
						key={row.value}
						value={value.includes(row.value)}
						set={(on) =>
							set(
								on
									? [...value, row.value]
									: value.filter((old) => old !== row.value),
							)
						}
					>
						{row.label}
					</Check>
				))}
			</div>
		</fieldset>
	);
}
export const blank = (kind: Kind): Section => {
	const base = { heading: "", half: false };
	switch (kind) {
		case "text":
			return { kind, ...base, text: "", picture: null, buttons: [] };
		case "cards":
			return {
				kind,
				...base,
				cards: [{ title: "", text: "", target: "page:contact" }],
			};
		case "photos":
			return { kind, ...base, photos: [{ kind: "photo", id: "", alt: "" }] };
		case "news":
			return { kind, ...base, heading: "News", count: 3, full: false };
		case "events":
			return {
				kind,
				...base,
				heading: "Coming up",
				when: "upcoming",
				count: 3,
			};
		case "documents":
			return {
				kind,
				...base,
				heading: "Documents",
				text: "",
				categories: [],
				count: 10,
			};
		case "forms":
			return { kind, ...base, heading: "Forms", text: "", forms: [] };
		case "contact":
			return {
				kind,
				...base,
				heading: "Contact",
				text: "",
				address: true,
				email: false,
				people: true,
			};
		case "questions":
			return { kind, ...base, heading: "Questions and answers" };
		case "closing":
			return { kind, ...base, heading: "Closing information" };
	}
};
function Fields({
	id,
	row,
	set,
	choices,
}: {
	id: string;
	row: Section;
	set: (row: Section) => void;
	choices: Choices;
}) {
	const words = (row: Extract<Section, { text: string }>) => (
		<WordsField
			id={id}
			label="Text"
			value={row.text}
			set={(text) => set({ ...row, text })}
		/>
	);
	switch (row.kind) {
		case "text":
			return (
				<>
					{words(row)}
					<PictureField
						value={row.picture}
						set={(picture) => set({ ...row, picture })}
						library={choices.library}
					/>
					<ButtonsField
						value={row.buttons}
						set={(buttons) => set({ ...row, buttons })}
						choices={choices}
					/>
				</>
			);
		case "cards":
			return (
				<div className="space-y-4">
					{row.cards.map((item, index) => {
						const change = (next: Partial<typeof item>) =>
							set({
								...row,
								cards: replace(row.cards, index, { ...item, ...next }),
							});
						return (
							<div
								// biome-ignore lint/suspicious/noArrayIndexKey: every control in the row is controlled
								key={index}
								className="space-y-3 border-l-2 pl-3"
							>
								<div className="flex items-end gap-3">
									<div className="min-w-0 flex-1">
										<TextField
											label="Card title"
											length={60}
											value={item.title}
											set={(title) => change({ title })}
										/>
									</div>
									<Arrange
										name={item.title || "card"}
										index={index}
										count={row.cards.length}
										move={(by) =>
											set({ ...row, cards: order(row.cards, index, by) })
										}
										remove={() =>
											set({
												...row,
												cards: row.cards.filter((_, at) => at !== index),
											})
										}
									/>
								</div>
								<TextField
									label="Card text"
									length={300}
									value={item.text}
									set={(text) => change({ text })}
								/>
								<TargetField
									value={item.target}
									set={(target) => change({ target })}
									choices={choices}
								/>
							</div>
						);
					})}
					{row.cards.length < 6 && (
						<button
							type="button"
							className={button}
							onClick={() =>
								set({
									...row,
									cards: [
										...row.cards,
										{ title: "", text: "", target: "page:contact" },
									],
								})
							}
						>
							<IconPlus size={16} aria-hidden /> Add a card
						</button>
					)}
				</div>
			);
		case "photos":
			return (
				<div className="space-y-4">
					{row.photos.map((item, index) => (
						<div
							// biome-ignore lint/suspicious/noArrayIndexKey: every control in the row is controlled
							key={index}
							className="space-y-3 border-l-2 pl-3"
						>
							<PhotoField
								value={item}
								library={choices.library}
								set={(photo) =>
									set({ ...row, photos: replace(row.photos, index, photo) })
								}
							/>
							<Arrange
								name={item.alt || "photo"}
								index={index}
								count={row.photos.length}
								move={(by) =>
									set({ ...row, photos: order(row.photos, index, by) })
								}
								remove={() =>
									set({
										...row,
										photos: row.photos.filter((_, at) => at !== index),
									})
								}
							/>
						</div>
					))}
					{row.photos.length < 8 && (
						<button
							type="button"
							className={button}
							onClick={() =>
								set({
									...row,
									photos: [...row.photos, { kind: "photo", id: "", alt: "" }],
								})
							}
						>
							<IconPlus size={16} aria-hidden /> Add a photo
						</button>
					)}
				</div>
			);
		case "news":
			return (
				<div className="flex flex-wrap items-end gap-5">
					<CountField
						label="How many"
						value={row.count}
						set={(count) => set({ ...row, count })}
					/>
					<Check value={row.full} set={(full) => set({ ...row, full })}>
						Show the whole text
					</Check>
				</div>
			);
		case "events":
			return (
				<div className="flex flex-wrap items-end gap-5">
					<label>
						Show
						<select
							className={field}
							value={row.when}
							onChange={(event) =>
								set({ ...row, when: event.target.value as typeof row.when })
							}
						>
							<option value="upcoming">Coming events</option>
							<option value="past">Earlier events</option>
						</select>
					</label>
					<CountField
						label="How many"
						value={row.count}
						set={(count) => set({ ...row, count })}
					/>
				</div>
			);
		case "documents":
			return (
				<>
					{words(row)}
					<Pick
						legend="Kinds of documents. Choose none to show all."
						rows={categories.map((value) => ({
							value,
							label: categoryLabels[value],
						}))}
						value={row.categories}
						set={(categories) => set({ ...row, categories })}
					/>
					<CountField
						label="How many in each folder"
						value={row.count}
						set={(count) => set({ ...row, count })}
					/>
				</>
			);
		case "forms":
			return (
				<>
					{words(row)}
					<Pick
						legend="Forms. Choose none to show every public form."
						rows={formChoices(choices)}
						value={row.forms}
						set={(forms) => set({ ...row, forms })}
					/>
				</>
			);
		case "contact":
			return (
				<>
					{words(row)}
					<div className="flex flex-wrap gap-x-5 gap-y-2">
						<Check
							value={row.address}
							set={(address) => set({ ...row, address })}
						>
							Mailing address
						</Check>
						<Check value={row.email} set={(email) => set({ ...row, email })}>
							Association email
						</Check>
						<Check value={row.people} set={(people) => set({ ...row, people })}>
							Board contacts from Posts
						</Check>
					</div>
				</>
			);
		case "questions":
			return <p>Shows the FAQ entries from Posts and alerts.</p>;
		case "closing":
			return <p>Shows the closing information from Posts and alerts.</p>;
	}
}
export type Item = { key: string; row: Section };
export function PageFields({
	id,
	head,
	setHead,
	items,
	setItems,
	choices,
}: {
	id: string;
	head: Omit<PageContent, "sections">;
	setHead: (value: Omit<PageContent, "sections">) => void;
	items: Item[];
	setItems: (rows: Item[]) => void;
	choices: Choices;
}) {
	// A new section opens, so it can be filled in right away.
	const [added, setAdded] = useState("");
	return (
		<div className="space-y-4">
			<details className={`${panel} space-y-0!`}>
				<summary className="cursor-pointer text-base font-semibold">
					Top of the page
					{head.title && (
						<span className="font-normal text-muted-foreground">
							{" "}
							· {head.title}
						</span>
					)}
				</summary>
				<div className="space-y-4 pt-3">
					<TextField
						label="Title"
						length={160}
						value={head.title}
						set={(title) => setHead({ ...head, title })}
					/>
					<WordsField
						id={id}
						label="Introduction"
						value={head.intro}
						set={(intro) => setHead({ ...head, intro })}
					/>
					<PictureField
						value={head.picture}
						set={(picture) => setHead({ ...head, picture })}
						library={choices.library}
					/>
					<ButtonsField
						value={head.buttons}
						set={(buttons) => setHead({ ...head, buttons })}
						choices={choices}
					/>
				</div>
			</details>
			{items.map(({ key, row }, index) => {
				const change = (next: Section) =>
					setItems(replace(items, index, { key, row: next }));
				return (
					<details
						key={key}
						open={key === added || undefined}
						className={`${panel} space-y-0!`}
					>
						<summary className="cursor-pointer text-base font-semibold">
							{kinds[row.kind].name}
							{row.heading && (
								<span className="font-normal text-muted-foreground">
									{" "}
									· {row.heading}
								</span>
							)}
						</summary>
						<div className="space-y-4 pt-3">
							<div className="flex flex-wrap items-end gap-3">
								<div className="min-w-48 flex-1">
									<TextField
										label="Heading"
										value={row.heading}
										set={(heading) => change({ ...row, heading })}
									/>
								</div>
								<Arrange
									name={row.heading || kinds[row.kind].name}
									index={index}
									count={items.length}
									move={(by) => setItems(order(items, index, by))}
									remove={() => setItems(items.filter((_, at) => at !== index))}
								/>
							</div>
							<Fields id={key} row={row} set={change} choices={choices} />
							<Check value={row.half} set={(half) => change({ ...row, half })}>
								Half width, next to another half-width section
							</Check>
						</div>
					</details>
				);
			})}
			{items.length < 20 && (
				<DialogButton label="Add a section" wide>
					<Kinds
						add={(kind) => {
							const key = crypto.randomUUID();
							setAdded(key);
							setItems([...items, { key, row: blank(kind) }]);
						}}
					/>
				</DialogButton>
			)}
		</div>
	);
}
function Kinds({ add }: { add: (kind: Kind) => void }) {
	const close = useClose();
	return (
		<ul className="grid gap-x-4 sm:grid-cols-2">
			{(Object.keys(kinds) as Kind[]).map((kind) => (
				<li key={kind} className="border-t">
					<button
						type="button"
						className="w-full px-2 py-2 text-left hover:bg-muted"
						onClick={() => {
							add(kind);
							close();
						}}
					>
						<span className="block font-medium">{kinds[kind].name}</span>
						<span className="text-muted-foreground">{kinds[kind].hint}</span>
					</button>
				</li>
			))}
		</ul>
	);
}
