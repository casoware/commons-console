import { TanStackDevtools } from "@tanstack/react-devtools";
import type { QueryClient } from "@tanstack/react-query";
import {
	createRootRouteWithContext,
	HeadContent,
	ScriptOnce,
	Scripts,
} from "@tanstack/react-router";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import { Toaster } from "sonner";
import { activeTheme } from "../appearance-policy";
import { ColorModeSync } from "../components/theme-selector";
import { siteName } from "../features/site/site.functions";
import TanStackQueryDevtools from "../integrations/tanstack-query/devtools";
import { initialColorModeScript } from "../lib/color-mode";
import appCss from "../styles.css?url";

interface MyRouterContext {
	queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<MyRouterContext>()({
	loader: async () => ({ name: await siteName() }),
	head: ({ loaderData }) => ({
		meta: [
			{
				charSet: "utf-8",
			},
			{
				name: "viewport",
				content: "width=device-width, initial-scale=1",
			},
			{
				title: loaderData?.name || "Commons Console",
			},
		],
		links: [
			{
				rel: "stylesheet",
				href: appCss,
			},
		],
	}),
	shellComponent: RootDocument,
	notFoundComponent: () => (
		<main className="grid min-h-screen place-items-center p-6 text-center">
			<div>
				<p className="text-sm text-muted-foreground">404</p>
				<h1 className="mt-2 text-3xl font-semibold">Page not found</h1>
				<a className="mt-5 inline-block underline" href="/">
					Return home
				</a>
			</div>
		</main>
	),
});

// The page's policy forbids code made from text. Zod tries it once, for speed,
// unless this says not to before its first schema.
const withoutEval = "globalThis.__zod_globalConfig={jitless:true}";

function RootDocument({ children }: { children: React.ReactNode }) {
	return (
		<html lang="en" data-theme={activeTheme} suppressHydrationWarning>
			<head>
				<ScriptOnce>{initialColorModeScript()}</ScriptOnce>
				<ScriptOnce>{withoutEval}</ScriptOnce>
				<HeadContent />
			</head>
			<body>
				<ColorModeSync />
				{children}
				<Toaster richColors />
				<TanStackDevtools
					config={{
						position: "bottom-right",
					}}
					plugins={[
						{
							name: "Tanstack Router",
							render: <TanStackRouterDevtoolsPanel />,
						},
						TanStackQueryDevtools,
					]}
				/>
				<Scripts />
			</body>
		</html>
	);
}
