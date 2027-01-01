import type { StatementRequest } from "./statements";

// Send a private statement. The file is the body and the request a header.
export async function sendStatement<T>(
	file: File,
	request: StatementRequest,
): Promise<T> {
	let response: Response;
	try {
		response = await fetch("/api/statements", {
			method: "POST",
			body: file,
			headers: { "X-Statement": encodeURIComponent(JSON.stringify(request)) },
		});
	} catch {
		throw new Error(
			"Unable to confirm the result. Review source history and retry with the same file.",
		);
	}
	const result = await response.json().catch(() => null);
	if (!response.ok || !result)
		throw new Error(result?.error ?? "Could not read this statement.");
	return result;
}
