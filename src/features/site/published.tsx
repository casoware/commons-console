import {
	type EditorDocument,
	textToDocument,
} from "@formless63/editor-core/model";
import { RenderDocument } from "@formless63/editor-renderer";
import "@formless63/editor-renderer/styles.css";
import { IconArrowUpRight } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import type { availableForms } from "./site.functions";

type Site = Awaited<ReturnType<typeof availableForms>>;
type Entry = Site["entries"][number];
export const panel = "surface min-w-0 space-y-3 text-sm";
/** Text in full width and, where buttons follow each other, a row of them. */
export const flow =
	"flex min-w-0 flex-wrap items-center gap-x-2 gap-y-3 [&>:not(button,a)]:basis-full";
export const heading = "text-xl font-semibold tracking-tight";
export const field =
	"mt-1 block w-full min-w-0 rounded-lg border bg-background px-3 py-2 text-sm text-foreground";
export const button =
	"inline-flex items-center justify-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm font-medium text-card-foreground hover:bg-muted disabled:opacity-50";
export const primary =
	"inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50";
export function Body({ text }: { text: string }) {
	if (!text) return null;
	return (
		<div className="max-w-full overflow-auto [overflow-wrap:anywhere] [&_a]:underline">
			<RenderDocument document={textToDocument(text) as EditorDocument} />
		</div>
	);
}
export function FormsList({ entries }: { entries: Entry[] }) {
	return (
		<ul className="divide-y">
			{entries
				.filter((e) => e.section === "form")
				.map((form) => (
					<li key={form.id}>
						<Link
							to="/forms/$reference"
							params={{ reference: form.reference }}
							className="flex items-center justify-between gap-3 py-3 text-sm hover:underline"
						>
							<span>
								<strong>{form.title}</strong>
								{form.endsAt && (
									<span className="block text-muted-foreground">
										Closes {new Date(form.endsAt).toLocaleString("en-US")}
									</span>
								)}
							</span>
							<IconArrowUpRight size={18} aria-hidden />
						</Link>
					</li>
				))}
		</ul>
	);
}
