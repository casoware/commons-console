import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const path of ["compose.yaml", "compose.preview.yaml"]) {
	const { services } = Bun.YAML.parse(readFileSync(path, "utf8"));
	assert.deepEqual(Object.keys(services).sort(), ["app", "postgres"]);
	assert.equal(services.app.depends_on.postgres.condition, "service_healthy");
	assert.deepEqual(services.postgres.volumes, [
		"postgres-data:/var/lib/postgresql",
	]);
	assert.deepEqual(services.app.volumes, ["private-files:/app/private"]);
	for (const service of Object.values(services)) {
		assert.equal(service.restart, "unless-stopped");
		for (const port of service.ports ?? [])
			assert.match(port, /^127\.0\.0\.1:/);
	}
	if (path === "compose.yaml") {
		const password = services.postgres.environment.POSTGRES_PASSWORD;
		assert.match(password, /^\$\{POSTGRES_PASSWORD:\?/);
		assert.ok(services.app.environment.DATABASE_URL.includes(password));
		const expected = {
			STRIPE_SECRET_KEY: "",
			STRIPE_ACCOUNT_ID: "",
			STRIPE_MODE: "test",
			STRIPE_WEBHOOK_SECRET: "",
			STRIPE_WEBHOOK_SECRET_PREVIOUS: "",
			JOBS_CONCURRENCY: "4",
		};
		for (const [key, fallback] of Object.entries(expected)) {
			assert.equal(
				services.app.environment[key],
				`\${${key}:-${fallback}}`,
				key,
			);
		}
	}
}
console.info(
	"Compose services, persistence, ports and provider settings verified.",
);
