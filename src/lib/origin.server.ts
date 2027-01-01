import { env, originList } from "#/env";

/** The other addresses of this installation. `env` refused a wrong one at start. */
export const additionalOrigins = () =>
	originList(process.env.APP_ADDITIONAL_ORIGINS);
/** Every address this installation is used at. Links in email use the first. */
export const origins = () => [
	new URL(env.APP_BASE_URL).origin,
	...additionalOrigins(),
];
/** A change has to come from a page of this installation, at one of them. */
export const fromOwnPage = (request: Request) =>
	origins().includes(request.headers.get("origin") ?? "");
/** Google and Facebook return to the primary address, and only there. */
export const atAdditionalOrigin = (headers: Headers) => {
	const host = headers.get("x-forwarded-host") ?? headers.get("host");
	return additionalOrigins().some((origin) => new URL(origin).host === host);
};
