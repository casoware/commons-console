import { useRouter } from "@tanstack/react-router";

/** Any page that fails. It says nothing about what went wrong inside. */
export function PageError() {
	const router = useRouter();
	return (
		<main
			role="alert"
			className="grid min-h-[60dvh] place-items-center p-6 text-center"
		>
			<div>
				<h1 className="text-3xl font-semibold">This page did not load</h1>
				<p className="mt-2 text-sm text-muted-foreground">
					Try again. If it keeps happening, contact the association.
				</p>
				<div className="mt-5 flex justify-center gap-6">
					<button
						type="button"
						className="underline"
						onClick={() => void router.invalidate()}
					>
						Try again
					</button>
					<a className="underline" href="/">
						Return home
					</a>
				</div>
			</div>
		</main>
	);
}
