import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { button, secondary } from "../account/security";
import { signOut } from "../shell/shell";
import { type Answer, alwaysSent, choices } from "./communication";
import {
	chooseCommunication,
	readCommunication,
} from "./communication.functions";

const key = ["resident", "communication"];
const useCommunication = () =>
	useQuery({
		queryKey: key,
		queryFn: () => readCommunication(),
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
	});

/** The two answers, with nothing chosen for somebody who was never asked. */
export function Answers({
	value,
	email = true,
}: {
	value?: Answer;
	// Whether there is an address to send to.
	email?: boolean;
}) {
	const id = useId();
	return (
		<div className="grid gap-2 sm:grid-cols-2">
			{(["yes", "no"] as const).map((one) => (
				<label
					key={one}
					className="flex items-start gap-3 rounded-lg border p-3 has-checked:border-primary has-checked:bg-muted has-disabled:opacity-60"
				>
					<input
						type="radio"
						name="electronic"
						value={one}
						required
						defaultChecked={value === one}
						disabled={one === "yes" && !email}
						aria-describedby={`${id}-${one}`}
						className="mt-1 shrink-0"
					/>
					<span>
						<span className="font-medium">{choices[one].label}</span>
						<span
							id={`${id}-${one}`}
							className="block text-sm text-muted-foreground"
						>
							{choices[one].detail}
						</span>
					</span>
				</label>
			))}
		</div>
	);
}
function Choice({
	data,
	submit,
	done,
}: {
	data: NonNullable<Awaited<ReturnType<typeof readCommunication>>>;
	submit: string;
	done: () => Promise<unknown>;
}) {
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	async function save(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (busy) return;
		const data = new FormData(event.currentTarget).get("electronic") as Answer;
		setBusy(true);
		setMessage("");
		try {
			const refusal = await chooseCommunication({ data });
			if (refusal) setMessage(refusal);
			else {
				await done();
				setMessage("Saved.");
			}
		} catch {
			setMessage("Could not save. Refresh and try again.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<form onSubmit={save} className="space-y-4">
			<div className="space-y-2 text-sm [overflow-wrap:anywhere]">
				{data.text.split(/\n{2,}/).map((part) => (
					<p key={part} className="whitespace-pre-line">
						{part}
					</p>
				))}
			</div>
			<fieldset className="min-w-0" disabled={busy}>
				<legend className="sr-only">Electronic communication</legend>
				<Answers
					email={!!data.email}
					value={
						data.electronic === null
							? undefined
							: data.electronic
								? "yes"
								: "no"
					}
				/>
			</fieldset>
			{data.automatic && (
				<p className="text-sm">
					Without email, your automatic payments stop, because each one is
					announced by email first.
				</p>
			)}
			<p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
				{data.email
					? `Address on file · ${data.email}. `
					: "The association has no email address for you. Ask for a correction in My homes. "}
				{alwaysSent}
			</p>
			<div className="flex flex-wrap items-center gap-4">
				<button type="submit" className={button} disabled={busy}>
					{submit}
				</button>
				<output aria-live="polite" className="text-sm">
					{message}
				</output>
			</div>
		</form>
	);
}

/** Once, after the first sign-in and before the application opens. */
export function CommunicationStep({ name }: { name: string }) {
	const router = useRouter();
	const heading = useRef<HTMLHeadingElement>(null);
	const { data, isError, refetch } = useCommunication();
	useEffect(() => heading.current?.focus(), []);
	const reload = () => router.invalidate();
	return (
		<main className="mx-auto max-w-2xl space-y-5 px-4 py-10">
			<header className="space-y-4">
				<div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
					<p>{name}</p>
					<button type="button" className={secondary} onClick={signOut}>
						Sign out
					</button>
				</div>
				<h1
					ref={heading}
					tabIndex={-1}
					className="text-2xl font-semibold focus:outline-none"
				>
					How the association reaches you
				</h1>
			</header>
			{isError ? (
				<p role="alert">
					This page is unavailable.{" "}
					<button
						type="button"
						className={secondary}
						onClick={() => void refetch()}
					>
						Try again
					</button>
				</p>
			) : data ? (
				<>
					<Choice data={data} submit="Continue" done={reload} />
					<p className="text-sm text-muted-foreground">
						You can change this at any time in your account under Notices.
					</p>
				</>
			) : data === null ? (
				<button type="button" className={button} onClick={reload}>
					Continue
				</button>
			) : (
				<p role="status">Loading…</p>
			)}
		</main>
	);
}

/** The same choice in the account. Empty for somebody without a home here. */
export function CommunicationSetting() {
	const client = useQueryClient();
	const { data, isError } = useCommunication();
	if (isError) return <p role="alert">This setting is unavailable.</p>;
	if (data === undefined) return <p role="status">Loading…</p>;
	if (!data)
		return (
			<p className="text-sm text-muted-foreground">
				For owners and residents of a home.
			</p>
		);
	return (
		<Choice
			data={data}
			submit="Save"
			done={() => client.invalidateQueries({ queryKey: ["resident"] })}
		/>
	);
}
