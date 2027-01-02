import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { unsubscribe } from "#/features/meetings/events.functions";
import { limitText } from "#/features/protection/model";
import { heading, panel, primary } from "#/features/site/published";
export const Route = createFileRoute("/unsubscribe")({
	component: Unsubscribe,
});
function Unsubscribe() {
	const [token, setToken] = useState("");
	const [result, setResult] = useState("");
	useEffect(() => {
		setToken(location.hash.slice(1));
	}, []);
	return (
		<main className="mx-auto max-w-lg p-6">
			<section className={panel}>
				<h1 className={heading}>Email from the association</h1>
				<p>
					This stops all of it: notices, invoices and news. Required mailings
					then come by post. Messages about your account continue.
				</p>
				{result ? (
					<p role="status">{result}</p>
				) : (
					<button
						className={primary}
						type="button"
						onClick={async () => {
							let limited: string | undefined;
							const ok =
								token.length === 43 &&
								(await unsubscribe({ data: token }).catch((error) => {
									limited = limitText(error);
									return false;
								}));
							setResult(
								limited ??
									(ok
										? "Email from the association is stopped. You can turn it on again in your account under Notices."
										: "This link no longer works. Sign in and choose under Notices in your account."),
							);
						}}
					>
						Stop email from the association
					</button>
				)}
			</section>
		</main>
	);
}
