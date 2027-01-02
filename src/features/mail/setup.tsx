import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Actions, Dialog, useClose } from "#/components/dialog";
import { button, input, secondary } from "#/features/account/security";
import { connections, type Setup, setup } from "./input";
import { mailboxSetup } from "./mail.functions";
import { type Box, field, minor, split } from "./view";

type Saved = NonNullable<
	Extract<
		Awaited<ReturnType<typeof mailboxSetup>>,
		{ current: unknown }
	>["current"]
>;
type Checks = { name: string; ok: boolean; message: string }[];
const secure = { tls: "TLS", starttls: "STARTTLS" };

function Server({
	leg,
	title,
	saved,
	signIn,
}: {
	leg: "imap" | "smtp";
	title: string;
	saved?: Saved["imap"];
	signIn: boolean;
}) {
	const current = saved && `${saved.port} ${saved.security}`;
	const options = [
		...new Set([...(current ? [current] : []), ...connections[leg]]),
	];
	return (
		<fieldset className="grid min-w-0 gap-3">
			<legend className="mb-2 w-full border-t pt-3 font-semibold">
				{title}
			</legend>
			<div className={split}>
				<label>
					Server
					<input
						className={input}
						name={`${leg}Host`}
						required
						maxLength={253}
						autoCapitalize="none"
						spellCheck={false}
						placeholder={`${leg}.example.com`}
						defaultValue={saved?.host}
					/>
				</label>
				<label>
					Port and security
					<select
						className={input}
						name={`${leg}Port`}
						defaultValue={current ?? options[0]}
					>
						{options.map((value) => {
							const [port, kind] = value.split(" ");
							return (
								<option key={value} value={value}>
									{port} · {secure[kind as keyof typeof secure]}
								</option>
							);
						})}
					</select>
				</label>
			</div>
			{signIn && (
				<div className={split}>
					<label>
						User name
						<input
							className={input}
							name={`${leg}User`}
							required
							maxLength={320}
							autoComplete="off"
							autoCapitalize="none"
							spellCheck={false}
							defaultValue={saved?.user}
						/>
					</label>
					<label>
						Password
						<input
							className={input}
							name={`${leg}Password`}
							type="password"
							required={!saved}
							maxLength={2048}
							autoComplete="new-password"
							placeholder={saved ? "Saved. Leave empty to keep it" : undefined}
						/>
					</label>
				</div>
			)}
		</fieldset>
	);
}

function Fields({
	box,
	saved,
	done,
}: {
	box: Box;
	saved: Saved | null;
	done: () => Promise<unknown>;
}) {
	const form = useRef<HTMLFormElement>(null);
	const [shared, setShared] = useState(
		!saved || saved.imap.user === saved.smtp.user,
	);
	const [busy, setBusy] = useState("");
	const [notice, setNotice] = useState("");
	const [checks, setChecks] = useState<Checks>([]);
	const close = useClose();
	function read(): Setup | undefined {
		if (!form.current?.reportValidity()) return;
		const d = new FormData(form.current);
		const secret = (name: string) => String(d.get(name) ?? "");
		const server = (leg: "imap" | "smtp", from: "imap" | "smtp") => {
			const [port, security] = field(d, `${leg}Port`).split(" ");
			return {
				host: field(d, `${leg}Host`),
				port: Number(port),
				security,
				user: field(d, `${from}User`),
				password: secret(`${from}Password`),
			};
		};
		const parsed = setup.safeParse({
			mailboxId: box.id,
			displayName: field(d, "displayName"),
			imap: server("imap", "imap"),
			smtp: server("smtp", shared ? "imap" : "smtp"),
			inboxFolder: field(d, "inboxFolder"),
			sentFolder: field(d, "sentFolder"),
		});
		if (!parsed.success) setNotice("Check the server names and folders.");
		return parsed.data;
	}
	async function run(kind: "test" | "save") {
		setNotice("");
		setChecks([]);
		const value = read();
		if (!value || busy) return;
		setBusy(kind);
		try {
			const result = await mailboxSetup({ data: { kind, setup: value } });
			if ("test" in result && result.test) {
				setNotice(result.test.message);
				setChecks(result.test.checks);
			} else if ("save" in result && result.save) {
				setNotice(result.save.message);
				if (result.save.saved) {
					await done();
					close();
				}
			}
		} catch {
			setNotice("Could not reach the app. Check your access and try again.");
		} finally {
			setBusy("");
		}
	}
	return (
		<form
			ref={form}
			className="grid min-w-0 gap-3"
			onSubmit={(e) => {
				e.preventDefault();
				void run("save");
			}}
		>
			<fieldset className="grid min-w-0 gap-3" disabled={!!busy}>
				<div className={split}>
					<label>
						Name shown to recipients
						<input
							className={input}
							name="displayName"
							maxLength={100}
							defaultValue={saved ? saved.displayName : box.title}
						/>
					</label>
					<div>
						Address
						<p className="mt-1 flex min-h-11 items-center">{box.address}</p>
					</div>
				</div>
				<Server
					leg="imap"
					title="Receiving (IMAP)"
					saved={saved?.imap}
					signIn
				/>
				<label>
					<input
						type="checkbox"
						checked={shared}
						onChange={(e) => setShared(e.target.checked)}
					/>{" "}
					Sending uses the same user name and password
				</label>
				<Server
					leg="smtp"
					title="Sending (SMTP)"
					saved={saved?.smtp}
					signIn={!shared}
				/>
				<div className={split}>
					<label>
						Inbox folder
						<input
							className={input}
							name="inboxFolder"
							required
							maxLength={250}
							defaultValue={saved?.inboxFolder ?? "INBOX"}
						/>
					</label>
					<label>
						Sent folder
						<input
							className={input}
							name="sentFolder"
							required
							maxLength={250}
							defaultValue={saved?.sentFolder ?? "Sent"}
						/>
					</label>
				</div>
				<Actions>
					<button
						type="button"
						className={secondary}
						onClick={() => run("test")}
					>
						{busy === "test" ? "Testing…" : "Test connection"}
					</button>
					<button type="submit" className={button}>
						Save connection
					</button>
				</Actions>
			</fieldset>
			<div role="status">
				{notice && <p>{notice}</p>}
				{checks.length > 0 && (
					<ul className="mt-2 grid gap-1">
						{checks.map((c) => (
							<li key={c.name}>
								<strong>{c.ok ? "OK" : "Problem"}</strong> · {c.name} ·{" "}
								{c.message}
							</li>
						))}
					</ul>
				)}
			</div>
		</form>
	);
}

export function Connection({
	box,
	refresh,
}: {
	box: Box;
	refresh: () => Promise<unknown>;
}) {
	const fresh = box.syncState === "unconfigured";
	const [open, setOpen] = useState(false);
	const [saved, setSaved] = useState(false);
	const query = useQuery({
		queryKey: ["mailbox-setup", box.id],
		queryFn: () => mailboxSetup({ data: { kind: "read", mailboxId: box.id } }),
		enabled: open,
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
	});
	const current =
		query.data && "current" in query.data ? query.data.current : null;
	return (
		<>
			<button
				type="button"
				className={fresh ? button : secondary}
				aria-haspopup="dialog"
				onClick={() => {
					setSaved(false);
					setOpen(true);
				}}
			>
				{fresh ? "Connect this mailbox" : "Connection"}
			</button>
			{saved && (
				<p role="status" className={minor}>
					Connection saved. The next sync starts within five minutes.
				</p>
			)}
			{open && (
				<Dialog
					title={fresh ? "Connect this mailbox" : "Connection"}
					wide
					close={() => setOpen(false)}
				>
					{query.isError ? (
						<p role="alert">Connection settings unavailable.</p>
					) : !query.data ? (
						<p>Loading connection settings…</p>
					) : (
						<Fields
							box={box}
							saved={current ?? null}
							done={async () => {
								await refresh();
								setSaved(true);
							}}
						/>
					)}
				</Dialog>
			)}
		</>
	);
}
