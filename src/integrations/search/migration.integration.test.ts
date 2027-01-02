import { expect, it } from "vitest";
import { schemaTemplate, scratchDatabase } from "#/db/testing";

const template = schemaTemplate();

it("gives a clean database the generated column and its index", async () => {
	const scratch = scratchDatabase("search_clean");
	const client = scratch.pool;
	try {
		await scratch.create(template);
		expect(
			(
				await client.query(
					"SELECT attgenerated FROM pg_attribute WHERE attrelid = 'project'::regclass AND attname = 'search_vector'",
				)
			).rows[0].attgenerated,
		).toBe("s");
		expect(
			(
				await client.query(
					"SELECT indexdef FROM pg_indexes WHERE indexname = 'project_search_vector_idx'",
				)
			).rows[0].indexdef,
		).toContain("USING gin (search_vector)");
	} finally {
		await scratch.drop();
	}
});
