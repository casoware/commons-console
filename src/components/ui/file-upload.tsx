// Adapted from the parts of the Dice UI file upload. The queue and the request
// belong to the screen. See THIRD-PARTY-NOTICES.md.
import {
	IconCheck,
	IconFile,
	IconFileSpreadsheet,
	IconFileText,
	IconFileTypePdf,
	IconFileZip,
	IconPhoto,
	IconUpload,
} from "@tabler/icons-react";
import { type ComponentProps, type ReactNode, useRef } from "react";
import { cn } from "#/lib/utils";
import { Progress } from "./progress";

export const fileSize = (bytes: number) => {
	const units = ["B", "KB", "MB", "GB"];
	const step = bytes
		? Math.min(units.length - 1, Math.floor(Math.log2(bytes) / 10))
		: 0;
	return `${(bytes / 1024 ** step).toFixed(step > 1 ? 1 : 0)} ${units[step]}`;
};
function iconOf(name: string) {
	const ending = name.split(".").at(-1)?.toLowerCase() ?? "";
	if (ending === "pdf") return IconFileTypePdf;
	if (["png", "jpg", "jpeg", "webp", "gif", "heic"].includes(ending))
		return IconPhoto;
	if (["xls", "xlsx", "csv", "ods"].includes(ending))
		return IconFileSpreadsheet;
	if (["doc", "docx", "txt", "md", "rtf", "odt"].includes(ending))
		return IconFileText;
	return ending === "zip" ? IconFileZip : IconFile;
}

/** Opens the file chooser of the device. Also for a place to drop files on. */
export function FileUploadTrigger({
	onFiles,
	children,
	...props
}: Omit<ComponentProps<"button">, "onClick"> & {
	onFiles: (files: FileList) => void;
}) {
	const input = useRef<HTMLInputElement>(null);
	return (
		<>
			<button type="button" {...props} onClick={() => input.current?.click()}>
				{children}
			</button>
			<input
				ref={input}
				type="file"
				multiple
				hidden
				onChange={(event) => {
					if (event.target.files?.length) onFiles(event.target.files);
					// The same file again is a choice as well.
					event.target.value = "";
				}}
			/>
		</>
	);
}
/** A place that is empty and takes files: drop them there or click it. */
export function FileUploadDropzone({
	onFiles,
	over,
	label,
	className,
}: {
	onFiles: (files: FileList) => void;
	// Whether files are held over it.
	over?: boolean;
	label: string;
	className?: string;
}) {
	return (
		<FileUploadTrigger
			onFiles={onFiles}
			className={cn(
				"flex w-full flex-col items-center justify-center gap-2 border border-dashed border-input px-4 py-10 text-sm text-muted-foreground hover:bg-muted/50",
				over && "border-primary bg-primary/10 text-foreground",
				className,
			)}
		>
			<IconUpload size={20} aria-hidden />
			{label}
		</FileUploadTrigger>
	);
}
export function FileUploadList({ className, ...props }: ComponentProps<"ul">) {
	return (
		<ul
			className={cn("max-h-72 divide-y overflow-y-auto", className)}
			{...props}
		/>
	);
}
/** One file with how far it is, and below it what to say or do about it. */
export function FileUploadItem({
	name,
	size,
	state,
	progress,
	children,
}: {
	name: string;
	size?: number;
	state: "waiting" | "sending" | "done" | "stopped";
	progress: number;
	children?: ReactNode;
}) {
	const Mark = iconOf(name);
	return (
		<li className="flex gap-2.5 px-3 py-2">
			<Mark
				size={18}
				className="mt-0.5 shrink-0 text-muted-foreground"
				aria-hidden
			/>
			<div className="min-w-0 flex-1 space-y-1">
				<div className="flex items-start gap-2">
					<span className="min-w-0 flex-1 break-words">{name}</span>
					{state === "done" ? (
						<IconCheck
							size={16}
							className="mt-0.5 shrink-0 text-success"
							aria-label="Added"
						/>
					) : (
						<span className="shrink-0 text-xs leading-5 tabular-nums text-muted-foreground">
							{state === "waiting"
								? "Waiting"
								: state === "sending"
									? `${Math.round(progress * 100)}%`
									: size !== undefined && fileSize(size)}
						</span>
					)}
				</div>
				{state === "sending" && (
					<Progress value={progress} label={`Progress of ${name}`} />
				)}
				{children}
			</div>
		</li>
	);
}
