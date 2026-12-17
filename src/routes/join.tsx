import { createFileRoute } from "@tanstack/react-router";
import { JoinPage, JOIN_DESCRIPTION, JOIN_TITLE } from "@/components/auth/JoinPage";
import { safeRedirect } from "@/lib/auth-redirect";
import { DEFAULT_PREVIEW_ALT, defaultPreview, pageMeta, siteOrigin } from "@/lib/public-meta";

/**
 * Server-rendered sign-up page: the same page as the home page (/), kept for links with ?redirect= (back to a public
 * event after joining) and older links. Its canonical address is the home page.
 */
export const Route = createFileRoute("/join")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string } =>
    typeof search["redirect"] === "string" && safeRedirect(search["redirect"])
      ? { redirect: search["redirect"] }
      : {},
  loader: async () => ({ origin: await siteOrigin() }),
  headers: () => ({ "Cache-Control": "private, no-cache" }),
  head: ({ loaderData }) =>
    pageMeta({
      title: JOIN_TITLE,
      description: JOIN_DESCRIPTION,
      url: `${loaderData?.origin ?? ""}/`,
      image: defaultPreview(loaderData?.origin ?? "", "join"),
      imageAlt: DEFAULT_PREVIEW_ALT.join,
    }),
  component: JoinRoute,
});

function JoinRoute() {
  const { redirect } = Route.useSearch();
  return <JoinPage redirect={redirect} />;
}
