import { createFileRoute, Link } from "@tanstack/react-router";
import { Library } from "#/features/documents/library";
export const Route = createFileRoute("/records")({ component: Records });
function Records() {
	return (
		<main className="mx-auto max-w-4xl space-y-4 p-4">
			<Link className="text-sm font-medium underline" to="/">
				Home
			</Link>
			<Library />
		</main>
	);
}
