import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import {
  DEFAULT_PREVIEW_ALT,
  defaultPreview,
  eventImageUrl,
  pageMeta,
  siteOrigin,
} from "@/lib/public-meta";
import { landingHero, landingQuery } from "@/lib/landing.functions";
import {
  LandingFrame,
  LandingHero,
  LandingSections,
  useLanding,
} from "@/components/landing/Landing";
import { getPublicEvents, getPublicStructure } from "@/lib/public-events.functions";
import { getPastPublicEvents } from "@/lib/events-map.functions";
import { useAuth } from "@/lib/auth";
import { hasStoredSession } from "@/lib/supabase-lazy";
import { branchFilterParam, branchesStorageKey } from "@/lib/events-branch-filter";
import {
  EventsBrowser,
  type EventsSearch,
  type EventsSearchPatch,
} from "@/components/public/EventsBrowser";

// Signed in, /events is the same page inside the app shell (every event the member can see). The shell and the
// member data are their own chunks: the public page never downloads them.
const loadMemberShell = () => import("@/components/app/MemberShell");
const MemberShell = lazy(() => loadMemberShell().then((m) => ({ default: m.MemberShell })));
const loadMemberBrowse = () => import("@/components/events/MemberEventsBrowse");
const MemberEventsBrowse = lazy(() =>
  loadMemberBrowse().then((m) => ({ default: m.MemberEventsBrowse })),
);
// A member opening the page: start the downloads at once instead of after the session check.
if (typeof window !== "undefined" && hasStoredSession()) {
  void loadMemberShell();
  void loadMemberBrowse();
}

type Search = EventsSearch;

/** Public, signed-out list of upcoming public events of every branch (/events?branches=medway,brighton). */
const structureQuery = queryOptions({
  queryKey: ["public-structure"],
  queryFn: () => getPublicStructure(),
  staleTime: 600_000,
});
const eventsQuery = (branch: string | undefined) =>
  queryOptions({
    queryKey: ["public-events", branch ?? ""],
    queryFn: () => getPublicEvents({ data: branch ? { branch } : {} }),
    staleTime: 300_000,
  });

// Past public events for the map story (the last 12 months, imported records included).
const pastQuery = (branch: string | undefined) =>
  queryOptions({
    queryKey: ["public-past-events", branch ?? ""],
    queryFn: () => getPastPublicEvents({ data: branch ? { branch } : {} }),
    staleTime: 600_000,
  });

const SUPABASE_ORIGIN = (() => {
  try {
    return new URL(String(import.meta.env["VITE_SUPABASE_URL"] ?? "")).origin;
  } catch {
    return null;
  }
})();
const TITLE = "Events · Dialogue Society";
const DESCRIPTION =
  "Upcoming public events of the Dialogue Society across the UK: talks, dinners and community gatherings. Register, see past events and get event updates.";

// Server-rendered for signed-out visitors (and link previews): the next event (hero), the list and filters, the map
// preview, counters, highlights and gallery. Signed in (client only): the same browsing page inside the app shell.
export const Route = createFileRoute("/events/")({
  validateSearch: (search: Record<string, unknown>): Search => ({
    // `branches` (older links: `branch`), at most 4000 characters.
    ...(typeof (search["branches"] ?? search["branch"]) === "string" &&
    String(search["branches"] ?? search["branch"]).length <= 4000
      ? { branches: String(search["branches"] ?? search["branch"]) }
      : {}),
    ...(typeof search["region"] === "string" && /^[0-9a-f-]{36}$/i.test(search["region"])
      ? { region: search["region"] }
      : {}),
    ...(search["view"] === "month" ? { view: "month" as const } : {}),
  }),
  loaderDeps: ({ search }) => ({ branch: branchFilterParam(search) }),
  // Server: everything goes into the HTML. Browser: the page shows at once and the queries load as before.
  loader: async ({ context, deps }) => {
    const origin = await siteOrigin();
    if (typeof window !== "undefined")
      return {
        origin,
        branch: deps.branch,
        events: null,
        past: null,
        structure: null,
        landing: null,
      };
    const [events, past, structure, landing] = await Promise.all([
      context.queryClient.ensureQueryData(eventsQuery(deps.branch)).catch(() => null),
      context.queryClient.ensureQueryData(pastQuery(deps.branch)).catch(() => null),
      context.queryClient.ensureQueryData(structureQuery).catch(() => null),
      context.queryClient.ensureQueryData(landingQuery).catch(() => null),
    ]);
    return { origin, branch: deps.branch, events, past, structure, landing };
  },
  // The image links in the HTML (hero, gallery) are signed for 5 minutes: never store the page in a cache.
  headers: () => ({ "Cache-Control": "private, no-store" }),
  head: ({ loaderData }) => {
    const origin = loaderData?.origin ?? "";
    const hero = loaderData?.landing ? landingHero(loaderData.landing).event : undefined;
    // The next event's cover through the stable preview route; else a Dialogue Society photo.
    const image = hero?.image && origin ? eventImageUrl(origin, hero.id) : defaultPreview(origin);
    const head = pageMeta({
      title: TITLE,
      description: DESCRIPTION,
      url: `${origin}/events`,
      image,
      imageAlt: hero?.image ? hero.title : DEFAULT_PREVIEW_ALT.join,
    });
    return {
      ...head,
      // Signed image links (hero, gallery) come from the Supabase origin: open that connection early.
      links: [
        ...head.links,
        ...(SUPABASE_ORIGIN ? [{ rel: "preconnect", href: SUPABASE_ORIGIN }] : []),
      ],
    };
  },
  component: EventsPage,
});

function Loading() {
  const { t } = useTranslation();
  return (
    <div
      data-testid="app-loading"
      className="flex min-h-screen items-center justify-center text-muted-foreground"
    >
      {t("common.loading")}
    </div>
  );
}

/** Signed out (and on the server): the public page. Signed in: the browsing page inside the app shell. */
function EventsPage() {
  const { t } = useTranslation();
  const { loading, session } = useAuth();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/events/" });
  const setSearch = (next: EventsSearchPatch) =>
    void navigate({
      search: (prev: Search) => {
        const merged: Record<string, unknown> = { ...prev, ...next };
        // Older links' `branch` is read as `branches` (validateSearch); drop it so it cannot come back.
        delete merged["branch"];
        for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key];
        return merged as Search;
      },
      replace: true,
    });
  if (session)
    return (
      <Suspense fallback={<Loading />}>
        <MemberShell>
          <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
            <MemberEventsBrowse search={search} setSearch={setSearch} />
          </Suspense>
        </MemberShell>
      </Suspense>
    );
  // With a stored session the public page stays hidden ([data-signed-out-only]) and the loading line shows
  // ([data-session-only]) until the member view takes over.
  return (
    <>
      {loading ? (
        <div data-session-only="">
          <Loading />
        </div>
      ) : null}
      <div data-signed-out-only="">
        <PublicEventsPage search={search} setSearch={setSearch} />
      </div>
    </>
  );
}

function PublicEventsPage({
  search,
  setSearch,
}: {
  search: Search;
  setSearch: (next: EventsSearchPatch) => void;
}) {
  const loaded = Route.useLoaderData();
  const branch = branchFilterParam(search);
  const structure = useQuery({
    ...structureQuery,
    ...(loaded.structure ? { initialData: loaded.structure } : {}),
  });
  const events = useQuery({
    ...eventsQuery(branch),
    ...(loaded.events && loaded.branch === branch ? { initialData: loaded.events } : {}),
  });
  const past = useQuery({
    ...pastQuery(branch),
    ...(loaded.past && loaded.branch === branch ? { initialData: loaded.past } : {}),
  });
  const landing = useLanding(loaded.landing);
  return (
    <LandingFrame landing={landing}>
      <LandingHero landing={landing} />
      {/* The list, filters and map keep the app's own colours (also when the page follows a dark OS theme). */}
      <section
        id="events-list"
        aria-labelledby="public-events-title"
        className="scroll-mt-16 bg-background text-foreground [color-scheme:light]"
      >
        <EventsBrowser
          search={search}
          setSearch={setSearch}
          structure={structure.data}
          upcoming={events.data}
          past={past.data?.events ?? []}
          loading={events.isLoading}
          error={events.isError}
          storageKey={branchesStorageKey(undefined)}
        />
      </section>
      <LandingSections landing={landing} />
    </LandingFrame>
  );
}
