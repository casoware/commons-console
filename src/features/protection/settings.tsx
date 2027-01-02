import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Hint } from "#/components/hint";
import { SaveBar, Setting } from "#/components/settings";
import { type Limits, period, ruleNames, rules } from "./model";
import { readProtection, saveProtection } from "./protection.functions";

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
			<fieldset disabled={busy} className="min-w-0 max-w-4xl">
				<div
					className={`mb-2 border-l-4 pl-3 text-sm ${data.ignored ? "border-destructive" : "border-border"}`}
				>
					<p>
						Your requests arrive from{" "}
						<strong className="[overflow-wrap:anywhere]">{data.address}</strong>
						.{" "}
						{data.hops
							? `The server trusts ${data.hops === 1 ? "one proxy" : `${data.hops} proxies`} in front of it.`
							: "The server trusts no proxy in front of it."}
						{!data.ignored && (
							<Hint>
								If this is not your own internet address, the operator has to
								correct TRUSTED_PROXY_HOPS.
							</Hint>
						)}
					</p>
					{data.ignored && (
						<p>
							A proxy forwards your requests, but the server was not told to
							trust it. All visitors count as one network until the operator
							sets TRUSTED_PROXY_HOPS.
						</p>
					)}
				</div>
				{ruleNames.map((rule) => {
					const { label, hint: text, min, max, start } = rules[rule];
					const reached = data.reached[rule];
					return (
						<Setting
							key={rule}
							label={label}
							hint={`${text ? `${text}. ` : ""}${min} to ${max.toLocaleString("en-US")}, starts at ${start}.`}
							note={
								!!reached &&
								`Reached from ${reached} ${reached === 1 ? "network" : "networks"} in the last 24 hours`
							}
						>
							<span className="flex items-center gap-2">
								<input
									name={rule}
									className="field w-24"
									type="number"
									inputMode="numeric"
									min={min}
									max={max}
									step={1}
									required
									defaultValue={data.limits[rule]}
								/>
								{period(rule)}
							</span>
						</Setting>
					);
				})}
				<SaveBar label="Save request limits" busy={busy} message={message} />
			</fieldset>
		</form>
	);
}
