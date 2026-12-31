import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, unlink } from "node:fs/promises";
import { resolve } from "node:path";

// The service account exclusively owns this directory. The caller authorizes
// each read and publishes a new key only after a complete, durable write.
export class PrivateFileError extends Error {
	constructor() {
		super("Private file unavailable");
	}
}

export function createPrivateFiles<T extends string>(
	namespaces: readonly T[],
	root = resolve("private"),
) {
	const safe = async <R>(operation: () => Promise<R>) => {
		try {
			return await operation();
		} catch {
			throw new PrivateFileError();
		}
	};
	async function path(key: string, write = false) {
		const match =
			/^([a-z-]+)-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.exec(
				key,
			);
		if (!match || !namespaces.includes(match[1] as T))
			throw new PrivateFileError();
		if (write) await mkdir(root, { recursive: true, mode: 0o700 });
		if (!(await lstat(root)).isDirectory()) throw new PrivateFileError();
		return resolve(root, key);
	}
	return {
		createKey(namespace: T) {
			return `${namespace}-${randomUUID()}`;
		},
		putObject(
			key: string,
			bytes: Uint8Array,
			options: { signal?: AbortSignal } = {},
		) {
			return safe(async () => {
				options.signal?.throwIfAborted();
				const filename = await path(key, true);
				const file = await open(filename, "wx", 0o600);
				try {
					await file.writeFile(bytes, { signal: options.signal });
					await file.sync();
					options.signal?.throwIfAborted();
				} catch (error) {
					await unlink(filename);
					throw error;
				} finally {
					await file.close();
				}
			});
		},
		headObject(key: string, options: { signal?: AbortSignal } = {}) {
			return safe(async () => {
				options.signal?.throwIfAborted();
				const stat = await lstat(await path(key));
				if (!stat.isFile()) throw new PrivateFileError();
				options.signal?.throwIfAborted();
				return { contentLength: stat.size };
			});
		},
		getObject(key: string, options: { signal?: AbortSignal } = {}) {
			return safe(async () => {
				const { signal } = options;
				signal?.throwIfAborted();
				const file = await open(
					await path(key),
					constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
				);
				try {
					const stat = await file.stat();
					if (!stat.isFile()) throw new PrivateFileError();
					signal?.throwIfAborted();
					const body = file.createReadStream();
					// Also close an acquired stream if cancelled before consumption.
					const abort = () => body.destroy();
					signal?.addEventListener("abort", abort, { once: true });
					body.once("close", () => signal?.removeEventListener("abort", abort));
					return { body, contentLength: stat.size };
				} catch (error) {
					await file.close();
					throw error;
				}
			});
		},
		deleteObject(key: string) {
			return safe(async () => {
				try {
					await unlink(await path(key));
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
				}
			});
		},
	};
}
