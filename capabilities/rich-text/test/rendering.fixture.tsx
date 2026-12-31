import { RenderDocument } from "@formless63/editor-renderer";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { RichTextExample } from "../../../src/integrations/rich-text/RichTextExample";

test("renders a readable preview before the interactive editor loads", () => {
	const html = renderToStaticMarkup(<RichTextExample />);
	expect(html).toContain("Hello rich text");
	expect(html).toContain("Loading editor");
	expect(html).not.toContain("contenteditable");
});

test("renders document text as escaped markup", () => {
	const html = renderToStaticMarkup(
		<RenderDocument document={{ type: "doc", content: [
			{ type: "paragraph", content: [{ type: "text", text: "<script>alert(1)</script>" }] },
		]}} />,
	);
	expect(html).toContain("&lt;script&gt;");
	expect(html).not.toContain("<script>");
});
