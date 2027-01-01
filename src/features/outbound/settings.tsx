import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { button, input } from "#/features/account/security";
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
const label = "block min-w-0 text-sm font-medium";
const hint = "text-sm text-muted-foreground sm:col-span-2";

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
			<fieldset
				disabled={busy}
				className="grid min-w-0 gap-4 rounded-xl border bg-card p-4 sm:grid-cols-2 sm:p-5"
			>
				<h2 className="text-base font-semibold sm:col-span-2">
					{data.limited ? "Preview: mail is limited" : "Mail limits"}
				</h2>
				<label className="text-sm font-medium sm:col-span-2">
					<input
						type="checkbox"
						checked={on}
						onChange={(event) => setLimited(event.target.checked)}
					/>{" "}
					Send mail only to the addresses allowed below
				</label>
				<p className={hint}>
					Applies to all mail from this installation, including scheduled mail
					and sign-in links. Other messages are held under Operations.
					Administrators always receive mail.
				</p>
				<label className={label}>
					Allowed addresses
					<textarea
						className={input}
						name="addresses"
						rows={5}
						autoCapitalize="none"
						spellCheck={false}
						defaultValue={data.addresses.join("\n")}
					/>
				</label>
				<label className={label}>
					Allowed domains
					<textarea
						className={input}
						name="domains"
						rows={5}
						autoCapitalize="none"
						spellCheck={false}
						defaultValue={data.domains.join("\n")}
					/>
				</label>
				<label className="text-sm font-medium sm:col-span-2">
					<input
						type="checkbox"
						name="officeHolders"
						defaultChecked={data.officeHolders}
					/>{" "}
					Also allow everyone who currently holds an office, except at a shared
					address
				</label>
				<p className={hint}>
					As saved, the list allows {data.reach.allowed} of {data.reach.known}{" "}
					addresses on file.
				</p>
				{data.limited && !on && (
					<div className="space-y-3 rounded-lg border border-destructive p-3 sm:col-span-2">
						<p className="text-sm">
							New mail will go to everyone.{" "}
							{data.held
								? `${data.held} held ${data.held === 1 ? "message stays" : "messages stay"} under Operations until you release or discard ${data.held === 1 ? "it" : "them"}.`
								: "No messages are held."}
						</p>
						<label className={label}>
							Type “{confirmation}” to confirm
							<input
								className={input}
								name="confirmation"
								autoComplete="off"
								autoCapitalize="none"
								required
							/>
						</label>
					</div>
				)}
				<div className="flex flex-wrap items-center gap-4 sm:col-span-2">
					<output aria-live="polite" className="text-sm">
						{message}
					</output>
					<button type="submit" className={`${button} ml-auto`}>
						{busy ? "Saving…" : "Save mail limits"}
					</button>
				</div>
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
			<fieldset
				disabled={busy}
				className="grid min-w-0 gap-4 rounded-xl border bg-card p-4 sm:p-5"
			>
				<h2 className="text-base font-semibold">Shared addresses</h2>
				<label className={label}>
					Addresses that more than one person reads
					<textarea
						className={input}
						name="shared"
						rows={4}
						autoCapitalize="none"
						spellCheck={false}
						defaultValue={before.join("\n")}
					/>
				</label>
				<p className="text-sm text-muted-foreground">
					For example a group or a role mailbox. Inviting one asks for a
					confirmation first.
				</p>
				{used.length > 0 && (
					<div className="border-l-4 border-l-primary pl-3 text-sm">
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
				<div className="flex flex-wrap items-center gap-4">
					<output aria-live="polite" className="text-sm">
						{message}
					</output>
					<button type="submit" className={`${button} ml-auto`}>
						{busy ? "Saving…" : "Save shared addresses"}
					</button>
				</div>
			</fieldset>
		</form>
	);
}
