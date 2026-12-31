import { useState } from "react";
import { type accessContext, selectOffice } from "./access.functions";

export function OfficeSelector({
	access,
}: {
	access: Awaited<ReturnType<typeof accessContext>>;
}) {
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	if (!access.officeId && !access.choices.length) return null;
	return (
		<label className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
			Acting as
			<select
				className="min-h-10 max-w-full rounded-md border bg-background p-2"
				value={access.officeId ?? ""}
				disabled={busy}
				onChange={async (event) => {
					setBusy(true);
					try {
						if (
							await selectOffice({ data: event.currentTarget.value || null })
						) {
							window.location.assign("/app/projects");
							return;
						}
					} catch {}
					setBusy(false);
					setFailed(true);
				}}
			>
				<option value="">Personal account</option>
				{access.officeId &&
					!access.choices.some((o) => o.id === access.officeId) && (
						<option disabled value={access.officeId}>
							Office access ended
						</option>
					)}
				{access.choices.map((o) => (
					<option key={o.id} value={o.id}>
						{o.title}
					</option>
				))}
			</select>
			{failed && (
				<span role="alert">
					Could not switch. Refresh to check your access.
				</span>
			)}
		</label>
	);
}
