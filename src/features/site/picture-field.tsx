import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { toast } from "sonner";
import { PictureView } from "./page-view";
import {
	imageLimit,
	imageSide,
	type Photo,
	type Picture,
	type Scene,
	scenes,
} from "./pages";
import { button, field } from "./published";

export type Library = { id: string; name: string }[];

// Drawing the photo again leaves out what the camera wrote into the file, such
// as the place, and keeps pages quick to open.
async function plain(file: File) {
	const bitmap = await createImageBitmap(file, {
		imageOrientation: "from-image",
	});
	const scale = Math.min(1, imageSide / Math.max(bitmap.width, bitmap.height));
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(bitmap.width * scale));
	canvas.height = Math.max(1, Math.round(bitmap.height * scale));
	const context = canvas.getContext("2d");
	if (!context) throw new Error("No canvas");
	// JPEG has no transparency.
	context.fillStyle = "white";
	context.fillRect(0, 0, canvas.width, canvas.height);
	context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	bitmap.close();
	for (const quality of [0.85, 0.7, 0.5]) {
		const blob = await new Promise<Blob | null>((done) =>
			canvas.toBlob(done, "image/jpeg", quality),
		);
		if (blob && blob.size <= imageLimit) return blob;
	}
	throw new Error("Too large");
}
function PhotoUpload({ done }: { done: (id: string) => void }) {
	const client = useQueryClient();
	const [busy, setBusy] = useState(false);
	return (
		<label className={`${button} cursor-pointer focus-within:outline-2`}>
			{busy ? "Adding…" : "Upload a photo"}
			<input
				type="file"
				className="sr-only"
				accept="image/jpeg,image/png,image/webp,image/heic"
				disabled={busy}
				onChange={async (event) => {
					const file = event.target.files?.[0];
					event.target.value = "";
					if (!file) return;
					setBusy(true);
					try {
						const response = await fetch(
							`/api/site-image?name=${encodeURIComponent(file.name)}`,
							{
								method: "POST",
								headers: { "Content-Type": "image/jpeg" },
								body: await plain(file),
							},
						);
						if (!response.ok) throw new Error("Not stored");
						const { id } = (await response.json()) as { id: string };
						await client.invalidateQueries({ queryKey: ["site-pages"] });
						done(id);
					} catch {
						toast.error("Could not use this photo. Try a JPEG or PNG file.");
					} finally {
						setBusy(false);
					}
				}}
			/>
		</label>
	);
}
export function PhotoField({
	value,
	set,
	library,
}: {
	value: Photo;
	set: (value: Photo) => void;
	library: Library;
}) {
	return (
		<div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
			{value.id ? (
				<PictureView picture={value} className="aspect-4/3" />
			) : (
				<div className="grid aspect-4/3 place-items-center rounded-lg border border-dashed text-muted-foreground">
					No photo yet
				</div>
			)}
			<div className="min-w-0 space-y-3">
				<div className="flex flex-wrap items-end gap-3">
					<PhotoUpload done={(id) => set({ ...value, id })} />
					{library.length > 0 && (
						<label className="min-w-40 flex-1">
							Or use an earlier one
							<select
								className={field}
								value={value.id}
								onChange={(event) => set({ ...value, id: event.target.value })}
							>
								<option value="">Choose…</option>
								{library.map((row) => (
									<option key={row.id} value={row.id}>
										{row.name}
									</option>
								))}
							</select>
						</label>
					)}
				</div>
				<label className="block">
					What the photo shows, for people who cannot see it
					<input
						className={field}
						maxLength={300}
						value={value.alt}
						onChange={(event) => set({ ...value, alt: event.target.value })}
					/>
				</label>
			</div>
		</div>
	);
}
export function PictureField({
	value,
	set,
	library,
}: {
	value: Picture;
	set: (value: Picture) => void;
	library: Library;
}) {
	const name = useId();
	return (
		<fieldset className="min-w-0 space-y-3">
			<legend className="mb-1">Picture</legend>
			<div className="flex flex-wrap gap-4">
				{(
					[
						["none", "None"],
						["art", "Drawing"],
						["photo", "Photo"],
					] as const
				).map(([kind, label]) => (
					<label key={kind} className="flex items-center gap-2">
						<input
							type="radio"
							name={name}
							checked={(value?.kind ?? "none") === kind}
							onChange={() =>
								set(
									kind === "none"
										? null
										: kind === "art"
											? { kind, scene: "green" }
											: { kind, id: "", alt: "" },
								)
							}
						/>
						{label}
					</label>
				))}
			</div>
			{value?.kind === "art" && (
				<div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
					<PictureView picture={value} className="aspect-2/1" />
					<label>
						Drawing
						<select
							className={field}
							value={value.scene}
							onChange={(event) =>
								set({ kind: "art", scene: event.target.value as Scene })
							}
						>
							{Object.entries(scenes).map(([key, scene]) => (
								<option key={key} value={key}>
									{scene.name}
								</option>
							))}
						</select>
					</label>
				</div>
			)}
			{value?.kind === "photo" && (
				<PhotoField value={value} set={set} library={library} />
			)}
		</fieldset>
	);
}
