import { useState } from "react";
export const button =
	"inline-flex min-h-10 items-center justify-center rounded-lg bg-primary px-4 py-2 font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2";
export const secondary =
	"text-sm font-medium text-foreground underline underline-offset-4 disabled:opacity-60";
export const input =
	"mt-1 block min-h-11 w-full rounded-lg border bg-background px-3 py-2 font-normal focus-visible:outline-2 focus-visible:outline-offset-2";

export function RecoveryCodes({ codes }: { codes: string[] }) {
	const [copied, setCopied] = useState(false);
	return (
		<section className="space-y-3 rounded-lg border p-4">
			<h2 className="font-semibold">Save your recovery codes</h2>
			<p className="text-sm text-muted-foreground">
				Store these somewhere safe. Each code works once if you lose your
				authenticator.
			</p>
			<ul className="grid grid-cols-2 gap-1 font-mono text-sm">
				{codes.map((code) => (
					<li key={code}>{code}</li>
				))}
			</ul>
			<button
				type="button"
				className={secondary}
				onClick={async () => {
					try {
						await navigator.clipboard.writeText(codes.join("\n"));
						setCopied(true);
					} catch {
						setCopied(false);
					}
				}}
			>
				{copied ? "Copied" : "Copy recovery codes"}
			</button>
		</section>
	);
}
export function ProviderButton({
	provider,
	link,
	onClick,
}: {
	provider: "google" | "facebook";
	link?: boolean;
	onClick: () => void;
}) {
	return (
		<button
			className="w-full rounded-lg border px-3 py-2 text-sm font-medium hover:bg-muted"
			type="button"
			onClick={onClick}
		>
			{link ? "Link" : "Continue with"}{" "}
			{provider === "google" ? "Google" : "Facebook"}
		</button>
	);
}
