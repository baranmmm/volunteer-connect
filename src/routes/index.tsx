import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { useRedirect } from "@/lib/use-redirect";
import { useAuth } from "@/lib/auth";
import { Splash } from "@/components/landing/Splash";
import { HomePage } from "@/components/home/HomePage";
import { HOME } from "@/content/home";
import { homeBranchQuery } from "@/lib/home.functions";
import type { HomeBranch } from "@/lib/home";
import { LANDING_STALE_MS, landingQuery } from "@/lib/landing.functions";
import type { LandingData } from "@/lib/landing.server";
import { DEFAULT_PREVIEW_ALT, defaultPreview, pageMeta, siteOrigin } from "@/lib/public-meta";

const SUPABASE_ORIGIN = (() => {
  try {
    return new URL(String(import.meta.env["VITE_SUPABASE_URL"] ?? "")).origin;
  } catch {
    return null;
  }
})();
const TITLE = `Dialogue Society ${HOME.homeBranch}`;
const DESCRIPTION = `Bringing ${HOME.homeBranch}'s communities together through dialogue, shared dinners and friendship. Join us: follow for invitations or volunteer with us.`;

// The home page (src/content/home.ts), server-rendered for signed-out visitors and link previews: the home branch's
// public events and gallery photos (the landing data) and its public details (Branch settings). The server never
// knows the session (it lives in localStorage): members get the same HTML, hidden until they are sent to /dashboard.
export const Route = createFileRoute("/")({
  loader: async ({ context }) => {
    const origin = await siteOrigin();
    if (typeof window !== "undefined") return { origin, landing: null, branch: undefined };
    const [landing, branch] = await Promise.all([
      context.queryClient.ensureQueryData(landingQuery).catch(() => null),
      context.queryClient.ensureQueryData(homeBranchQuery).catch(() => undefined),
    ]);
    return { origin, landing, branch };
  },
  // The image links in the HTML (hero, gallery) are signed for 5 minutes: never store the page in a cache.
  headers: () => ({ "Cache-Control": "private, no-store" }),
  head: ({ loaderData }) => {
    const origin = loaderData?.origin ?? "";
    // A fixed preview image (link previews are cached by WhatsApp, LinkedIn and others): the configured one, else the
    // default photo.
    const image = HOME.ogImage
      ? { url: `${origin}${HOME.ogImage}`, width: 1200, height: 630, type: "image/jpeg" }
      : defaultPreview(origin, "join");
    const head = pageMeta({
      title: TITLE,
      description: DESCRIPTION,
      url: `${origin}/`,
      image,
      imageAlt: DEFAULT_PREVIEW_ALT.join,
    });
    return {
      ...head,
      links: [
        ...head.links,
        ...(SUPABASE_ORIGIN ? [{ rel: "preconnect", href: SUPABASE_ORIGIN }] : []),
      ],
    };
  },
  component: Index,
});

/** Signed-in members go straight to their dashboard (nothing of the home page flashes); visitors see the home page. */
function Index() {
  const { loading, session } = useAuth();
  useRedirect(!loading && !!session, "/dashboard");
  if (session) return <Splash />;
  // Until the session is known (server, hydration): the home page, hidden for a stored session, which sees the splash.
  return (
    <>
      {loading ? (
        <div data-session-only="">
          <Splash />
        </div>
      ) : null}
      <div data-signed-out-only="">
        <Home />
      </div>
    </>
  );
}

function Home() {
  const loaded = Route.useLoaderData();
  const landing = useQuery({
    ...landingQuery,
    ...(loaded.landing
      ? {
          initialData: loaded.landing as LandingData,
          initialDataUpdatedAt: loaded.landing.signedAt,
        }
      : {}),
  });
  const branch = useQuery({
    ...homeBranchQuery,
    ...(loaded.branch !== undefined ? { initialData: loaded.branch as HomeBranch | null } : {}),
  });
  const { dataUpdatedAt, refetch } = landing;
  // Re-sign the image links when they are older than 4 minutes (the lightbox opens, or an image failed to load).
  const onStale = useCallback(() => {
    if (Date.now() - dataUpdatedAt > LANDING_STALE_MS) void refetch();
  }, [dataUpdatedAt, refetch]);
  return <HomePage data={landing.data ?? null} branch={branch.data ?? null} onStale={onStale} />;
}
