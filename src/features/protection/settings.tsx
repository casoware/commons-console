import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { button, input } from "#/features/account/security";
import { type Limits, period, ruleNames, rules } from "./model";
import { readProtection, saveProtection } from "./protection.functions";

const hint = "text-sm text-muted-foreground sm:col-span-2";

export function RequestLimits() {
	const cache = useQueryClient();
	const { data } = useQuery({
		queryKey: ["request-limits"],
		queryFn: () => readProtection(),
		gcTime: 0,
		refetchOnWindowFocus: false,
		retry: false,
	});
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	if (!data) return null;
	async function save(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!data || busy) return;
		const form = new FormData(event.currentTarget);
		setBusy(true);
		setMessage("");
		try {
			const result = await saveProtection({
				data: {
					revision: data.revision,
					limits: Object.fromEntries(
						ruleNames.map((rule) => [rule, Number(form.get(rule))]),
					) as Limits,
				},
			});
			setMessage(result.message);
			if (result.ok)
				await cache.invalidateQueries({ queryKey: ["request-limits"] });
		} catch {
			setMessage(
				"Could not confirm your changes. Reload and check before trying again.",
			);
		} finally {
			setBusy(false);
		}
	}
	return (
		<form key={data.revision} id="request-limits" onSubmit={save}>
			<fieldset
				disabled={busy}
				className="grid min-w-0 gap-4 rounded-xl border bg-card p-4 sm:grid-cols-2 sm:p-5"
			>
				<h2 className="text-base font-semibold sm:col-span-2">
					Request limits
				</h2>
				<p className={hint}>
					These slow down robots and password guessing. A network is one
					internet address. Everybody in a building can share it.
				</p>
				<div
					className={`rounded-lg border p-3 text-sm sm:col-span-2 ${data.ignored ? "border-destructive" : ""}`}
				>
					<p>
						Your requests arrive from{" "}
						<strong className="[overflow-wrap:anywhere]">{data.address}</strong>
						.{" "}
						{data.hops
							? `The server trusts ${data.hops === 1 ? "one proxy" : `${data.hops} proxies`} in front of it.`
							: "The server trusts no proxy in front of it."}
					</p>
					<p className="mt-1 text-muted-foreground">
						{data.ignored
							? "A proxy forwards your requests, but the server was not told to trust it. All visitors count as one network until the operator sets TRUSTED_PROXY_HOPS."
							: "If this is not your own internet address, the operator has to correct TRUSTED_PROXY_HOPS."}
					</p>
				</div>
				{ruleNames.map((rule) => {
					const { label, hint: text, min, max, start } = rules[rule];
					const reached = data.reached[rule];
					return (
						<div key={rule} className="min-w-0">
							<label className="block text-sm font-medium" htmlFor={rule}>
								{label}
							</label>
							<div className="flex items-center gap-2">
								<input
									id={rule}
									name={rule}
									className={`${input} max-w-28`}
									type="number"
									inputMode="numeric"
									min={min}
									max={max}
									step={1}
									required
									defaultValue={data.limits[rule]}
									aria-describedby={`${rule}-hint`}
								/>
								<span className="text-sm">{period(rule)}</span>
							</div>
							<p
								id={`${rule}-hint`}
								className="mt-1 text-xs text-muted-foreground"
							>
								{text && `${text}. `}
								{min} to {max.toLocaleString("en-US")}, starts at {start}.
								{reached
									? ` Reached from ${reached} ${reached === 1 ? "network" : "networks"} in the last 24 hours.`
									: ""}
							</p>
						</div>
					);
				})}
				<div className="flex flex-wrap items-center gap-4 sm:col-span-2">
					<button type="submit" className={button}>
						Save request limits
					</button>
					<output aria-live="polite" className="text-sm">
						{message}
					</output>
				</div>
			</fieldset>
		</form>
	);
}
