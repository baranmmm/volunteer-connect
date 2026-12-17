import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { CalendarDays, List } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { offersAttendeeList } from "@/lib/attendee-list";
import { isFollowerRoles, isNationalCoordinator } from "@/lib/roles";
import { inFollowedBranches, useFollowedBranches } from "@/lib/followed-branches";
import { CALENDAR_CATEGORIES, filterEvents, isScheduled, londonInput } from "@/lib/event-rules";
import { listEvents } from "@/lib/events.functions";
import { calendarLegendTypes } from "@/lib/item-types";
import { pageHead } from "@/components/app/head";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { EventCard } from "@/components/events/EventCard";
import { cardEvents, useEventCovers } from "@/lib/use-event-covers";
import { MonthEvents } from "@/components/events/MonthEvents";
import { EventListItem } from "@/components/events/EventListItem";
import { useEventPageActions } from "@/components/events/EventPageActions";
import { rememberEventsHome } from "@/lib/events-home";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { CalendarLegend } from "@/components/events/EventStatus";
import { useNarrowScreen } from "@/hooks/use-narrow-screen";
import { calendarToolbarChanges } from "@/lib/compact-toolbar";
import { cn } from "@/lib/utils";
import {
  CompactHeader,
  FAB_CLEARANCE,
  FiltersSheet,
  IconViewSwitch,
} from "@/components/app/CompactToolbar";

/** "Public events only" (managers): remembered on this device. */
const PUBLIC_ONLY_KEY = "calendar.publicOnly";
function readPublicOnly() {
  try {
    return window.localStorage.getItem(PUBLIC_ONLY_KEY) === "1";
  } catch {
    return false;
  }
}

export const Route = createFileRoute("/_app/calendar")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): { view?: "month" | "list" } =>
    search["view"] === "month" || search["view"] === "list" ? { view: search["view"] } : {},
  head: () =>
    pageHead(
      "Calendar & Events",
      "View Dialogue Society branch and regional events and manage your event calendar.",
    ),
  component: CalendarPage,
});
function CalendarPage() {
  const { t } = useTranslation();
  const { session, profile, roles, isManager } = useAuth();
  const follower = isFollowerRoles(roles),
    nc = isNationalCoordinator(roles);
  // Followed branches by default; National Coordinators see every branch by default.
  const defaultBranchScope = nc ? "all" : "followed";
  const [branchScope, setBranchScope] = useState<"followed" | "all">(defaultBranchScope);
  const followed = useFollowedBranches(session?.user.id);
  const fetch = useServerFn(listEvents);
  // `?view=list|month` (e.g. the dashboard's "View all") wins over the screen-size default.
  const { view: requested } = Route.useSearch();
  const [view, setView] = useState<"month" | "list">(requested ?? "list");
  useEffect(() => {
    if (!requested) setView(window.matchMedia("(max-width: 767px)").matches ? "list" : "month");
  }, [requested]);
  const [past, setPast] = useState(false),
    [category, setCategory] = useState("all"),
    [organizer, setOrganizer] = useState("all");
  const [month, setMonth] = useState(
    () => new Date(`${londonInput(new Date()).slice(0, 7)}-01T12:00:00`),
  );
  const [publicOnly, setPublicOnlyState] = useState(readPublicOnly);
  function setPublicOnly(value: boolean) {
    setPublicOnlyState(value);
    try {
      window.localStorage.setItem(PUBLIC_ONLY_KEY, value ? "1" : "0");
    } catch {
      /* per-device convenience only */
    }
  }
  const actions = useEventPageActions({ page: "calendar" });
  const canCreate = actions.canCreate;
  useEffect(() => rememberEventsHome("/calendar"), []);
  const [now, setNow] = useState(() => new Date());
  // Advance cached events through start/end boundaries without another network read.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const events = useQuery({
    queryKey: ["events", session?.user.id, profile?.status],
    queryFn: () => fetch(),
    enabled: profile?.status === "active",
    staleTime: 240000,
    refetchInterval: 240000,
  });
  const inScope = (events.data ?? []).filter(
    (e) =>
      (branchScope === "all" || inFollowedBranches(e, followed.data ?? [])) &&
      (!canCreate || !publicOnly || e.audience === "public"),
  );
  const filtered = filterEvents(inScope, view === "month" ? null : past, category, organizer, now);
  // Covers only for the cards on screen: every listed event in List, only the unscheduled section in Month (the
  // month grid shows no covers, so past records and dated events there sign nothing).
  const covers = useEventCovers(cardEvents(view, filtered), session?.user.id);
  const organizers = [...new Set((events.data ?? []).map((e) => e.organizer))].sort();
  // Phones (< 640px): one slim header row, the filters in a bottom sheet, Create event as a floating button and the
  // other actions in one row below the header.
  const narrow = useNarrowScreen();
  const [sheetOpen, setSheetOpen] = useState(false);
  const changed = calendarToolbarChanges({
    view,
    past,
    publicOnly: canCreate ? publicOnly : null,
    branchScope,
    defaultBranchScope,
    category,
    organizer,
  });
  const resetFilters = () => {
    setPast(false);
    if (canCreate) setPublicOnly(false);
    setBranchScope(defaultBranchScope);
    setCategory("all");
    setOrganizer("all");
  };
  const publicOnlySwitch = canCreate && (
    <div className="flex min-h-11 items-center gap-2">
      <Switch
        id="calendar-filter-public-only"
        data-testid="calendar-filter-public-only"
        checked={publicOnly}
        onCheckedChange={setPublicOnly}
      />
      <Label htmlFor="calendar-filter-public-only">{t("events.publicOnly")}</Label>
    </div>
  );
  const whenButtons = view === "list" && (
    <div className="flex flex-wrap gap-2">
      <Button
        data-testid="calendar-filter-upcoming"
        variant={!past ? "default" : "outline"}
        aria-pressed={!past}
        className={cn(narrow && "h-11")}
        onClick={() => setPast(false)}
      >
        {t("events.upcoming")}
      </Button>
      <Button
        data-testid="calendar-filter-past"
        variant={past ? "default" : "outline"}
        aria-pressed={past}
        className={cn(narrow && "h-11")}
        onClick={() => setPast(true)}
      >
        {t("events.past")}
      </Button>
    </div>
  );
  const filterSelects = (
    <div className="grid gap-3 sm:grid-cols-3">
      <Select
        value={branchScope}
        onValueChange={(v) => setBranchScope(v === "all" ? "all" : "followed")}
      >
        <SelectTrigger
          data-testid="calendar-filter-branches"
          aria-label={t("events.branchScope")}
          className="h-11"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="followed" data-testid="calendar-filter-branches-option-followed">
            {t("events.followedBranches")}
          </SelectItem>
          <SelectItem value="all" data-testid="calendar-filter-branches-option-all">
            {t("events.allBranches")}
          </SelectItem>
        </SelectContent>
      </Select>
      <Select value={category} onValueChange={setCategory}>
        <SelectTrigger
          data-testid="calendar-filter-category"
          aria-label={t("events.category")}
          className="h-11"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t("events.allCategories")}</SelectItem>
          {CALENDAR_CATEGORIES.map((c) => (
            <SelectItem key={c} value={c}>
              {t(`events.categories.${c}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={organizer} onValueChange={setOrganizer}>
        <SelectTrigger
          data-testid="calendar-filter-organizer"
          aria-label={t("events.organizer")}
          className="h-11"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t("events.allOrganizers")}</SelectItem>
          {organizers.map((o) => (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
  const legend = <CalendarLegend showDraft={isManager} types={calendarLegendTypes(follower)} />;
  return (
    <div className={narrow ? cn("space-y-4", canCreate && FAB_CLEARANCE) : "space-y-6"}>
      {narrow ? (
        <>
          <CompactHeader title={t("events.title")} testId="calendar-compact-header">
            <IconViewSwitch
              label={t("events.title")}
              testId="calendar-view-toggle"
              value={view}
              onChange={setView}
              options={[
                {
                  value: "month",
                  icon: CalendarDays,
                  label: t("events.month"),
                  testId: "calendar-view-month",
                },
                {
                  value: "list",
                  icon: List,
                  label: t("events.list"),
                  testId: "calendar-view-list",
                },
              ]}
            />
            <FiltersSheet
              testId="calendar-filters"
              count={changed}
              open={sheetOpen}
              onOpenChange={setSheetOpen}
              onReset={resetFilters}
            >
              {whenButtons}
              {publicOnlySwitch}
              {filterSelects}
            </FiltersSheet>
            {actions.more}
          </CompactHeader>
        </>
      ) : (
        <>
          <header className="flex flex-wrap items-center justify-between gap-4">
            <h1 className="text-3xl font-bold">{t("events.title")}</h1>
            <div className="flex flex-wrap items-center gap-2">{actions.buttons}</div>
          </header>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
            <div
              data-testid="calendar-view-toggle"
              role="group"
              aria-label={t("events.title")}
              className="flex gap-1"
            >
              <Button
                variant={view === "month" ? "secondary" : "ghost"}
                aria-pressed={view === "month"}
                onClick={() => setView("month")}
              >
                <CalendarDays />
                {t("events.month")}
              </Button>
              <Button
                variant={view === "list" ? "secondary" : "ghost"}
                aria-pressed={view === "list"}
                onClick={() => setView("list")}
              >
                <List />
                {t("events.list")}
              </Button>
            </div>
            {publicOnlySwitch}
            {whenButtons}
          </div>
          {filterSelects}
        </>
      )}
      {/* Phones: the key sits collapsed above the entries; wider screens show it open below them. */}
      {narrow && !events.isLoading && !events.isError && legend}
      {events.isLoading ? (
        <p className="py-10 text-center text-muted-foreground">{t("common.loading")}</p>
      ) : events.isError ? (
        <div role="alert" className="space-y-3">
          <p className="text-destructive">{t("events.loadError")}</p>
          <Button variant="outline" onClick={() => events.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : view === "month" ? (
        <MonthEvents month={month} onMonth={setMonth} events={filtered} now={now} />
      ) : (
        <section data-testid="calendar-list-view" className="space-y-3">
          {filtered.length ? (
            filtered.map((e) => (
              <EventListItem
                key={e.id}
                event={e}
                now={now}
                coverUrl={covers.get(e.id)}
                attendees={offersAttendeeList(e, roles, profile?.branch_id)}
              />
            ))
          ) : (
            <p className="border-y py-12 text-center text-muted-foreground">{t("events.empty")}</p>
          )}
        </section>
      )}
      {actions.overlays}
      {view === "month" && filtered.some((e) => !isScheduled(e)) && (
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">{t("events.unscheduled")}</h2>
          {filtered
            .filter((e) => !isScheduled(e))
            .map((e) => (
              <EventCard key={e.id} event={e} now={now} coverUrl={covers.get(e.id)} />
            ))}
        </section>
      )}
      {!narrow && !events.isLoading && !events.isError && legend}
    </div>
  );
}
