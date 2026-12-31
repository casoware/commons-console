import { crc32, inflateSync } from "node:zlib";
import { and, eq, type SQL } from "drizzle-orm";
import { association } from "#/db/schema";
import { boundedBody } from "#/integrations/import-export/csv.server";
import { createPrivateFiles } from "#/lib/private-files.server";
import { logoLimit } from "../association/settings";
import type { Tx } from "./context.server";
import { requireBilling } from "./model";
import { billingLogos } from "./schema";

const logos = createPrivateFiles(["logo"]);
const invalid =
	"Use a non-interlaced PNG logo with supported dimensions and color depth.";
// Pass only image chunks to the PDF renderer. Bound decompression to the
// declared raster and discard text, profiles and other ancillary metadata.
export function printableLogo(data: Buffer) {
	requireBilling(
		data.length >= 45 &&
			data.length <= logoLimit &&
			data.toString("hex", 0, 16) === "89504e470d0a1a0a0000000d49484452",
		invalid,
	);
	const width = data.readUInt32BE(16),
		height = data.readUInt32BE(20),
		depth = data[24],
		type = data[25];
	const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[
		type
	];
	requireBilling(
		width > 0 &&
			height > 0 &&
			width <= 2048 &&
			height <= 2048 &&
			channels &&
			(depth === 8 || (type === 3 && [1, 2, 4].includes(depth))) &&
			!data[26] &&
			!data[27] &&
			!data[28],
		invalid,
	);
	const output = [data.subarray(0, 8)],
		compressed: Buffer[] = [];
	let palette = 0;
	for (let i = 8; i + 12 <= data.length; ) {
		const length = data.readUInt32BE(i),
			end = i + 8 + length;
		requireBilling(
			end + 4 <= data.length &&
				crc32(data.subarray(i + 4, end)) === data.readUInt32BE(end),
			invalid,
		);
		const key = data.toString("latin1", i + 4, i + 8);
		if (key === "IHDR") requireBilling(i === 8, invalid);
		else if (key === "PLTE") {
			requireBilling(
				!palette && length > 0 && length % 3 === 0 && length <= 768,
				invalid,
			);
			palette = length / 3;
		} else if (key === "IDAT") compressed.push(data.subarray(i + 8, end));
		else if (key === "tRNS")
			requireBilling(
				(type === 3 && length <= palette) ||
					(type === 0 && length === 2) ||
					(type === 2 && length === 6),
				invalid,
			);
		else if (key === "IEND") {
			requireBilling(
				length === 0 && end + 4 === data.length && (type !== 3 || palette > 0),
				invalid,
			);
			const stride = Math.ceil((width * channels * depth) / 8) + 1;
			const pixels = inflateSync(Buffer.concat(compressed), {
				maxOutputLength: stride * height,
			});
			requireBilling(pixels.length === stride * height, invalid);
			for (let n = 0; n < pixels.length; n += stride)
				requireBilling(pixels[n] <= 4, invalid);
			output.push(data.subarray(i, end + 4));
			return Buffer.concat(output);
		} else {
			requireBilling(/^[a-z]/.test(key), invalid);
			i = end + 4;
			continue;
		}
		output.push(data.subarray(i, end + 4));
		i = end + 4;
	}
	throw new Error(invalid);
}
async function read(key: string, files: typeof logos) {
	const { body } = await files.getObject(key);
	return boundedBody(body, logoLimit, AbortSignal.timeout(10000));
}
// The caller holds the association settings lock. Keep the immutable local
// original while a billing snapshot references its digest.
export async function captureLogo(
	tx: Tx,
	allowed: SQL<boolean>,
	key: string | null,
	files = logos,
) {
	if (!key) return;
	const [existing] = await tx
		.select({ digest: billingLogos.digest })
		.from(billingLogos)
		.where(and(allowed, eq(billingLogos.storageKey, key)));
	if (existing) return existing.digest;
	const logo = await read(key, files);
	printableLogo(logo.bytes);
	const [current] = await tx
		.select({ id: association.singleton })
		.from(association)
		.where(and(allowed, eq(association.logoKey, key)));
	requireBilling(current);
	await tx
		.insert(billingLogos)
		.values({ digest: logo.hash, storageKey: key })
		.onConflictDoNothing();
	return logo.hash;
}
export async function savedLogo(
	tx: Pick<Tx, "select">,
	allowed: SQL<boolean>,
	digest?: string,
	files = logos,
) {
	if (!digest) return;
	const [saved] = await tx
		.select()
		.from(billingLogos)
		.where(and(allowed, eq(billingLogos.digest, digest)));
	requireBilling(saved);
	const logo = await read(saved.storageKey, files);
	requireBilling(logo.hash === digest);
	return printableLogo(logo.bytes);
}
