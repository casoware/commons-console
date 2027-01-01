import { useState } from "react";
import {
	PROJECT_DESCRIPTION_MAX_LENGTH,
	PROJECT_NAME_MAX_LENGTH,
	type ProjectInput,
	projectInputSchema,
} from "./project-schema";

export function ProjectForm({
	initial,
	submitting,
	onSubmit,
	onCancel,
}: {
	initial?: ProjectInput;
	submitting?: boolean;
	onSubmit: (value: ProjectInput) => Promise<void>;
	onCancel?: () => void;
}) {
	const [error, setError] = useState<string>();
	return (
		<form
			className="space-y-4"
			onSubmit={(event) => {
				event.preventDefault();
				const fields = new FormData(event.currentTarget);
				const input = {
					name: String(fields.get("name")),
					description: String(fields.get("description")),
				};
				const parsed = projectInputSchema.safeParse(input);
				setError(parsed.error?.issues[0]?.message);
				if (parsed.success) void onSubmit(input);
			}}
		>
			<label className="block text-sm font-medium">
				Name
				<input
					name="name"
					maxLength={PROJECT_NAME_MAX_LENGTH}
					className="mt-1 w-full rounded-lg border bg-background px-3 py-2"
					defaultValue={initial?.name}
				/>
				{error && (
					<span className="mt-1 block text-sm text-destructive">{error}</span>
				)}
			</label>
			<label className="block text-sm font-medium">
				Description{" "}
				<span className="font-normal text-muted-foreground">(optional)</span>
				<textarea
					name="description"
					maxLength={PROJECT_DESCRIPTION_MAX_LENGTH}
					className="mt-1 min-h-24 w-full rounded-lg border bg-background px-3 py-2"
					defaultValue={initial?.description ?? ""}
				/>
			</label>
			<div className="flex gap-2">
				<button
					className="rounded-lg bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50"
					disabled={submitting}
					type="submit"
				>
					{submitting ? "Saving…" : "Save project"}
				</button>
				{onCancel && (
					<button
						className="rounded-lg border px-4 py-2"
						type="button"
						onClick={onCancel}
					>
						Cancel
					</button>
				)}
			</div>
		</form>
	);
}
