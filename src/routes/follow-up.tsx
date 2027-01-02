import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { externalFollowup } from "#/features/forms/forms.functions";
import { Packet } from "#/features/forms/packet";
import { limitText } from "#/features/protection/model";
import { nameOf } from "#/features/references/names";
import { field, heading, panel, primary } from "#/features/site/published";
export const Route = createFileRoute("/follow-up")({ component: Followup });
function Followup() {
	const token = useRef("");
	const [row, setRow] =
		useState<Awaited<ReturnType<typeof externalFollowup>>>();
	const [busy, setBusy] = useState(false);
	const [limited, setLimited] = useState<string>();
	useEffect(() => {
		if (!token.current) {
			token.current = location.hash.slice(1);
			history.replaceState(history.state, "", location.pathname);
		}
		void externalFollowup({ data: { token: token.current } }).then(
			setRow,
			(error) => {
				setLimited(limitText(error));
				setRow(null);
			},
		);
	}, []);
	return (
		<main className="mx-auto max-w-xl space-y-4 p-5">
			<Link to="/" className="text-sm underline">
				Home
			</Link>
			<section className={panel}>
				<h1 className={heading}>Submission status</h1>
				{row === undefined ? (
					<p role="status">Checking your link…</p>
				) : !row ? (
					<p role="alert">
						{limited ??
							"This link is unavailable. Open the latest email or contact the board."}
					</p>
				) : (
					<>
						<p>Reference · {nameOf(row.id)}</p>
						<p className="capitalize">
							{row.status} · {row.createdAt.toLocaleDateString("en-US")}
						</p>
						{row.packet && <Packet token={token.current} packet={row.packet} />}
						{row.request && (
							<form
								className="space-y-3"
								onSubmit={async (event) => {
									event.preventDefault();
									const message = String(
										new FormData(event.currentTarget).get("message") ?? "",
									);
									setBusy(true);
									try {
										setRow(
											await externalFollowup({
												data: { token: token.current, message },
											}),
										);
									} catch (error) {
										setLimited(limitText(error));
										setRow(null);
									} finally {
										setBusy(false);
									}
								}}
							>
								<p className="whitespace-pre-line">{row.request}</p>
								<label className="block">
									Your reply
									<textarea
										rows={5}
										name="message"
										required
										maxLength={4000}
										className={field}
									/>
								</label>
								<button type="submit" className={primary} disabled={busy}>
									Send reply
								</button>
							</form>
						)}
					</>
				)}
			</section>
		</main>
	);
}
