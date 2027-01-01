process.env.NODE_ENV = "production";
process.env.SERVER_SHUTDOWN_TIMEOUT = "45";

const developmentSecret = "development-only-secret-change-me-now";
const errors = [];

if (!process.env.DATABASE_URL) {
	errors.push("DATABASE_URL is required");
} else {
	try {
		const database = new URL(process.env.DATABASE_URL);
		if (!["postgres:", "postgresql:"].includes(database.protocol)) {
			errors.push("DATABASE_URL must use PostgreSQL");
		}
		if (
			!database.password ||
			decodeURIComponent(database.password) === "starter"
		) {
			errors.push("DATABASE_URL must include a non-default password");
		}
	} catch {
		errors.push("DATABASE_URL must be a valid URL");
	}
}
if (!process.env.BETTER_AUTH_SECRET) {
	errors.push("BETTER_AUTH_SECRET is required");
} else if (
	process.env.BETTER_AUTH_SECRET.length < 32 ||
	process.env.BETTER_AUTH_SECRET === developmentSecret ||
	process.env.BETTER_AUTH_SECRET ===
		"replace-with-at-least-32-random-characters"
) {
	errors.push("BETTER_AUTH_SECRET must be 32+ characters and non-default");
}
if (!process.env.APP_BASE_URL) {
	errors.push("APP_BASE_URL is required");
} else {
	try {
		if (new URL(process.env.APP_BASE_URL).hostname === "localhost") {
			errors.push("APP_BASE_URL must not use localhost");
		}
	} catch {
		errors.push("APP_BASE_URL must be a valid URL");
	}
}
for (const value of (process.env.APP_ADDITIONAL_ORIGINS ?? "")
	.split(/[\s,]+/)
	.filter(Boolean)) {
	if (
		!value.startsWith("https://") ||
		value.includes("*") ||
		!URL.canParse(value) ||
		new URL(value).origin !== value
	)
		errors.push(
			"APP_ADDITIONAL_ORIGINS must list complete https origins, without a path or a wildcard",
		);
}

if (errors.length > 0) {
	console.error(`Invalid production environment:\n- ${errors.join("\n- ")}`);
	process.exit(1);
}

await import("../.output/server/index.mjs");
