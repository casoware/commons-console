import { env } from "#/env";

const primary = new URL(env.APP_BASE_URL).origin;
/** Every address this installation is used at. Links in email use the first. */
export const origins: readonly string[] = [
	...new Set([primary, ...env.APP_ADDITIONAL_ORIGINS]),
];
/** A change has to come from a page of this installation, at one of them. */
export const fromOwnPage = (request: Request) =>
	origins.includes(request.headers.get("origin") ?? "");
/** Google and Facebook return to the primary address, and only there. */
export const atAdditionalOrigin = (headers: Headers) => {
	const host = headers.get("x-forwarded-host") ?? headers.get("host");
	return origins.slice(1).some((origin) => new URL(origin).host === host);
};
