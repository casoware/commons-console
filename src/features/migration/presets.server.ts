import { and, asc, eq, sql } from "drizzle-orm";
import { importPresets as presets } from "#/db/schema";
import type { Actor } from "../access/access-sql.server";
import { access, audit, author, check, type Database } from "./files.server";
import type { PresetEdit, PublicUse } from "./public-model";

export const listPresets = (db: Pick<Database, "select">, a: Actor) =>
	db
		.select({
			id: presets.id,
			name: presets.name,
			use: sql<PublicUse>`${presets.use}`,
			preset: presets.preset,
		})
		.from(presets)
		.where(access(a))
		.orderBy(asc(presets.name));
// Saving under a known name replaces that mapping.
export function editPreset(db: Database, a: Actor, input: PresetEdit) {
	return db.transaction(async (tx) => {
		const [may] = await tx
			.select({ ok: access(a) })
			.from(sql`(values(1)) as rights`);
		check(may.ok);
		if (input.action === "remove") {
			const [gone] = await tx
				.delete(presets)
				.where(and(access(a), eq(presets.id, input.id)))
				.returning({ id: presets.id });
			check(gone);
			return audit(tx, a, "import_preset", gone.id, "forget_mapping");
		}
		const values = {
			...author(a),
			name: input.name,
			preset: input.preset,
			updatedAt: new Date(),
		};
		const [same] = await tx
			.select({ id: presets.id })
			.from(presets)
			.where(
				and(
					access(a),
					eq(presets.use, input.use),
					sql`lower(${presets.name})=lower(${input.name})`,
				),
			)
			.for("update");
		const [saved] = same
			? await tx
					.update(presets)
					.set(values)
					.where(eq(presets.id, same.id))
					.returning({ id: presets.id })
			: await tx
					.insert(presets)
					.values({ ...values, use: input.use })
					.returning({ id: presets.id });
		await audit(tx, a, "import_preset", saved.id, "save_mapping");
	});
}
