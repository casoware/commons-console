import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { FeeText } from "#/features/forms/fee-editor";
import { openForm } from "#/features/forms/forms.functions";
import { limitText } from "#/features/protection/model";
import { visible } from "#/features/site/input";
import {
	Body,
	button,
	field,
	heading,
	panel,
	primary,
} from "#/features/site/published";
import { PublicScreen } from "#/features/site/shell";
import { siteFrame } from "#/features/site/site.functions";
export const Route = createFileRoute("/forms/$reference")({
	loader: () => siteFrame(),
	component: FormView,
});
type Form = NonNullable<Awaited<ReturnType<typeof openForm>>>;
function FormView() {
	const { reference } = Route.useParams();
	const frame = Route.useLoaderData();
	const page = useQuery({
		queryKey: ["intake", reference],
		queryFn: () => openForm({ data: reference }),
		staleTime: Infinity,
		retry: false,
		gcTime: 0,
	});
	return (
		<PublicScreen frame={frame} narrow>
			{frame.signedIn && (
				<Link
					className="text-sm font-medium text-primary hover:underline"
					to="/app/forms"
				>
					My forms
				</Link>
			)}
			{page.isPending ? (
				<p role="status">Loading…</p>
			) : !page.data ? (
				<p role="alert">
					{limitText(page.error) ??
						"Form unavailable. Sign in to check restricted forms."}
				</p>
			) : (
				<Questionnaire key={page.data.id} form={page.data} />
			)}
		</PublicScreen>
	);
}
const result = z.discriminatedUnion("ok", [
	z.object({
		ok: z.literal(true),
		receipt: z.object({ reference: z.string(), createdAt: z.iso.datetime() }),
	}),
	z.object({ ok: z.literal(false), message: z.string() }),
]);
function Questionnaire({ form }: { form: Form }) {
	const [answers, setAnswers] = useState<Record<string, string>>({});
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [receipt, setReceipt] = useState<{
		reference: string;
		createdAt: string;
	}>();
	const state = new Map<string, string>();
	const questions = form.fields.filter((f) => {
		if (!visible(f, state)) return false;
		state.set(f.id, answers[f.id] ?? (f.type === "checkbox" ? "No" : ""));
		return true;
	});
	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const data = new FormData(event.currentTarget);
		data.set("signature", form.signature);
		data.set("payload", form.payload);
		setBusy(true);
		setError("");
		try {
			const response = await fetch("/api/forms", {
				method: "POST",
				body: data,
			});
			const outcome = result.parse(await response.json());
			if (outcome.ok) setReceipt(outcome.receipt);
			else setError(outcome.message);
		} catch {
			setError(
				"Submission unconfirmed. Retry from this page to keep the same reference.",
			);
		} finally {
			setBusy(false);
		}
	}
	if (receipt)
		return (
			<section className={panel}>
				<h1 className={heading}>Submission received</h1>
				<p>
					{form.title} · Version {form.revision}
				</p>
				<p>{new Date(receipt.createdAt).toLocaleString("en-US")}</p>
				<p>Reference · {receipt.reference}</p>
				<button
					className={button}
					type="button"
					onClick={() =>
						navigator.clipboard.writeText(receipt.reference).then(
							() => toast.success("Copied"),
							() => toast.error("Copy failed"),
						)
					}
				>
					Copy reference
				</button>
			</section>
		);
	return (
		<form className={panel} method="post" onSubmit={submit}>
			<h1 className={heading}>{form.title}</h1>
			<p className="text-muted-foreground">
				Version {form.revision}
				{form.endsAt &&
					` · Closes ${new Date(form.endsAt).toLocaleString("en-US")}`}
			</p>
			<Body text={form.body} />
			<FeeText {...form} />
			<fieldset className="grid min-w-0 gap-4" disabled={busy}>
				{questions.map((f) => {
					const props = { id: f.id, name: f.id, required: f.required };
					const prompt = (
						<>
							{f.label}
							{f.required && (
								<span className="font-normal text-muted-foreground">
									{" "}
									· Required
								</span>
							)}
						</>
					);
					const set = (value: string) =>
						setAnswers({ ...answers, [f.id]: value });
					if (f.type === "section")
						return (
							<h2
								className="mt-2 border-t pt-3 text-lg font-semibold"
								key={f.id}
							>
								{f.label}
							</h2>
						);
					if (f.type === "instruction")
						return (
							<p className="whitespace-pre-line" key={f.id}>
								{f.label}
							</p>
						);
					if (f.type === "acknowledge" || f.type === "checkbox")
						return (
							<label className="flex items-start gap-2" key={f.id}>
								<input
									className="mt-1"
									type="checkbox"
									value="Yes"
									checked={answers[f.id] === "Yes"}
									onChange={(e) => set(e.target.checked ? "Yes" : "No")}
									{...props}
								/>
								<span>{prompt}</span>
							</label>
						);
					return (
						<label key={f.id} htmlFor={f.id} className="min-w-0 font-medium">
							{prompt}
							{f.type === "select" ? (
								<select
									className={field}
									{...props}
									value={answers[f.id] ?? ""}
									onChange={(e) => set(e.target.value)}
								>
									<option value="">Choose…</option>
									{f.choices.map((choice) => (
										<option key={choice}>{choice}</option>
									))}
								</select>
							) : f.type === "property" ? (
								<select className={field} {...props}>
									<option value="">
										{form.homes.length
											? "Choose an approved home"
											: "No approved homes available"}
									</option>
									{form.homes.map((h) => (
										<option value={h.id} key={h.id}>
											{h.name}
										</option>
									))}
								</select>
							) : f.type === "paragraph" ? (
								<textarea
									rows={4}
									maxLength={8000}
									className={field}
									{...props}
								/>
							) : f.type === "file" ? (
								<>
									<input
										className={field}
										type="file"
										accept=".pdf,.jpg,.jpeg,.png"
										{...props}
									/>
									<span className="text-xs">
										PDF, JPEG or PNG · 8 MiB each · 16 MiB total including
										answers
									</span>
								</>
							) : (
								<input
									{...props}
									className={field}
									type={
										f.type === "phone"
											? "tel"
											: f.type === "email"
												? "email"
												: f.type === "date"
													? "date"
													: "text"
									}
									inputMode={
										f.type === "number" || f.type === "money"
											? "decimal"
											: undefined
									}
									maxLength={f.type === "signature" ? 180 : 500}
									placeholder={
										f.type === "signature"
											? "Type your full name"
											: f.type === "money"
												? "0.00"
												: undefined
									}
								/>
							)}
						</label>
					);
				})}
				{form.guest && (
					<>
						<div aria-hidden="true" className="sr-only">
							<label>
								Website
								<input tabIndex={-1} autoComplete="off" name="website" />
							</label>
						</div>
						<label className="min-w-0 font-medium">
							Receipt email
							<input
								type="email"
								name="receiptEmail"
								autoComplete="email"
								required
								maxLength={254}
								className={field}
							/>
						</label>
					</>
				)}
			</fieldset>
			{error && (
				<p role="alert" className="text-destructive">
					{error}
				</p>
			)}
			<button type="submit" className={primary} disabled={busy}>
				{busy ? "Submitting…" : "Submit form"}
			</button>
		</form>
	);
}
