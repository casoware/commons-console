import "@formless63/viewer-core/styles.css";
import { configurePdf, PdfViewer } from "@formless63/viewer-pdf";
import Worker from "@formless63/viewer-pdf/worker?worker";

configurePdf({ createWorker: () => new Worker() });
export default function Pdf({
	source,
	name,
	height = "65dvh",
	onReady,
}: {
	source: Blob;
	name: string;
	height?: string;
	// The engine has loaded and the file is open.
	onReady?: () => void;
}) {
	return (
		<PdfViewer
			mode="canvas"
			source={source}
			name={name}
			style={{ height }}
			onStatusChange={(status) => status === "ready" && onReady?.()}
		/>
	);
}
