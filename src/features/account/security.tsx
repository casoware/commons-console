import { useMemo, useState } from "react";
import { qrPath } from "./qr";

export const button =
	"inline-flex min-h-10 items-center justify-center rounded-lg bg-primary px-4 py-2 font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2";
export const secondary =
	"text-sm font-medium text-foreground underline underline-offset-4 disabled:opacity-60";
export const outline =
	"min-h-10 w-full rounded-lg border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2";
export const input =
	"mt-1 block min-h-11 w-full rounded-lg border bg-background px-3 py-2 font-normal focus-visible:outline-2 focus-visible:outline-offset-2";

export function RecoveryCodes({ codes }: { codes: string[] }) {
	const [copied, setCopied] = useState(false);
	return (
		<section className="space-y-3 border-l-4 border-primary pl-3">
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
/** The QR code for a computer screen, and a link and the key for a phone. */
export function AuthenticatorKey({ uri }: { uri: string }) {
	const code = useMemo(() => qrPath(uri), [uri]);
	const [copied, setCopied] = useState(false);
	const key = new URL(uri).searchParams.get("secret") ?? "";
	return (
		<section className="space-y-3">
			<p>
				Scan this code with an authenticator app. On your phone,{" "}
				<a className="font-medium underline underline-offset-4" href={uri}>
					open it in the app
				</a>{" "}
				instead.
			</p>
			{/* Scanners expect dark modules on a light ground in both themes. */}
			<svg
				role="img"
				aria-label="QR code for your authenticator app"
				viewBox={`0 0 ${code.size} ${code.size}`}
				shapeRendering="crispEdges"
				className="mx-auto block w-full max-w-56 rounded-lg border"
			>
				<rect width={code.size} height={code.size} fill="#fff" />
				<path d={code.path} fill="#000" />
			</svg>
			<div>
				<p>Or enter this setup key as a time-based account.</p>
				<code className="mt-1 block break-all rounded-md bg-muted p-3 select-all">
					{key}
				</code>
				<button
					type="button"
					className={`${secondary} mt-2`}
					onClick={async () => {
						try {
							await navigator.clipboard.writeText(key);
							setCopied(true);
						} catch {
							setCopied(false);
						}
					}}
				>
					{copied ? "Copied" : "Copy setup key"}
				</button>
			</div>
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
		<button className={outline} type="button" onClick={onClick}>
			{link ? "Link" : "Continue with"}{" "}
			{provider === "google" ? "Google" : "Facebook"}
		</button>
	);
}
