import "@formless63/viewer-core/styles.css";
import { configurePdf, PdfViewer } from "@formless63/viewer-pdf";
import Worker from "@formless63/viewer-pdf/worker?worker";

configurePdf({ createWorker: () => new Worker() });
export default function Pdf({ source, name }: { source: Blob; name: string }) {
	return (
		<PdfViewer
			mode="canvas"
			source={source}
			name={name}
			style={{ height: "65dvh" }}
		/>
	);
}
