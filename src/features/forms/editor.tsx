import { IconArrowDown, IconArrowUp, IconTrash } from "@tabler/icons-react";
import {
	conditionalValues,
	type Field,
	type FieldType,
	fields,
	structural,
} from "../site/input";
import { button, field } from "../site/published";

export function FieldEditor({
	items,
	set,
}: {
	items: Field[];
	set: (fields: Field[]) => void;
}) {
	function move(index: number, delta: number) {
		const next = items.slice();
		next.splice(index + delta, 0, ...next.splice(index, 1));
		set(next);
	}
	return (
		<div className="space-y-3">
			<h3 className="font-semibold">Form fields</h3>
			{items.map((item, i) => {
				const earlier = items
					.slice(0, i)
					.filter((f) => conditionalValues(f).length);
				const source = earlier.find((f) => item.when?.field === f.id);
				const patch = (changes: Partial<Field>) =>
					set(items.map((f) => (f.id === item.id ? { ...f, ...changes } : f)));
				return (
					<fieldset
						key={item.id}
						className="grid min-w-0 gap-3 rounded-xl border p-3"
					>
						<legend className="px-1 font-medium">Field {i + 1}</legend>
						<div className="flex flex-wrap items-end justify-between gap-2">
							<label>
								Type
								<select
									className={field}
									value={item.type}
									onChange={(e) => {
										const type = e.target.value as FieldType;
										patch({
											type,
											choices: [],
											required: type === "acknowledge" || type === "signature",
										});
									}}
								>
									{Object.entries(fields).map(([key, label]) => (
										<option key={key} value={key}>
											{label}
										</option>
									))}
								</select>
							</label>
							<div className="flex gap-1">
								<button
									type="button"
									className={button}
									aria-label={`Move field ${i + 1} up`}
									disabled={i === 0}
									onClick={() => move(i, -1)}
								>
									<IconArrowUp size={16} />
								</button>
								<button
									type="button"
									className={button}
									aria-label={`Move field ${i + 1} down`}
									disabled={i === items.length - 1}
									onClick={() => move(i, 1)}
								>
									<IconArrowDown size={16} />
								</button>
								<button
									type="button"
									className={button}
									aria-label={`Delete field ${i + 1}`}
									onClick={() => set(items.filter((f) => f.id !== item.id))}
								>
									<IconTrash size={16} />
								</button>
							</div>
						</div>
						<label>
							{structural(item.type) ? "Text" : "Label or exact wording"}
							<textarea
								rows={2}
								className={field}
								required
								value={item.label}
								maxLength={1000}
								onChange={(e) => patch({ label: e.target.value })}
							/>
						</label>
						{item.type === "select" && (
							<label>
								Options, one per line
								<textarea
									required
									className={field}
									rows={3}
									value={item.choices.join("\n")}
									onChange={(e) =>
										patch({ choices: e.target.value.split("\n") })
									}
								/>
							</label>
						)}
						{!structural(item.type) && (
							<label>
								<input
									type="checkbox"
									checked={item.required}
									onChange={(e) => patch({ required: e.target.checked })}
								/>{" "}
								Required
							</label>
						)}
						{(earlier.length > 0 || item.when) && (
							<div className="grid gap-2 sm:grid-cols-2">
								<label>
									Show when
									<select
										className={field}
										value={item.when?.field ?? ""}
										onChange={(e) => {
											const other = earlier.find(
												(f) => f.id === e.target.value,
											);
											patch({
												when: other
													? {
															field: other.id,
															equals: conditionalValues(other)[0],
														}
													: null,
											});
										}}
									>
										<option value="">Always</option>
										{item.when && !source && (
											<option value={item.when.field}>
												Choose an earlier field
											</option>
										)}
										{earlier.map((f) => (
											<option key={f.id} value={f.id}>
												{f.label}
											</option>
										))}
									</select>
								</label>
								{source && (
									<label>
										Equals
										<select
											className={field}
											value={item.when?.equals}
											onChange={(e) =>
												patch({
													when: { field: source.id, equals: e.target.value },
												})
											}
										>
											{conditionalValues(source).map((choice) => (
												<option key={choice}>{choice}</option>
											))}
										</select>
									</label>
								)}
							</div>
						)}
					</fieldset>
				);
			})}
			<button
				type="button"
				className={button}
				disabled={items.length >= 80}
				onClick={() =>
					set([
						...items,
						{
							id: crypto.randomUUID(),
							type: "text",
							label: "",
							required: false,
							choices: [],
							when: null,
						},
					])
				}
			>
				Add field
			</button>
		</div>
	);
}
