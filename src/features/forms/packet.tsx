import { useState } from "react";
import { button } from "../site/published";
export function Packet({
	packet,
	token = null,
}: {
	packet: {
		id: string;
		asOf: string;
		documents: { id: string; name: string }[];
	};
	token?: string | null;
}) {
	const [error, warn] = useState(false);
	async function download() {
		warn(false);
		try {
			const response = await fetch("/api/closing-statement", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ id: packet.id, token }),
			});
			if (!response.ok) throw new Error();
			const url = URL.createObjectURL(await response.blob());
			const link = document.createElement("a");
			link.href = url;
			link.download = `Statement-${packet.asOf}.pdf`;
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 60000);
		} catch {
			warn(true);
		}
	}
	return (
		<div className="grid min-w-0 gap-2">
			<button className={button} type="button" onClick={download}>
				Download statement · {packet.asOf}
			</button>
			{error && (
				<p role="alert">
					Statement unavailable. Refresh or request an updated copy.
				</p>
			)}
			{packet.documents.map((d) => (
				<a
					key={d.id}
					href={`/api/documents?version=${d.id}`}
					className="underline"
				>
					{d.name}
				</a>
			))}
		</div>
	);
}
