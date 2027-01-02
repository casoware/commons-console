import { lazy, Suspense, useEffect, useState } from "react";
import { Dialog } from "#/components/dialog";

const Pdf = lazy(() => import("./pdf"));
const limit = 128 * 1024;

/** The file itself, as far as a browser can show it without running it. */
export function Preview({
	name,
	fileName,
	href,
	close,
}: {
	name: string;
	fileName: string;
	href: string;
	close: () => void;
}) {
	const [result, setResult] = useState<Blob | string>();
	useEffect(() => {
		const controller = new AbortController();
		async function load() {
			const response = await fetch(href, {
				signal: controller.signal,
				cache: "no-store",
			});
			if (!response.ok) throw new Error();
			const blob = await response.blob();
			if ((await blob.slice(0, 5).text()) === "%PDF-")
				setResult(new Blob([blob], { type: "application/pdf" }));
			else if (/\.(txt|md|csv)$/i.test(fileName))
				setResult(
					(await blob.slice(0, limit).text()) +
						(blob.size > limit ? "\n… Preview limited to 128 KB." : ""),
				);
			else
				setResult("No preview for this format. Download the document instead.");
		}
		load().catch(() => {
			if (!controller.signal.aborted)
				setResult("Preview unavailable. Check your access.");
		});
		return () => controller.abort();
	}, [fileName, href]);
	return (
		<Dialog title={name} wide close={close}>
			{result === undefined ? (
				<p role="status">Loading preview…</p>
			) : typeof result === "string" ? (
				<pre className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
					{result}
				</pre>
			) : (
				<Suspense fallback={<p>Opening PDF…</p>}>
					<Pdf source={result} name={fileName} />
				</Suspense>
			)}
		</Dialog>
	);
}
