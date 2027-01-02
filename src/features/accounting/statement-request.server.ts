import { createHash } from "node:crypto";
import { fileDelivery } from "@formless63/file-delivery";
import { and, eq } from "drizzle-orm";
import { db } from "#/db";
import { can, requireActor, under } from "#/features/access/access.server";
import {
	askedFor,
	referenceFor,
} from "#/features/references/references.server";
import { refusalText } from "#/lib/fault.server";
import { fromOwnPage } from "#/lib/origin.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { modify } from "./finance.server";
import { bankAccounts, statementImports } from "./finance-schema";
import { parseStatement, readColumns } from "./parse-statement.server";
import { AccountingError } from "./setup.server";
import {
	checkStatement,
	importStatement,
	saveExceptions,
} from "./statement-store.server";
import { maxBytes, statementRequest } from "./statements";

const files = createPrivateFiles(["statements"]);
const headers = {
	"Cache-Control": "private, no-store",
	"X-Content-Type-Options": "nosniff",
};
const hash = (bytes: Uint8Array | string) =>
	createHash("sha256").update(bytes).digest("hex");

async function readUpload(
	request: Request,
	signal: AbortSignal,
	limit: number,
) {
	if (!request.body) throw new AccountingError("Choose a nonempty statement.");
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let length = 0;
	const cancel = () => void reader.cancel().catch(() => {});
	signal.addEventListener("abort", cancel, { once: true });
	try {
		while (true) {
			signal.throwIfAborted();
			const part = await reader.read();
			if (part.done) break;
			length += part.value.length;
			if (length > limit)
				throw new AccountingError(
					`Choose a statement of at most ${limit / 1024 / 1024} MB.`,
				);
			chunks.push(part.value);
		}
		signal.throwIfAborted();
		return Buffer.concat(chunks);
	} finally {
		signal.removeEventListener("abort", cancel);
		cancel();
	}
}

export async function handleStatement({ request }: { request: Request }) {
	try {
		const actor = under(
			await requireActor(request.headers),
			"accounting.correct",
		);
		const signal = AbortSignal.any([
			request.signal,
			AbortSignal.timeout(30000),
		]);
		if (request.method === "GET") {
			const id = await askedFor(db, request, "FILE");
			const lookup = () =>
				db
					.select()
					.from(statementImports)
					.where(
						and(
							can(actor, "accounting.view"),
							can(actor, "accounting.export"),
							eq(statementImports.id, id),
						),
					);
			const [record] = await lookup();
			if (!record?.storageKey)
				return new Response(null, { status: 404, headers });
			const { body, contentLength } = await files.getObject(record.storageKey, {
				signal,
			});
			try {
				if (contentLength !== record.byteCount || contentLength > maxBytes)
					throw new Error();
				const chunks: Buffer[] = [];
				for await (const chunk of body) chunks.push(chunk);
				signal.throwIfAborted();
				const bytes = Buffer.concat(chunks);
				if (hash(bytes) !== record.digest || !(await lookup()).length)
					throw new Error();
				return new Response(bytes, {
					headers: {
						...headers,
						...fileDelivery({
							contentType: "application/octet-stream",
							filename: `${await referenceFor(db, id)}.${record.format}`,
							download: true,
						}).headers,
					},
				});
			} finally {
				body.destroy();
			}
		}
		if (!fromOwnPage(request))
			return new Response(null, { status: 403, headers });
		const input = statementRequest.parse(
			JSON.parse(decodeURIComponent(request.headers.get("X-Statement") ?? "")),
		);
		const allowed = modify(actor);
		const lookup = () =>
			db
				.select()
				.from(bankAccounts)
				.where(and(allowed, eq(bankAccounts.id, input.bankId)));
		const [bank] = await lookup();
		if (!bank) return new Response(null, { status: 403, headers });
		const bytes = await readUpload(request, signal, maxBytes);
		if (input.inspect) {
			const columns = readColumns(bytes);
			if (!(await lookup()).length)
				return new Response(null, { status: 403, headers });
			return Response.json(columns, { headers });
		}
		const parsed = parseStatement(bytes, bank.kind, input.mapping);
		const digest = hash(bytes);
		const confirmation = hash(
			JSON.stringify([input.bankId, input.format, input.mapping, digest]),
		);
		if (!input.confirmation) {
			if (!(await lookup()).length)
				return new Response(null, { status: 403, headers });
			const { mapping } = input;
			const check = await checkStatement(db, allowed, {
				bankId: input.bankId,
				digest,
				format: input.format,
				mapping,
				lines: parsed.lines,
				balance: parsed.balance,
				// The same rows by every column with dates, to see which one fits.
				dates: mapping
					? readColumns(bytes).dates.flatMap((column) => {
							try {
								const { lines } = parseStatement(bytes, bank.kind, {
									...mapping,
									date: column,
								});
								return [{ column, lines }];
							} catch {
								return [];
							}
						})
					: [],
			});
			return Response.json({ ...parsed, check, confirmation }, { headers });
		}
		if (input.confirmation !== confirmation)
			throw new AccountingError("The file or mapping changed. Preview again.");
		const storageKey = files.createKey("statements");
		await files.putObject(storageKey, bytes, { signal });
		if (
			(await files.headObject(storageKey, { signal })).contentLength !==
			bytes.length
		)
			throw new Error();
		const result = await db.transaction(async (tx) => {
			const receipt = await importStatement(tx, actor, allowed, {
				bankId: input.bankId,
				format: input.format,
				mapping: input.mapping,
				storageKey,
				byteCount: bytes.length,
				lines: parsed.lines,
				balance: parsed.balance,
				fill: input.fill,
				digest,
			});
			await saveExceptions(tx, allowed, input.bankId, [], parsed.aside);
			return receipt;
		});
		// Only a confirmed replay proves this new key has no committed reference.
		if (result.replayed) await files.deleteObject(storageKey);
		return Response.json(result, { headers });
	} catch (error) {
		return Response.json(
			{
				error: refusalText(
					error,
					"Statement unavailable. Check your access, file and mapping.",
				),
			},
			{ status: 400, headers },
		);
	}
}
