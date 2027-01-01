import { isSensitiveKey, normalizeKey } from "@formless63/json-redact";

// Names beyond those the redaction package already knows.
const sensitiveNames = [
	"setCookie",
	"key",
	"connectionString",
	"storageSecretAccessKey",
	"storageAccessKeyId",
	"awsSecretAccessKey",
	"awsAccessKeyId",
	"otelExporterOtlpHeaders",
];
const omittedNames = new Set([
	"body",
	"requestbody",
	"payload",
	"headers",
	"user",
	"session",
	"auth",
	"request",
	"response",
	"query",
	"querystring",
	"url",
]);

// Defense in depth for recognizable credentials. Static messages are still the rule:
// arbitrary secrets embedded in free text cannot be reliably detected.
export function safeText(value: string) {
	return value
		.replace(/\b(?:postgres(?:ql)?|https?):\/\/[^\s"<>]+/gi, "[URL omitted]")
		.replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [Redacted]")
		.replace(/\bapp_[A-Za-z0-9_-]+/g, "[Redacted]")
		.slice(0, 1_000);
}

export function safeError(error: unknown) {
	// Driver, auth and validation messages/causes may contain credentials or input.
	return {
		type:
			error instanceof Error && /^[A-Za-z]{1,40}$/.test(error.name)
				? error.name
				: "Error",
		message: "Operation failed",
	};
}

export function sanitize(
	value: unknown,
	additionalSecrets: string[] = [],
	depth = 0,
): unknown {
	if (depth > 8) return "[Omitted]";
	if (value instanceof Error) return safeError(value);
	if (typeof value === "string") return safeText(value);
	if (value === null || typeof value === "boolean" || typeof value === "number")
		return value;
	if (Array.isArray(value))
		return value
			.slice(0, 30)
			.map((item) => sanitize(item, additionalSecrets, depth + 1));
	if (typeof value !== "object" || !value) return undefined;
	const secrets = {
		extraKeys: [...sensitiveNames, ...additionalSecrets],
		isSensitive: (key: string) => normalizeKey(key).endsWith("databaseurl"),
	};
	const result: Record<string, unknown> = {};
	for (const [key, entry] of Object.entries(value).slice(0, 40)) {
		if (
			["__proto__", "constructor", "prototype", "hasOwnProperty"].includes(key)
		)
			continue;
		if (omittedNames.has(normalizeKey(key))) continue;
		result[key] = isSensitiveKey(key, secrets)
			? "[Redacted]"
			: sanitize(entry, additionalSecrets, depth + 1);
	}
	return result;
}
