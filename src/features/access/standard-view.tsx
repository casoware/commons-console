import { useState } from "react";
import { button, secondary } from "#/features/account/security";
import { applyStandardRights, previewStandardRights } from "./access.functions";

type Preview = NonNullable<Awaited<ReturnType<typeof previewStandardRights>>>;
const count = (n: number, one: string, many = `${one}s`) =>
	`${n} ${n === 1 ? one : many}`;

export function StandardRights({ done }: { done: () => Promise<void> }) {
	const [preview, setPreview] = useState<Preview>();
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	async function run(work: () => Promise<void>) {
		setBusy(true);
		setMessage("");
		try {
			await work();
		} catch {
			setMessage("Could not check approvals. Refresh and try again.");
		} finally {
			setBusy(false);
		}
	}
	const check = () =>
		run(async () => {
			const counts = await previewStandardRights();
			if (!counts) throw new Error();
			setPreview(counts);
		});
	const apply = (expected: number) =>
		run(async () => {
			const result = await applyStandardRights({ data: { expected } });
			setPreview(undefined);
			setMessage(
				result.ok
					? `${count(expected, "right")} added.`
					: (result.message ?? "Could not add the rights."),
			);
			if (result.ok) await done();
		});
	return (
		<section className="min-w-0 space-y-3 rounded-xl border bg-card p-4 text-sm">
			<h2 className="text-base font-semibold">Standard resident rights</h2>
			<p className="text-muted-foreground">
				Approving a claim adds these rights for that home. Use this to bring
				earlier approvals up to the same set.
			</p>
			<output aria-live="polite" className="block empty:hidden">
				{message}
			</output>
			{preview && (
				<div className="space-y-2">
					<p>
						{count(preview.accounts, "approved person", "approved people")} ·{" "}
						{count(preview.homes, "home")} ·{" "}
						<strong>
							{preview.total
								? `${count(preview.total, "right")} to add`
								: "nothing to add"}
						</strong>
					</p>
					{preview.rights.length > 0 && (
						<ul className="grid gap-1 sm:grid-cols-2">
							{preview.rights.map((row) => (
								<li key={row.label}>
									{row.label} · {row.count}
								</li>
							))}
						</ul>
					)}
					{preview.removed > 0 && (
						<p>
							{count(preview.removed, "right")} revoked after approval will stay
							revoked.
						</p>
					)}
				</div>
			)}
			{preview && preview.total > 0 ? (
				<div className="flex flex-wrap items-center gap-4">
					<button
						type="button"
						className={button}
						disabled={busy}
						onClick={() => void apply(preview.total)}
					>
						Apply standard resident rights
					</button>
					<button
						type="button"
						className={secondary}
						disabled={busy}
						onClick={() => setPreview(undefined)}
					>
						Cancel
					</button>
				</div>
			) : (
				<button
					type="button"
					className={button}
					disabled={busy}
					onClick={() => void check()}
				>
					Check approvals
				</button>
			)}
		</section>
	);
}
