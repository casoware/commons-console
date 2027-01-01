import { useQuery } from "@tanstack/react-query";
import { type FormEvent, lazy, Suspense, useEffect, useState } from "react";
import { button } from "#/features/account/security";
import { profile } from "./input";
import { readMailProfile, saveMailProfile } from "./mail.functions";
import { cleanSignature, signatureLimit } from "./signature";

const RichField = lazy(() => import("#/features/site/rich-field"));
const notices = [
	["notifyNew", "A new conversation that nobody has taken"],
	["notifyAssigned", "A conversation is assigned to me"],
	["notifyFollowed", "A new message in a conversation I follow"],
] as const;

/** How the person signs and what they hear about. Nothing without a mailbox. */
export function MailProfile({ userId }: { userId: string }) {
	const { data, refetch } = useQuery({
		queryKey: ["mail-profile", userId],
		queryFn: () => readMailProfile(),
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
	});
	const [text, setText] = useState<string>();
	const [message, setMessage] = useState("");
	const [busy, setBusy] = useState(false);
	const shown = !!data;
	// The page arrives before this part of it.
	useEffect(() => {
		if (shown && location.hash === "#signature")
			document.getElementById("signature")?.scrollIntoView();
	}, [shown]);
	if (!data) return null;
	const signature = text ?? data.signature;
	const length = cleanSignature(signature).length;
	async function save(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const parsed = profile.safeParse({
			signature,
			...Object.fromEntries(notices.map(([key]) => [key, form.has(key)])),
		});
		if (!parsed.success) {
			setMessage(parsed.error.issues[0].message);
			return;
		}
		setBusy(true);
		try {
			await saveMailProfile({ data: parsed.data });
			setMessage("Saved.");
			await refetch();
		} catch {
			setMessage("Could not save. Try again.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<section id="signature" className="scroll-mt-20 space-y-3 border-t pt-5">
			<h2 className="font-medium">Shared mail</h2>
			<form className="space-y-3 text-sm" onSubmit={save}>
				<p id="signature-label">
					Signature{" "}
					<span className="text-xs text-muted-foreground">
						{length} of {signatureLimit.characters} characters. It goes below
						every message you send from a shared mailbox. {"{name}"} and{" "}
						{"{office}"} stand for your name and the office you act for.
					</span>
				</p>
				<div className="min-w-0 rounded-lg border bg-background">
					<Suspense fallback={<p className="p-3">Loading editor…</p>}>
						<RichField
							id="mail-signature"
							value={data.signature}
							set={setText}
						/>
					</Suspense>
				</div>
				{!length && (
					<p className="text-xs text-muted-foreground">
						Without one, your messages end with {data.name} and the title of
						your office.
					</p>
				)}
				<fieldset className="grid gap-1">
					<legend className="mb-1">Notify me, here and by email</legend>
					{notices.map(([key, title]) => (
						<label key={key}>
							<input type="checkbox" name={key} defaultChecked={data[key]} />{" "}
							{title}
						</label>
					))}
				</fieldset>
				{message && <p role="status">{message}</p>}
				<button type="submit" className={button} disabled={busy}>
					Save
				</button>
			</form>
		</section>
	);
}
