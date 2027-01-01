import { createFileRoute, redirect } from "@tanstack/react-router";
import { useEffect } from "react";
import { z } from "zod";
import { loadPage, PublicPage, pageHead } from "#/features/site/public-page";

export const Route = createFileRoute("/")({
	validateSearch: z.object({
		redirect: z.string().optional(),
		error: z.string().optional(),
	}),
	// Sign-in lived here. Links and bookmarks from that time still work.
	beforeLoad: ({ search }) => {
		if (search.redirect || search.error)
			throw redirect({ to: "/sign-in", search });
	},
	loader: () => loadPage("home"),
	head: pageHead,
	component: Home,
});
function Home() {
	useEffect(() => {
		if (/^#(link|reset|recover|email)=/.test(location.hash))
			location.replace(`/sign-in${location.hash}`);
	}, []);
	return <PublicPage site={Route.useLoaderData()} name="home" />;
}
