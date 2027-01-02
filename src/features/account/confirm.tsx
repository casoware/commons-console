import { type FormEvent, useEffect, useRef, useState } from "react";
import { authClient } from "#/lib/auth-client";
import { confirmCode, sendConfirmation } from "./account.functions";
import { button, input, secondary } from "./security";
import { confirmFirst } from "./step-up";

// Server functions answer with a message, Better Auth with an error object.
function refused(result: unknown) {
	if (!result || typeof result !== "object") return false;
	const { message, error } = result as { message?: unknown; error?: unknown };
	return (
		message === confirmFirst ||
		error === confirmFirst ||
		(!!error &&
			typeof error === "object" &&
			"message" in error &&
			error.message === confirmFirst)
	);
}

type Way = "app" | "recovery" | "mail";
const asks = {
	app: "Enter the code from your authenticator app.",
	recovery: "Enter one of your recovery codes. It works once.",
};
const others: Record<Way, string> = {
	app: "Use my authenticator",
	recovery: "Use a recovery code",
	mail: "Email me a code instead",
};

let ask: (() => Promise<boolean>) | undefined;
/**
 * Run a sensitive change. When the server wants a fresh code, ask for it and
 * run the change once more. Cancelling returns the server's refusal.
 */
export async function confirmed<T>(change: () => Promise<T>): Promise<T> {
	const result = await change();
	return refused(result) && (await ask?.()) ? change() : result;
}

export function ConfirmDialog({
	email,
	authenticator,
	byMail,
}: {
	email: string;
	authenticator: boolean;
	// False for somebody whose role needs the authenticator.
	byMail: boolean;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const answer = useRef<(confirmed: boolean) => void>(undefined);
	const [by, setBy] = useState<Way>(authenticator ? "app" : "mail");
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const [code, setCode] = useState("");
	async function send() {
		setMessage("");
		try {
			const sent = await sendConfirmation();
			if (!sent.ok) setMessage(sent.message ?? "Could not send a code.");
		} catch {
			setMessage("Could not send a code. Try again.");
		}
	}
	const open = useRef<() => Promise<boolean>>(undefined);
	open.current = () => {
		answer.current?.(false);
		setCode("");
		setMessage("");
		setBy(authenticator ? "app" : "mail");
		dialog.current?.showModal();
		if (!authenticator) void send();
		return new Promise((resolve) => {
			answer.current = resolve;
		});
	};
	useEffect(() => {
		const mine = () => open.current?.() ?? Promise.resolve(false);
		ask = mine;
		return () => {
			if (ask === mine) ask = undefined;
		};
	}, []);
	function finish(ok: boolean) {
		answer.current?.(ok);
		answer.current = undefined;
		dialog.current?.close();
	}
	async function submit(event: FormEvent) {
		event.preventDefault();
		if (busy) return;
		setBusy(true);
		setMessage("");
		try {
			if (by !== "mail") {
				const given = { code: code.trim() };
				const { error } = await (by === "app"
					? authClient.twoFactor.verifyTotp(given)
					: authClient.twoFactor.verifyBackupCode(given));
				if (error) setMessage("Check the code and try again.");
				else finish(true);
			} else {
				const result = await confirmCode({ data: { code: code.trim() } });
				if (result.ok) finish(true);
				else setMessage(result.message ?? "Check the code and try again.");
			}
		} catch {
			setMessage("Check the code and try again.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<dialog
			ref={dialog}
			aria-labelledby="confirm-title"
			onClose={() => finish(false)}
			className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border bg-card p-6 text-foreground shadow-lg backdrop:bg-black/50"
		>
			<form onSubmit={submit} className="space-y-4 text-sm">
				<h2 id="confirm-title" className="text-lg font-semibold">
					Confirm that it is you
				</h2>
				<p className="break-words">
					{by === "mail" ? `Enter the code we sent to ${email}.` : asks[by]}
				</p>
				<label className="block font-medium">
					{by === "recovery" ? "Recovery code" : "Six-digit code"}
					<input
						key={by}
						className={input}
						value={code}
						onChange={(e) => setCode(e.target.value)}
						required
						pattern={by === "recovery" ? undefined : "\\s*[0-9]{6}\\s*"}
						inputMode={by === "recovery" ? "text" : "numeric"}
						autoComplete="one-time-code"
					/>
				</label>
				<p role="status" className="empty:hidden">
					{message}
				</p>
				<div className="flex flex-wrap items-center gap-4">
					<button type="submit" className={button} disabled={busy}>
						Confirm
					</button>
					{(Object.keys(others) as Way[])
						.filter((way) =>
							way === "mail" ? byMail : authenticator && way !== by,
						)
						.map((way) => (
							<button
								key={way}
								type="button"
								className={secondary}
								onClick={() => {
									setBy(way);
									setCode("");
									setMessage("");
									if (way === "mail") void send();
								}}
							>
								{way === by ? "Send a new code" : others[way]}
							</button>
						))}
					<button
						type="button"
						className={secondary}
						onClick={() => finish(false)}
					>
						Cancel
					</button>
				</div>
			</form>
		</dialog>
	);
}
