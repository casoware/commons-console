import { useState } from "react";
import { type accessContext, selectContext } from "./access.functions";
import { type Context, contextName, contexts } from "./contexts";

/** Work as something else, and go on there. */
export async function actAs(
	context: Context,
	to: string | (() => Promise<void>) = "/app",
) {
	if (!(await selectContext({ data: context }))) return false;
	if (typeof to === "string") window.location.assign(to);
	else await to();
	return true;
}

/** Only for somebody who has more than one thing to choose between. */
export function ContextSelector({
	access,
}: {
	access: Awaited<ReturnType<typeof accessContext>>;
}) {
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const offered = contexts.filter(
		(context) => access.rights[context] || context === access.context,
	);
	if (offered.length < 2) return null;
	return (
		<>
			<select
				aria-label="Acting as"
				title={access.choices.map((office) => office.title).join(" · ")}
				className="field min-h-9 max-w-44 font-medium"
				value={access.context}
				disabled={busy}
				onChange={async (event) => {
					const to = contexts.find((c) => c === event.currentTarget.value);
					setBusy(true);
					try {
						if (to && (await actAs(to))) return;
					} catch {}
					setBusy(false);
					setFailed(true);
				}}
			>
				{offered.map((context) => (
					<option key={context} value={context}>
						{contextName(context, access.administration)}
					</option>
				))}
			</select>
			{failed && (
				<span role="alert" className="text-sm">
					Could not switch. Refresh to check your access.
				</span>
			)}
		</>
	);
}
