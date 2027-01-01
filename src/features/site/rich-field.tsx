import {
	documentToText,
	type EditorDocument,
	textToDocument,
} from "@formless63/editor-core/model";
import { RichTextEditor } from "@formless63/editor-react";
import "@formless63/editor-react/styles.css";
import "./rich-field.css";
import { useState } from "react";

// Show the toolbar instead of menus that appear on selected text. The editor
// reads its mode from here when it opens.
try {
	localStorage.setItem("rich.editor.viewMode", "richtext-toolbar");
} catch {}

// Loaded only in the page editor. Pages keep the same text form as every other
// text of the application, so the editor saves nothing by itself.
export default function RichField({
	id,
	value,
	set,
}: {
	id: string;
	value: string;
	set: (value: string) => void;
}) {
	const [initial] = useState(() => textToDocument(value));
	return (
		<RichTextEditor
			className="page-words"
			documentId={id}
			initialContent={initial}
			version={0}
			warnBeforeUnload={false}
			placeholder="Write here"
			onContentChange={(content: EditorDocument) =>
				set(documentToText(content))
			}
			onSave={async ({ expectedVersion }) => ({ version: expectedVersion + 1 })}
		/>
	);
}
