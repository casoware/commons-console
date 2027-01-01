import { notFound, redirect } from "@tanstack/react-router";
import { PageView } from "./page-view";
import { type Page, pagePaths } from "./pages";
import { SiteShell } from "./shell";
import { sitePage } from "./site.functions";

// Everything a public page route needs.
export async function loadPage(page: Page) {
	const site = await sitePage({ data: page });
	// Without a public site the association still signs people in.
	if (!site) throw redirect({ to: "/sign-in" });
	if (!site.page) throw notFound();
	return { ...site, page: site.page };
}
type Site = Awaited<ReturnType<typeof loadPage>>;
export const pageHead = ({ loaderData }: { loaderData?: Site }) => ({
	meta: loaderData
		? [
				{
					title: loaderData.shell.name
						? `${loaderData.page.title} · ${loaderData.shell.name}`
						: loaderData.page.title,
				},
			]
		: [],
});
export function PublicPage({ site, name }: { site: Site; name: Page }) {
	return (
		<SiteShell {...site} current={pagePaths[name]}>
			<PageView page={site.page} home={name === "home"} />
		</SiteShell>
	);
}
