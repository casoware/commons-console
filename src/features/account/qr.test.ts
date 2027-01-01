import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { qrModules } from "./qr";

// Digests of symbols that an independent encoder draws identically and an
// independent reader decodes. They cover small, split and multi-block versions.
it("draws known symbols", () => {
	const text = `otpauth://totp/Commons%20Console:a%40example.test?secret=ABCDEFGHIJKLMNOPQRSTUVWXYZ234567&issuer=Commons+Console&x=${"k9Z_".repeat(100)}`;
	const digest = (length: number) =>
		createHash("sha256")
			.update(
				qrModules(text.slice(0, length))
					.map((row) => row.map(Number).join(""))
					.join("\n"),
			)
			.digest("hex")
			.slice(0, 16);
	expect([1, 84, 140, 230, 412].map(digest)).toEqual([
		"fd01cf331dafb356",
		"1db675b00cf27e97",
		"67b717ed4ecd9c7d",
		"dd1b17b406b6a710",
		"25b9d910d40a4093",
	]);
	expect(qrModules(text.slice(0, 140))).toHaveLength(49);
	expect(() => qrModules("x".repeat(413))).toThrow();
});
