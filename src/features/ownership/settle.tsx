import { useState } from "react";
import { button, input } from "../accounting/style";
import { MergeOffer } from "../properties/merge-view";
import type { Tie, Transfer } from "./chain";
import { displayDay, type TransferKind, transferKinds } from "./model";
import { isOrganization } from "./names";
import { Save, small, value } from "./view";

type Deed = Pick<Transfer, "id" | "grantors" | "grantees"> & {
	kind: TransferKind;
	revision: number;
	reference: string | null;
};
// The deeds of one day, which a person puts in order.
export function DeedOrder({
	home,
	tie,
	transfers,
	may,
}: {
	home: string;
	tie: Tie;
	transfers: readonly Deed[];
	may: boolean;
}) {
	const [ids, setIds] = useState(tie.ids);
	const deeds = ids.flatMap((id) => transfers.find((t) => t.id === id) ?? []);
	const move = (at: number, by: number) => {
		const next = [...ids];
		[next[at], next[at + by]] = [next[at + by], next[at]];
		setIds(next);
	};
	const list = (
		<ol className="grid list-decimal gap-2 pl-5">
			{deeds.map((t, i) => (
				<li key={t.id}>
					<p>
						{t.grantors.length > 0 && `From ${t.grantors.join(", ")} `}
						{t.grantors.length > 0 ? "to" : "To"}{" "}
						{t.grantees.join(", ") || "an unknown buyer"}
					</p>
					<p className={small}>
						{[transferKinds[t.kind], t.reference].filter(Boolean).join(" · ")}
					</p>
					{may && (
						<span className="mt-1 flex flex-wrap gap-2">
							<button
								type="button"
								className={button}
								disabled={!i}
								aria-label={`Move the deed to ${t.grantees.join(", ")} earlier`}
								onClick={() => move(i, -1)}
							>
								Earlier
							</button>
							<button
								type="button"
								className={button}
								disabled={i === deeds.length - 1}
								aria-label={`Move the deed to ${t.grantees.join(", ")} later`}
								onClick={() => move(i, 1)}
							>
								Later
							</button>
						</span>
					)}
				</li>
			))}
		</ol>
	);
	return (
		<div className="grid min-w-0 gap-2">
			<p>
				{tie.unclear
					? `Nothing in the records tells the order of the deeds of ${displayDay(tie.day)}. Put the earliest first. Until then no change of owners is proposed here.`
					: `Deeds of ${displayDay(tie.day)}, earliest first.`}
			</p>
			{may ? (
				<Save
					label="Save this order"
					build={() => ({
						action: "order",
						propertyId: home,
						transfers: deeds.map(({ id, revision }) => ({ id, revision })),
					})}
				>
					{list}
				</Save>
			) : (
				list
			)}
		</div>
	);
}

// Two spellings that may be one person. The answer holds for later files too.
export function NameQuestion({
	home,
	name,
	other,
	may,
}: {
	home: string;
	name: string;
	other: string;
	may: boolean;
}) {
	const both = isOrganization(name) && isOrganization(other);
	return (
		<div className="grid min-w-0 gap-2 border-l-2 border-l-warning pl-3">
			<p>
				Are <strong className="font-medium">{other}</strong> and{" "}
				<strong className="font-medium">{name}</strong> the same{" "}
				{both ? "organization" : "person"}? They count as one until you answer.
			</p>
			{may && <MergeOffer home={home} names={[name, other]} />}
			{may && (
				<Save
					label="Save answer"
					build={(d) => {
						const answer = value(d, "answer");
						return {
							action: "name",
							propertyId: answer === "everywhere" ? "" : home,
							name: other,
							other: name,
							same: answer !== "different",
						};
					}}
				>
					<label>
						Answer
						<select name="answer" className={input} required defaultValue="">
							<option value="">Choose</option>
							<option value="same">
								{both ? "The same, at this home" : "The same person"}
							</option>
							{both && (
								<option value="everywhere">The same, at every home</option>
							)}
							<option value="different">
								{both ? "Two organizations" : "Two people"}
							</option>
						</select>
					</label>
				</Save>
			)}
		</div>
	);
}
