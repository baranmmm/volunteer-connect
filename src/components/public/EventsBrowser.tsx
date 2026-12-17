import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  startOfWeek,
} from "date-fns";
import { CalendarPlus, ChevronLeft, ChevronRight, List, CalendarDays, Lock } from "lucide-react";
import { BranchName } from "@/components/app/BranchName";
import { ItemTypeChip } from "@/components/app/ItemType";
import { eventItemType } from "@/lib/item-types";
import { PublicRegistrationState, publicWhere } from "@/components/public/PublicEventBits";
import type { BranchPoint } from "@/lib/events-story";
import type { BrowseEvent, EventsStructure } from "@/lib/browse-events";

export type { BrowseEvent, EventsStructure };
import { eventOccursOn } from "@/lib/event-rules";
import { dateLocale } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { DateBadge, EventCardFacts } from "@/components/events/EventCardFacts";
import { EventHoverInfo } from "@/components/events/EventHoverInfo";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Badge } from "@/components/ui/badge";
import { EventsMapLayout } from "@/components/public/events-map/EventsMapLayout";
import { BranchPicker } from "@/components/public/BranchPicker";
import {
  ALL_BRANCHES,
  branchFilterParam,
  idsFromParam,
  paramFromIds,
  readStoredBranches,
  regionBranches,
  storeBranches,
} from "@/lib/events-branch-filter";

/**
 * The /events browsing page (branch filter, list or month, map story): the signed-out public page and, signed in, the
 * same page inside the app shell with every event the member can see (events.index.tsx, MemberEventsBrowse.tsx).
 * The list comes first (the first card fits a phone's first screen); the map follows it.
 */
export type EventsSearch = {
  /** Branch slugs (`medway,brighton`), or `all`; none = the page's default (events-branch-filter.ts). */
  branches?: string;
  /** Older links: a region id (becomes its branches). */
  region?: string;
  view?: "list" | "month";
};
export type EventsSearchPatch = { [K in keyof EventsSearch]?: EventsSearch[K] | undefined };

export function EventsBrowser({
  search,
  setSearch,
  structure,
  upcoming,
  past,
  loading,
  error,
  member = false,
  defaultSlugs = [],
  storageKey,
  actions,
  manage,
  cardActions,
}: {
  search: EventsSearch;
  setSearch: (next: EventsSearchPatch) => void;
  structure: EventsStructure | undefined;
  upcoming: BrowseEvent[] | undefined;
  past: BrowseEvent[];
  loading: boolean;
  error: boolean;
  /** Signed in, inside the app shell: an h1 "Upcoming events" (no hero above, no intro) and the shell's padding. */
  member?: boolean;
  /** The default choice (signed in: the user's own and followed branches); undefined while it is loading. */
  defaultSlugs?: string[] | undefined;
  /** Where the choice is remembered (per device signed out, per user signed in). */
  storageKey: string;
  /** Signed in: the Calendar's event actions, beside the heading. */
  actions?: ReactNode;
  /** Signed in, those who manage events: the events this list leaves out (ManageEvents), above the results. */
  manage?: ReactNode;
  /** Signed in: what goes under an event's card for its managers (the attendee list, Duplicate). */
  cardActions?: (eventId: string) => ReactNode;
}) {
  const { t } = useTranslation();
  const view = search.view ?? "list";
  const allBranches = useMemo(() => structure?.branches ?? [], [structure]);
  const selected = useMemo(
    () => idsFromParam(search.branches, allBranches) ?? [],
    [search.branches, allBranches],
  );
  const defaultIds = useMemo(
    () => idsFromParam(defaultSlugs?.join(","), allBranches) ?? [],
    [defaultSlugs, allBranches],
  );
  // No choice in the address: an older region link, else the remembered choice, else (signed in) the user's branches.
  useEffect(() => {
    if (!structure) return;
    if (search.region) {
      const ids = regionBranches(structure, search.region).map((b) => b.id);
      setSearch({
        region: undefined,
        branches: paramFromIds(ids, structure.branches) ?? (member ? ALL_BRANCHES : undefined),
      });
      return;
    }
    if (search.branches !== undefined) return;
    const stored = readStoredBranches(storageKey);
    if (stored && (member || stored !== ALL_BRANCHES)) {
      setSearch({ branches: stored });
      return;
    }
    if (member && defaultSlugs !== undefined)
      setSearch({ branches: defaultSlugs.length ? defaultSlugs.join(",") : ALL_BRANCHES });
    // setSearch is a new function each render; the inputs below decide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structure, search.region, search.branches, storageKey, defaultSlugs, member]);
  function apply(ids: string[]) {
    const param = paramFromIds(ids, allBranches) ?? (member ? ALL_BRANCHES : undefined);
    storeBranches(storageKey, param ?? null);
    setSearch({ branches: param });
  }
  // Signed in, the list waits for the user's default choice (no flash of every branch).
  const resolving = member && search.branches === undefined;
  // Every branch with a location is a dot on the map (the map is the same for every filter).
  const branchPoints = useMemo<BranchPoint[]>(
    () =>
      allBranches.flatMap((b) =>
        b.latitude !== null && b.longitude !== null
          ? [
              {
                id: b.id,
                name: b.name,
                region_id: b.region_id,
                latitude: b.latitude,
                longitude: b.longitude,
              },
            ]
          : [],
      ),
    [allBranches],
  );
  const Heading = member ? "h1" : "h2";
  return (
    <div
      data-testid="public-events-page"
      data-member={member}
      className={
        member ? "max-w-7xl space-y-4" : "mx-auto max-w-7xl space-y-4 px-4 py-8 sm:px-6 sm:py-12"
      }
    >
      <header className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Heading id="public-events-title" className="text-2xl font-bold sm:text-3xl">
            {t(member ? "publicEvents.upcomingTitle" : "publicEvents.title")}
          </Heading>
          {actions}
        </div>
        {!member && (
          <p data-testid="public-events-intro" className="text-sm text-muted-foreground">
            {t("publicEvents.introShort")}
          </p>
        )}
      </header>
      <div role="group" aria-label={t("publicEvents.filters")} className="flex min-w-0">
        <BranchPicker
          structure={structure}
          selected={selected}
          defaultIds={defaultIds}
          onApply={apply}
        />
      </div>
      <div
        data-testid="public-events-toolbar"
        className="flex flex-wrap items-center justify-between gap-2"
      >
        <div
          className="inline-flex rounded-xl border p-0.5"
          role="group"
          aria-label={t("publicEvents.view")}
        >
          <Button
            type="button"
            size="sm"
            variant={view === "list" ? "default" : "ghost"}
            aria-pressed={view === "list"}
            data-testid="public-events-view-list"
            className="h-11 sm:h-9"
            onClick={() => setSearch({ view: undefined })}
          >
            <List />
            {t("publicEvents.list")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={view === "month" ? "default" : "ghost"}
            aria-pressed={view === "month"}
            data-testid="public-events-view-month"
            className="h-11 sm:h-9"
            onClick={() => setSearch({ view: "month" })}
          >
            <CalendarDays />
            {t("publicEvents.month")}
          </Button>
        </div>
        <Subscribe branch={branchFilterParam(search)} />
      </div>
      {manage}
      {loading || resolving ? (
        <p className="text-muted-foreground">{t("common.loading")}</p>
      ) : error ? (
        <p role="alert" className="text-destructive">
          {t("publicEvents.loadError")}
        </p>
      ) : (
        <EventsMapLayout upcoming={upcoming ?? []} past={past} branches={branchPoints}>
          {(ctx) =>
            view === "list" ? (
              <PublicList events={ctx.shown} cardActions={cardActions} />
            ) : (
              <PublicMonth events={upcoming ?? []} month={ctx.month} onMonth={ctx.setMonthOffset} />
            )
          }
        </EventsMapLayout>
      )}
    </div>
  );
}

/**
 * The card's type chip. Members-only events: the "Members only" chip, kept under `public-event-members-only`; a
 * members-only event of another type (Training) adds the lock badge next to its own chip.
 */
function BrowseTypeChip({ event }: { event: BrowseEvent }) {
  const { t } = useTranslation();
  const type = eventItemType(event);
  if (type === "members-event")
    return (
      <span data-testid="public-event-members-only" className="inline-flex shrink-0">
        <ItemTypeChip type={type} />
      </span>
    );
  return (
    <>
      <ItemTypeChip type={type} />
      {event.members_only && (
        <Badge data-testid="public-event-members-only" variant="outline" className="gap-1">
          <Lock className="size-3.5" aria-hidden />
          {t("events.audience.members")}
        </Badge>
      )}
    </>
  );
}

function PublicList({
  events,
  cardActions,
}: {
  events: BrowseEvent[];
  cardActions?: ((eventId: string) => ReactNode) | undefined;
}) {
  const { t } = useTranslation();
  if (!events.length)
    return (
      <p data-testid="public-events-empty" className="text-muted-foreground">
        {t("publicEvents.empty")}
      </p>
    );
  return (
    <ul
      data-testid="public-events-list"
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3"
    >
      {events.map((e) => (
        <li
          key={e.id}
          data-testid="public-event-card"
          data-event-id={e.id}
          data-item-type={eventItemType(e)}
          className="item-accent scroll-mt-4 rounded-2xl border p-4"
        >
          <Link
            to="/events/$id"
            params={{ id: e.id }}
            className="block space-y-2 hover:text-primary"
          >
            <div className="flex flex-wrap items-center gap-2">
              <BrowseTypeChip event={e} />
              <Badge variant="secondary">{t(`events.categories.${e.category}`)}</Badge>
              {!e.registration_hidden && <PublicRegistrationState state={e.registration} />}
            </div>
            <div className="flex items-start gap-3">
              <DateBadge event={e} />
              <h3 className="min-w-0 flex-1 break-words text-lg font-semibold">{e.title}</h3>
            </div>
            <EventCardFacts
              event={e}
              location={e.location}
              locationTba={!!e.location_tba}
              online={e.is_online}
            />
            {publicWhere(e) && (
              <p className="text-sm text-muted-foreground">
                <BranchName name={publicWhere(e)} />
              </p>
            )}
          </Link>
          {cardActions?.(e.id)}
        </li>
      ))}
    </ul>
  );
}

function PublicMonth({
  events,
  month: monthKey,
  onMonth,
}: {
  events: BrowseEvent[];
  month: string;
  onMonth: (delta: number) => void;
}) {
  const { t, i18n } = useTranslation();
  // The month follows the map's timeline (its first selected month); the arrows move the timeline.
  const month = new Date(`${monthKey}-01T12:00:00`);
  const days = eachDayOfInterval({
    start: startOfWeek(month, { weekStartsOn: 1 }),
    end: endOfWeek(endOfMonth(month), { weekStartsOn: 1 }),
  });
  return (
    <TooltipProvider delayDuration={300}>
      <section data-testid="public-events-month" className="space-y-3">
        <div className="flex items-center justify-between">
          <Button
            variant="outline"
            size="icon"
            className="size-11"
            aria-label={t("publicEvents.previousMonth")}
            onClick={() => onMonth(-1)}
          >
            <ChevronLeft />
          </Button>
          <h2 className="text-lg font-semibold">
            {new Intl.DateTimeFormat(dateLocale(i18n.language), {
              month: "long",
              year: "numeric",
            }).format(month)}
          </h2>
          <Button
            variant="outline"
            size="icon"
            className="size-11"
            aria-label={t("publicEvents.nextMonth")}
            onClick={() => onMonth(1)}
          >
            <ChevronRight />
          </Button>
        </div>
        <ol className="grid grid-cols-1 gap-2 sm:grid-cols-7">
          {days.map((day) => {
            const key = format(day, "yyyy-MM-dd");
            const on = events.filter((e) => eventOccursOn(e, key));
            if (!isSameMonth(day, month) && !on.length)
              return <li key={key} className="hidden sm:block" aria-hidden />;
            return (
              <li
                key={key}
                className={`min-h-20 rounded-xl border p-2 text-xs ${isSameMonth(day, month) ? "bg-card" : "bg-muted/50"} ${on.length ? "" : "hidden sm:block"}`}
              >
                <span className="font-semibold">
                  {new Intl.DateTimeFormat(dateLocale(i18n.language), {
                    weekday: "short",
                    day: "numeric",
                  }).format(day)}
                </span>
                <ul className="mt-1 space-y-1">
                  {on.map((e) => (
                    <li key={e.id} data-testid="public-event-month-entry" data-event-id={e.id}>
                      <EventHoverInfo event={{ ...e, location_tba: !!e.location_tba }}>
                        <Link
                          to="/events/$id"
                          params={{ id: e.id }}
                          data-item-type={eventItemType(e)}
                          className="item-pill flex min-w-0 items-center gap-1 rounded px-1 py-0.5 hover:underline"
                        >
                          <ItemTypeChip type={eventItemType(e)} compact />
                          <span className="min-w-0 truncate">{e.title}</span>
                        </Link>
                      </EventHoverInfo>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ol>
      </section>
    </TooltipProvider>
  );
}

/** webcal:// subscription (the same branch filter) and how to add it to Google or Outlook. */
function Subscribe({ branch }: { branch?: string | undefined }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  // A floating panel: Escape or a click outside closes it (Escape returns focus to the button).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      toggle.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);
  const path = `/api/ics${branch ? `?branch=${encodeURIComponent(branch)}` : ""}`;
  // Only read in the open panel (never on the server, which has no window).
  const https = open ? `${window.location.origin}${path}` : path;
  const webcal = https.replace(/^https?:/, "webcal:");
  return (
    <div className="relative" ref={box}>
      <Button
        ref={toggle}
        type="button"
        variant="outline"
        size="sm"
        className="h-11 sm:h-9"
        data-testid="public-events-subscribe"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <CalendarPlus />
        {t("publicEvents.subscribe")}
      </Button>
      {open && (
        <div
          data-testid="public-events-subscribe-panel"
          className="absolute left-0 top-full sm:left-auto sm:right-0 z-50 mt-2 w-[min(28rem,calc(100vw-4.5rem))] space-y-2 rounded-xl border bg-popover p-3 text-sm text-popover-foreground shadow-lg"
        >
          <Button asChild size="sm" className="h-11 sm:h-9">
            <a data-testid="public-events-subscribe-webcal" href={webcal}>
              {t("publicEvents.subscribeApp")}
            </a>
          </Button>
          <p>
            {t("publicEvents.subscribeLink")}{" "}
            <code
              data-testid="public-events-subscribe-url"
              className="break-all rounded bg-muted px-1"
            >
              {https}
            </code>
          </p>
          <p className="text-muted-foreground">{t("publicEvents.subscribeGoogle")}</p>
          <p className="text-muted-foreground">{t("publicEvents.subscribeOutlook")}</p>
        </div>
      )}
    </div>
  );
}
