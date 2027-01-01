import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

const DEVELOPMENT_DATABASE_URL =
	"postgresql://starter:starter@localhost:5432/starter";
const DEVELOPMENT_AUTH_SECRET = "development-only-secret-change-me-now";
const DEVELOPMENT_APP_URL = "http://localhost:3000";

const optionalString = z.preprocess(
	(value) => (value === "" ? undefined : value),
	z.string().min(1).optional(),
);

export const originList = (text = "") => text.split(/[\s,]+/).filter(Boolean);
// Exact origins only. A path or a wildcard would widen what is trusted, and the
// sign-in cookie needs HTTPS in production.
const origins = (production: boolean) =>
	z
		.string()
		.default("")
		.transform(originList)
		.pipe(
			z.array(
				z.string().refine(
					(value) => {
						if (!URL.canParse(value) || value.includes("*")) return false;
						const { origin, protocol } = new URL(value);
						return (
							origin === value &&
							(protocol === "https:" || (!production && protocol === "http:"))
						);
					},
					{
						message: `APP_ADDITIONAL_ORIGINS must list complete ${production ? "https " : ""}origins such as https://console.example.test, without a path or a wildcard`,
					},
				),
			),
		);

export function serverSchemaFor(nodeEnv: string | undefined) {
	const production = nodeEnv === "production";
	return {
		DATABASE_URL: production
			? z
					.string()
					.url("DATABASE_URL must be an explicit PostgreSQL URL in production")
					.refine((value) => value !== DEVELOPMENT_DATABASE_URL, {
						message: "DATABASE_URL must not use the development default",
					})
			: z.string().url().default(DEVELOPMENT_DATABASE_URL),
		BETTER_AUTH_SECRET: production
			? z
					.string()
					.min(32, "BETTER_AUTH_SECRET must contain at least 32 characters")
					.refine((value) => value !== DEVELOPMENT_AUTH_SECRET, {
						message: "BETTER_AUTH_SECRET must not use the development default",
					})
			: z.string().min(32).default(DEVELOPMENT_AUTH_SECRET),
		APP_BASE_URL: production
			? z
					.url("APP_BASE_URL must be an explicit URL in production")
					.refine((value) => !value.includes("localhost"), {
						message: "APP_BASE_URL must not use localhost in production",
					})
			: z.url().default(DEVELOPMENT_APP_URL),
		APP_ADDITIONAL_ORIGINS: origins(production),
		// How many proxies under the operator's control each request passes. They
		// add what they saw to X-Forwarded-For. Without one, that header is only
		// what the visitor claims.
		TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
		GOOGLE_CLIENT_ID: optionalString,
		GOOGLE_CLIENT_SECRET: optionalString,
		FACEBOOK_CLIENT_ID: optionalString,
		FACEBOOK_CLIENT_SECRET: optionalString,
		NODE_ENV: z
			.enum(["development", "test", "production"])
			.default("development"),
	};
}

const runtimeEnv = { ...import.meta.env, ...process.env };

export const env = createEnv({
	server: serverSchemaFor(runtimeEnv.NODE_ENV),
	clientPrefix: "VITE_",
	client: { VITE_APP_NAME: z.string().min(1).default("Commons Console") },
	runtimeEnv,
	emptyStringAsUndefined: true,
});
