import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { SaveBar, Setting } from "#/components/settings";
import { confirmation } from "./model";
import {
	readLimits,
	readShared,
	saveLimits,
	saveShared,
} from "./outbound.functions";

const lines = (form: FormData, key: string) =>
	String(form.get(key) ?? "")
		.split(/[\s,;]+/)
		.filter(Boolean);

export function MailLimits() {
	const cache = useQueryClient();
	const { data } = useQuery({
		queryKey: ["mail-limits", "settings"],
		queryFn: () => readLimits(),
		gcTime: 0,
		refetchOnWindowFocus: false,
		retry: false,
	});
	const [limited, setLimited] = useState<boolean>();
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	if (!data) return null;
	const on = limited ?? data.limited;
	async function save(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!data || busy) return;
		const form = new FormData(event.currentTarget);
		setBusy(true);
		setMessage("");
		try {
			const result = await saveLimits({
				data: {
					revision: data.revision,
					limited: on,
					addresses: lines(form, "addresses"),
					domains: lines(form, "domains"),
					officeHolders: form.has("officeHolders"),
					confirmation: String(form.get("confirmation") ?? ""),
				},
			});
			setMessage(result.message);
			if (!result.ok) return;
			await cache.invalidateQueries({ queryKey: ["mail-limits"] });
			setLimited(undefined);
		} catch {
			setMessage(
				"Could not confirm your changes. Reload and check before trying again.",
			);
		} finally {
			setBusy(false);
		}
	}
	return (
		<form key={data.revision} id="mail-limits" onSubmit={save}>
			<fieldset disabled={busy} className="min-w-0 max-w-4xl">
				<Setting
					label="Send mail only to the addresses allowed below"
					note={
						data.limited &&
						`Preview: mail is limited. As saved, the list allows ${data.reach.allowed} of ${data.reach.known} addresses on file.`
					}
				>
					<input
						type="checkbox"
						checked={on}
						onChange={(event) => setLimited(event.target.checked)}
					/>
				</Setting>
				<Setting label="Allowed addresses">
					<textarea
						className="field w-full"
						name="addresses"
						rows={4}
						autoCapitalize="none"
						spellCheck={false}
						defaultValue={data.addresses.join("\n")}
					/>
				</Setting>
				<Setting label="Allowed domains">
					<textarea
						className="field w-full"
						name="domains"
						rows={3}
						autoCapitalize="none"
						spellCheck={false}
						defaultValue={data.domains.join("\n")}
					/>
				</Setting>
				<Setting
					label="Also allow everyone who currently holds an office"
					note="Except at a shared address"
				>
					<input
						type="checkbox"
						name="officeHolders"
						defaultChecked={data.officeHolders}
					/>
				</Setting>
				{data.limited && !on && (
					<div className="my-3 space-y-3 border-l-4 border-destructive pl-3 text-sm">
						<p>
							New mail will go to everyone.{" "}
							{data.held
								? `${data.held} held ${data.held === 1 ? "message stays" : "messages stay"} under Operations until you release or discard ${data.held === 1 ? "it" : "them"}.`
								: "No messages are held."}
						</p>
						<label className="block">
							Type “{confirmation}” to confirm
							<input
								className="field mt-1 block"
								name="confirmation"
								autoComplete="off"
								autoCapitalize="none"
								required
							/>
						</label>
					</div>
				)}
				<SaveBar label="Save mail limits" busy={busy} message={message} />
			</fieldset>
		</form>
	);
}

export function SharedAddresses() {
	const cache = useQueryClient();
	const { data } = useQuery({
		queryKey: ["mail-limits", "shared"],
		queryFn: () => readShared(),
		gcTime: 0,
		refetchOnWindowFocus: false,
		retry: false,
	});
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	if (!data) return null;
	const before = data.map((row) => row.address);
	const used = data.filter((row) => row.account);
	async function save(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (busy) return;
		const addresses = lines(new FormData(event.currentTarget), "shared");
		setBusy(true);
		setMessage("");
		try {
			const result = await saveShared({ data: { before, addresses } });
			setMessage(result.message);
			if (result.ok)
				await cache.invalidateQueries({ queryKey: ["mail-limits"] });
		} catch {
			setMessage(
				"Could not confirm your changes. Reload and check before trying again.",
			);
		} finally {
			setBusy(false);
		}
	}
	return (
		<form key={before.join()} id="shared-addresses" onSubmit={save}>
			<fieldset disabled={busy} className="min-w-0 max-w-4xl">
				<Setting label="Shared addresses" note="One on each line">
					<textarea
						className="field w-full"
						name="shared"
						rows={4}
						autoCapitalize="none"
						spellCheck={false}
						defaultValue={before.join("\n")}
					/>
				</Setting>
				{used.length > 0 && (
					<div className="mb-3 border-l-4 border-primary pl-3 text-sm">
						<strong>Used to sign in</strong>
						<ul>
							{used.map((row) => (
								<li key={row.address} className="break-words">
									{row.account} · {row.address}
								</li>
							))}
						</ul>
						<Link to="/app/accounts" className="underline">
							Accounts
						</Link>
					</div>
				)}
				<SaveBar label="Save shared addresses" busy={busy} message={message} />
			</fieldset>
		</form>
	);
}
