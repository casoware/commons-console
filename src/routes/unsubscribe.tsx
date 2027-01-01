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
				<h1 className={heading}>Optional news</h1>
				<p>Official notice preferences stay the same.</p>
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
										? "Optional news emails stopped."
										: "Link unavailable. Use contact preferences in My homes."),
							);
						}}
					>
						Stop optional news emails
					</button>
				)}
			</section>
		</main>
	);
}
