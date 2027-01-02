import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import {
	createIsomorphicFn,
	getGlobalStartContext,
} from "@tanstack/react-start";
import { PageError } from "./components/page-error";
import { names, remember } from "./features/references/names";
import { getContext } from "./integrations/tanstack-query/root-provider";
import { routeTree } from "./routeTree.gen";

// The browser hides the nonce of a page from its scripts, and needs none.
const pageNonce = createIsomorphicFn()
	.client((): string | undefined => undefined)
	.server(() => {
		const context: { nonce?: string } | undefined = getGlobalStartContext();
		return context?.nonce;
	});

export function getRouter() {
	const context = getContext();

	const router = createTanStackRouter({
		routeTree,
		context,
		scrollRestoration: true,
		defaultPreload: "intent",
		defaultPreloadStaleTime: 0,
		defaultErrorComponent: PageError,
		ssr: { nonce: pageNonce() },
		// The browser draws the page again with the names that the server had.
		dehydrate: () => ({ names: names() }),
		hydrate: (page) => remember(page.names),
	});

	setupRouterSsrQueryIntegration({ router, queryClient: context.queryClient });

	return router;
}

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof getRouter>;
	}
}
