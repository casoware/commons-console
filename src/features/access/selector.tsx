import { useState } from "react";
import { type accessContext, selectOffice } from "./access.functions";

/** Act for an office, for all of them or for the personal account, and go on. */
export async function actAs(office: string | null, to = "/app") {
	if (!(await selectOffice({ data: office }))) return false;
	window.location.assign(to);
	return true;
}

export function OfficeSelector({
	access,
}: {
	access: Awaited<ReturnType<typeof accessContext>>;
}) {
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const { choices, officeId } = access;
	if (!officeId && !choices.length) return null;
	const [only] = choices.length === 1 ? choices : [];
	// With a single office there is nothing to choose between all and one.
	const value =
		access.every || (only && only.id === officeId) ? "every" : (officeId ?? "");
	return (
		<label className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
			Acting as
			<select
				className="min-h-10 max-w-full rounded-md border bg-background p-2"
				value={value}
				disabled={busy}
				onChange={async (event) => {
					setBusy(true);
					try {
						if (await actAs(event.currentTarget.value || null)) return;
					} catch {}
					setBusy(false);
					setFailed(true);
				}}
			>
				<option value="">Personal account</option>
				{officeId && !choices.some((o) => o.id === officeId) && (
					<option disabled value={officeId}>
						Office access ended
					</option>
				)}
				{only && <option value="every">{only.title}</option>}
				{choices.length > 1 && (
					<>
						<option value="every">All my offices</option>
						<optgroup label="One office only">
							{choices.map((o) => (
								<option key={o.id} value={o.id}>
									{o.title}
								</option>
							))}
						</optgroup>
					</>
				)}
			</select>
			{failed && (
				<span role="alert">
					Could not switch. Refresh to check your access.
				</span>
			)}
		</label>
	);
}
