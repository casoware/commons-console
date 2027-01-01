import { useState } from "react";
import { button, input, primary } from "../accounting/style";
import {
	card,
	type Data,
	DateFormat,
	FieldPicker,
	grid,
	SheetPicker,
	useTrial,
} from "./fields";
import {
	type DateOrder,
	type Edit,
	type Field,
	type From,
	kinds,
	labels,
	layout as layoutSchema,
	type personFields,
	preferences,
	relations,
} from "./input";

type Set = Partial<Record<Field, From>>;
type PersonField = (typeof personFields)[number];
const first: Field[] = [
	"street",
	"name",
	"relation",
	"kind",
	"starts",
	"ends",
	"email",
	"phone",
	"mailing",
	"preference",
];
const more: Field[] = ["lot", "person", "source", "amount"];
const other: PersonField[] = [
	"name",
	"relation",
	"kind",
	"starts",
	"ends",
	"email",
	"phone",
];
const choices: Partial<Record<Field, Record<string, string>>> = {
	relation: relations,
	kind: kinds,
	preference: preferences,
};
const hints: Partial<Record<Field, string>> = {
	name: "A blank name adds the home without an owner.",
	relation: "Everyone is an owner if this is not in the file.",
	ends: "For former owners: an owner whose end date has passed joins the ownership history only.",
	mailing: "Paper mail goes to the home if this is blank.",
	kind: "Everyone is an individual if this is not in the file.",
	lot: "An internal key. Homes without one are numbered.",
	person: "Links one person to several homes or files.",
	source: "The row number is used if this is not in the file.",
	amount: "Added up to compare with your source. Nothing is posted.",
};

export function RosterForm({
	id,
	sheets,
	save,
}: {
	id: string;
	sheets: Data["sheets"];
	save: (value: Edit) => Promise<void>;
}) {
	const start = (index: number, header?: number) => {
		const { suggested } = sheets[index];
		const same = header === undefined || header === suggested.roster.header;
		return {
			sheet: index,
			header: header ?? suggested.roster.header,
			mapping: (same ? suggested.roster.mapping : {}) as Set,
		};
	};
	const [table, setTable] = useState(() => start(0));
	const [end, setEnd] = useState(sheets[0].length);
	const [dates, setDates] = useState<DateOrder>("iso");
	const [others, setOthers] = useState<Set[]>([]);
	const [prefix, setPrefix] = useState("");
	const [number, setNumber] = useState(1);
	const [recipients, setRecipients] = useState(true);
	const [notice, setNotice] = useState("");
	const sheet = sheets[table.sheet];
	const { header, mapping } = table;
	const trial = useTrial(id, {
		source: id,
		sheet: table.sheet,
		header,
		end: Math.max(header + 1, end),
		dates,
		mapping: Object.fromEntries(
			[mapping, ...others].flatMap((set, i) =>
				Object.entries(set).map(([k, v]) => [i ? `${k}.${i + 1}` : k, v]),
			),
		),
	});
	const picker = (field: Field, person = -1) => {
		const set = person < 0 ? mapping : others[person];
		return (
			<FieldPicker
				key={`${person}-${field}`}
				label={labels[field]}
				sheet={sheet}
				header={header}
				value={set[field]}
				required={field === "street" || (person >= 0 && field === "name")}
				type={field === "starts" || field === "ends" ? "date" : undefined}
				options={choices[field]}
				words
				hint={person < 0 ? hints[field] : undefined}
				check={
					trial?.result?.fields[person < 0 ? field : `${field}.${person + 2}`]
				}
				change={(value) => {
					const { [field]: _old, ...rest } = set;
					const next: Set =
						value === undefined ? rest : { ...rest, [field]: value };
					if (person < 0) setTable({ ...table, mapping: next });
					else setOthers(others.map((o, i) => (i === person ? next : o)));
				}}
			/>
		);
	};
	return (
		<form
			className="grid min-w-0 gap-3"
			onSubmit={(event) => {
				event.preventDefault();
				const layout = layoutSchema.safeParse({
					sheet: table.sheet,
					header,
					end,
					dates,
					mapping,
					sequence: { prefix, start: number },
					...(others.length ? { others } : {}),
					...(recipients ? { recipients: true } : {}),
				});
				if (!layout.success) {
					const field = [...(layout.error.issues[0]?.path ?? [])]
						.reverse()
						.find((p): p is Field => typeof p === "string" && p in labels);
					setNotice(
						field
							? `Finish "${labels[field]}".`
							: "Check the lot numbering and last row.",
					);
					return;
				}
				setNotice("");
				void save({ kind: "map", id, layout: layout.data });
			}}
		>
			<SheetPicker
				sheets={sheets}
				index={table.sheet}
				header={header}
				choose={(index, row) => {
					setTable(start(index, row));
					setOthers([]);
					if (index !== table.sheet) setEnd(sheets[index].length);
				}}
			/>
			<div className={grid}>
				<label>
					Last row to read
					<input
						className={input}
						type="number"
						min={header + 2}
						max={sheet.length}
						value={end}
						onChange={(e) => setEnd(Number(e.target.value))}
						required
					/>
				</label>
				<DateFormat value={dates} change={setDates} />
			</div>
			{trial?.error && <p role="alert">{trial.error}</p>}
			<div key={`${table.sheet}-${header}`} className="grid min-w-0 gap-3">
				<div className={`${grid} lg:grid-cols-3`}>
					{first.map((f) => picker(f))}
				</div>
				{others.map((_, i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: people are added and removed at the end
					<section key={i} className={card}>
						<h3 className="font-medium">Person {i + 2} in the same row</h3>
						<div className={`${grid} lg:grid-cols-3`}>
							{other.map((f) => picker(f, i))}
						</div>
					</section>
				))}
				<div className="flex flex-wrap gap-2">
					<button
						type="button"
						className={button}
						disabled={others.length >= 3}
						onClick={() => setOthers([...others, {}])}
					>
						Add another person from each row
					</button>
					{others.length > 0 && (
						<button
							type="button"
							className={button}
							onClick={() => setOthers(others.slice(0, -1))}
						>
							Remove person {others.length + 1}
						</button>
					)}
				</div>
				<details>
					<summary className="cursor-pointer font-medium">
						Lot IDs, person IDs and control amount
					</summary>
					<div className="mt-3 grid gap-3">
						<div className={`${grid} lg:grid-cols-3`}>
							{more.map((f) => picker(f))}
						</div>
						<div className={grid}>
							<label>
								Number homes without a lot ID from
								<input
									className={input}
									type="number"
									min={0}
									max={999999}
									value={number}
									onChange={(e) => setNumber(Number(e.target.value))}
									required
								/>
							</label>
							<label>
								Letters before the number
								<input
									className={input}
									value={prefix}
									pattern="[A-Za-z0-9\-]{0,12}"
									onChange={(e) => setPrefix(e.target.value)}
								/>
							</label>
						</div>
					</div>
				</details>
			</div>
			<label>
				<input
					type="checkbox"
					checked={recipients}
					onChange={(e) => setRecipients(e.target.checked)}
				/>{" "}
				Send each home's bills to the first owner listed, unless it has a
				billing contact
			</label>
			{notice && <p role="alert">{notice}</p>}
			<button type="submit" className={`${primary} justify-self-start`}>
				Review rows
			</button>
		</form>
	);
}
