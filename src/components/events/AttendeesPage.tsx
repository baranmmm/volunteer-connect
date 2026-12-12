import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  ChevronDown,
  Columns3,
  Download,
  Search,
  UserCheck,
  UserX,
  X,
} from "lucide-react";
import { getEvent } from "@/lib/events.functions";
import { getAttendeeList } from "@/lib/attendee-list.functions";
import { removeWalkIn, setAttendeeCheckIn } from "@/lib/event-managers.functions";
import {
  attendeeCounts,
  questionSummary,
  seated,
  ticketSummary,
  type AttendeeRow,
} from "@/lib/attendee-list";
import {
  allColumns,
  attendeePeopleCsv,
  attendeeRowsCsv,
  columnsStorageKey,
  isActive,
  nextSort,
  questionColumn,
  readHiddenColumns,
  tableRows,
  type ColumnFilter,
  type ColumnId,
  type Filters,
  type Sort,
  type TableWords,
} from "@/lib/attendee-table";
import type { EventQuestion } from "@/lib/event-questions";
import { useAuth } from "@/lib/auth";
import { formatDate, translateError } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AttendeeEmailSettings } from "./AttendeeEmailSettings";
import { EventFeedbackSection } from "@/components/feedback/EventFeedbackSection";
import { AttendeePanel } from "./AttendeePanel";
import { AttendeeSharing } from "./AttendeeSharing";
import { CheckInScanner } from "./CheckInScanner";
import { WalkInDialog } from "./WalkInDialog";
import { useColumnLabels } from "./attendee-labels";
import { AttendeesTable } from "./AttendeesTable";

/** By default the table shows the people holding a place (the Status chip can be cleared). */
const DEFAULT_FILTERS: Filters = { status: { kind: "values", values: ["registered"] } };

/**
 * /events/$id/attendees: a compact table of the registrations (sortable and filterable columns, one per question,
 * global search, column picker remembered per person and event, row selection with bulk check-in / no-show / export),
 * a side panel with the full registration, an answer summary whose counts filter the table, CSV export of what is
 * shown (organisers) and sharing (a branch event's Branch Managers). People the list is shared with see the same
 * table without export, until 7 days after the event; the database enforces all of it.
 */
export function AttendeesPage({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  const { session, profile } = useAuth();
  const qc = useQueryClient();
  const fetchList = useServerFn(getAttendeeList),
    fetchEvent = useServerFn(getEvent),
    checkIn = useServerFn(setAttendeeCheckIn),
    removeWalkInFn = useServerFn(removeWalkIn);
  const key = ["attendee-list", eventId];
  const list = useQuery({
    queryKey: key,
    queryFn: () => fetchList({ data: { eventId } }),
    staleTime: 15000,
  });
  const event = useQuery({
    queryKey: ["event", eventId, session?.user.id, profile?.status],
    queryFn: () => fetchEvent({ data: { id: eventId } }),
    staleTime: 60000,
  });
  const [search, setSearch] = useState(""),
    [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS),
    [sort, setSort] = useState<Sort>(null),
    [selected, setSelected] = useState<Set<string>>(new Set()),
    [openId, setOpenId] = useState<string | null>(null),
    [busy, setBusy] = useState<string | null>(null),
    [error, setError] = useState("");
  const data = list.data;
  // Booking questions are table columns; per-person questions are answered per named person (panel, people CSV).
  const allQuestions = useMemo(() => (data?.questions ?? []) as EventQuestion[], [data]);
  const questions = useMemo(() => allQuestions.filter((q) => !q.per_person), [allQuestions]);
  const personQuestions = useMemo(() => allQuestions.filter((q) => q.per_person), [allQuestions]);
  const ticketTypes = useMemo(() => data?.ticket_types ?? [], [data]);
  const withTickets = ticketTypes.length > 0;
  const all = useMemo(() => (data?.attendees ?? []) as AttendeeRow[], [data]);
  const { columnLabel, valueLabel } = useColumnLabels(questions, ticketTypes);

  // Hidden columns, remembered per person and event.
  const storageKey = session?.user.id ? columnsStorageKey(session.user.id, eventId) : null;
  const [hidden, setHidden] = useState<ColumnId[]>([]);
  useEffect(() => {
    if (!storageKey || !data) return;
    try {
      setHidden(readHiddenColumns(window.localStorage.getItem(storageKey), questions));
    } catch {
      setHidden([]);
    }
  }, [storageKey, data, questions]);
  function toggleColumn(col: ColumnId, show: boolean) {
    const next = show ? hidden.filter((c) => c !== col) : [...hidden, col];
    setHidden(next);
    try {
      if (storageKey) window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Storage blocked: the choice lasts for this visit.
    }
  }

  const words: TableWords = useMemo(
    () => ({
      yes: t("eventQuestions.yes"),
      no: t("eventQuestions.no"),
      date: (iso: string) => formatDate(iso, { dateStyle: "medium", timeStyle: "short" }),
    }),
    [t],
  );
  const rows = useMemo(
    () => tableRows(all, questions, { search, filters, sort }, words),
    [all, questions, search, filters, sort, words],
  );
  const title = event.data?.event?.title ?? "";

  if (list.isLoading) return <p className="text-muted-foreground">{t("common.loading")}</p>;
  if (list.isError || !data)
    return (
      <div className="space-y-4">
        <BackLink eventId={eventId} />
        <p role="alert" data-testid="attendees-page-error" className="text-destructive">
          {translateError(list.error)}
        </p>
      </div>
    );

  const counts = attendeeCounts(all);
  const organiser = data.access === "organiser";
  const columns = allColumns(questions, withTickets).filter((c) => !hidden.includes(c));
  const hasPeople = all.some((a) => a.people.length > 0);
  const chips = (Object.entries(filters) as [ColumnId, ColumnFilter | undefined][]).filter(
    (e): e is [ColumnId, ColumnFilter] => isActive(e[1]),
  );
  const selectedRows = all.filter((a) => selected.has(a.registration_id));
  const open = all.find((a) => a.registration_id === openId) ?? null;

  const setFilter = (col: ColumnId, f: ColumnFilter | undefined) =>
    setFilters((prev) => {
      const next = { ...prev };
      if (f) next[col] = f;
      else delete next[col];
      return next;
    });
  const select = (ids: string[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  async function refresh() {
    await Promise.all(
      [key, ["registration-summary", eventId], ["registrations", eventId]].map((queryKey) =>
        qc.invalidateQueries({ queryKey }),
      ),
    );
  }
  async function mark(a: AttendeeRow, next: "attended" | "no_show" | "registered") {
    setBusy(a.registration_id);
    setError("");
    try {
      await checkIn({ data: { registrationId: a.registration_id, status: next } });
      await refresh();
    } catch (e) {
      setError(translateError(e));
    } finally {
      setBusy(null);
    }
  }
  async function markSelected(next: "attended" | "no_show") {
    setBusy("bulk");
    setError("");
    try {
      // Walk-ins are always checked in (a mistaken one is removed from its panel).
      for (const a of selectedRows)
        if (seated(a.status) && a.status !== next && !a.walk_in)
          await checkIn({ data: { registrationId: a.registration_id, status: next } });
      setSelected(new Set());
    } catch (e) {
      setError(translateError(e));
    } finally {
      await refresh();
      setBusy(null);
    }
  }
  function download(rowsToExport: AttendeeRow[], suffix: string, people = false) {
    const text = people
      ? attendeePeopleCsv(personQuestions, rowsToExport, words)
      : attendeeRowsCsv(questions, rowsToExport, words, ticketTypes);
    const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
    const href = URL.createObjectURL(blob),
      link = document.createElement("a");
    link.href = href;
    link.download = `attendees-${eventId}${suffix}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  return (
    <div data-testid="attendees-page" data-access={data.access} className="space-y-6">
      <BackLink eventId={eventId} />
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{t("attendees.pageTitle")}</h1>
        {title && <p className="text-muted-foreground">{title}</p>}
        <p data-testid="attendees-counts" className="text-sm text-muted-foreground">
          {t("attendees.countsFull", {
            seats: counts.seats,
            waitlisted: counts.waitlisted,
            checkedIn: counts.checkedIn,
          })}
          {counts.walkIns > 0 && (
            <span data-testid="attendees-walk-ins" data-count={counts.walkIns}>
              {" · "}
              {t("walkIn.count", { count: counts.walkIns })}
            </span>
          )}
        </p>
      </header>
      {!organiser && (
        <p
          data-testid="attendees-shared-banner"
          className="max-w-4xl rounded-lg border bg-muted/40 p-3 text-sm"
        >
          {data.share_ends_at
            ? t("attendees.sharedBanner", { date: formatDate(data.share_ends_at) })
            : t("attendees.sharedBannerUndated")}
        </p>
      )}

      {organiser && (
        <div className="max-w-4xl space-y-6">
          <AttendeeEmailSettings eventId={eventId} />
          <EventFeedbackSection eventId={eventId} />
        </div>
      )}

      {withTickets && (
        <section
          data-testid="attendees-ticket-summary"
          aria-labelledby="attendees-ticket-summary-title"
          className="max-w-4xl space-y-2 rounded-lg border p-3"
        >
          <h2 id="attendees-ticket-summary-title" className="font-semibold">
            {t("attendees.ticketSummary")}
          </h2>
          <ul className="grid gap-1 sm:grid-cols-2">
            {ticketSummary(ticketTypes, all).map((x) => {
              const type = ticketTypes.find((y) => y.id === x.id)!;
              return (
                <li key={x.id}>
                  <button
                    type="button"
                    data-testid="attendees-summary-ticket"
                    data-ticket-type-id={x.id}
                    data-booked={x.booked}
                    data-arrived={x.arrived}
                    className="flex min-h-11 w-full items-center justify-between gap-3 rounded px-2 text-left text-sm hover:bg-muted"
                    aria-label={t("attendees.filterBy", {
                      value: type.name,
                      column: columnLabel("tickets"),
                    })}
                    onClick={() => setFilter("tickets", { kind: "values", values: [x.id] })}
                  >
                    <span className="min-w-0 break-words font-medium">
                      {type.name}
                      {type.archived && (
                        <span className="font-normal text-muted-foreground">
                          {" "}
                          {t("attendees.removedTicketType")}
                        </span>
                      )}
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {t("attendees.ticketCounts", { booked: x.booked, arrived: x.arrived })}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {questions.length > 0 && (
        <Collapsible data-testid="attendees-summary" className="max-w-4xl rounded-lg border">
          <CollapsibleTrigger asChild>
            <Button
              variant="ghost"
              data-testid="attendees-summary-toggle"
              className="h-11 w-full justify-between px-4 text-base font-semibold"
            >
              {t("attendees.summaryTitle")}
              <ChevronDown aria-hidden />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="grid gap-3 p-3 pt-0 sm:grid-cols-2">
            {questions.map((q) => {
              const s = questionSummary(q, all);
              const col = questionColumn(q.id);
              return (
                <div
                  key={q.id}
                  data-testid="attendees-summary-question"
                  data-question-id={q.id}
                  className="space-y-1 rounded-lg border p-3 text-sm"
                >
                  <p className="font-medium">
                    {q.label}
                    {q.archived && (
                      <span className="text-muted-foreground">
                        {" "}
                        {t("attendees.removedQuestion")}
                      </span>
                    )}
                  </p>
                  {s.kind === "counts" ? (
                    <ul className="space-y-0.5">
                      {s.counts.map((c) => (
                        <li key={c.value}>
                          <button
                            type="button"
                            data-testid="attendees-summary-count"
                            data-value={c.value}
                            data-count={c.count}
                            className="flex min-h-11 w-full items-center justify-between gap-3 rounded px-2 text-left hover:bg-muted"
                            aria-label={t("attendees.filterBy", {
                              value: valueLabel(col, c.value),
                              column: q.label,
                            })}
                            onClick={() => setFilter(col, { kind: "values", values: [c.value] })}
                          >
                            <span className="min-w-0 break-words">{valueLabel(col, c.value)}</span>
                            <span className="tabular-nums">{c.count}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground" data-testid="attendees-summary-answered">
                      {t("attendees.answeredCount", { count: s.answered })}
                    </p>
                  )}
                </div>
              );
            })}
          </CollapsibleContent>
        </Collapsible>
      )}

      <section aria-labelledby="attendees-list-title" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="attendees-list-title" className="text-lg font-semibold">
            {t("attendees.title")}
          </h2>
          <div className="flex flex-wrap gap-2">
            {data.check_in_open && <CheckInScanner eventId={eventId} />}
            {data.check_in_open && (
              <WalkInDialog
                eventId={eventId}
                national={event.data?.event?.scope === "national"}
                ticketTypes={ticketTypes.filter((x) => !x.archived)}
                onAdded={refresh}
              />
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="h-11" data-testid="attendees-columns-button">
                  <Columns3 aria-hidden />
                  {t("attendees.columnsButton")}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-80 overflow-auto">
                <DropdownMenuLabel>{t("attendees.showColumns")}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {allColumns(questions, withTickets)
                  .filter((c) => c !== "name")
                  .map((c) => (
                    <DropdownMenuCheckboxItem
                      key={c}
                      data-testid="attendees-column-toggle"
                      data-column={c}
                      className="min-h-11"
                      checked={!hidden.includes(c)}
                      onSelect={(e) => e.preventDefault()}
                      onCheckedChange={(on) => toggleColumn(c, on === true)}
                    >
                      {columnLabel(c)}
                    </DropdownMenuCheckboxItem>
                  ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {organiser && (
              <Button
                data-testid="attendees-export-csv"
                variant="outline"
                className="h-11"
                disabled={!rows.length}
                onClick={() => download(rows, "")}
              >
                <Download aria-hidden />
                {t("attendees.exportCsv")}
              </Button>
            )}
            {organiser && hasPeople && (
              <Button
                data-testid="attendees-export-people-csv"
                variant="outline"
                className="h-11"
                disabled={!rows.some((a) => a.people.length)}
                onClick={() => download(rows, "-people", true)}
              >
                <Download aria-hidden />
                {t("attendees.exportPeopleCsv")}
              </Button>
            )}
          </div>
        </div>

        <div className="max-w-md space-y-1">
          <Label htmlFor="attendees-search">{t("attendees.search")}</Label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="attendees-search"
              data-testid="attendees-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-11 pl-9"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="attendees-row-count"
            data-shown={rows.length}
            data-total={all.length}
            className="text-sm text-muted-foreground"
          >
            {t("attendees.rowCount", { shown: rows.length, total: all.length })}
          </span>
          {chips.map(([col, f]) => (
            <span
              key={col}
              data-testid="attendees-filter-chip"
              data-column={col}
              className="inline-flex min-h-9 items-center gap-1 rounded-full border bg-muted/40 pl-3 text-sm"
            >
              <span className="max-w-64 truncate">
                {columnLabel(col)}:{" "}
                {f.kind === "values"
                  ? f.values.map((v) => valueLabel(col, v)).join(", ")
                  : `“${f.text}”`}
              </span>
              <Button
                variant="ghost"
                size="icon"
                data-testid="attendees-filter-chip-remove"
                className="size-9 rounded-full"
                aria-label={t("attendees.removeFilter", { column: columnLabel(col) })}
                onClick={() => setFilter(col, undefined)}
              >
                <X aria-hidden />
              </Button>
            </span>
          ))}
          {chips.length > 0 && (
            <Button
              variant="link"
              data-testid="attendees-filter-clear-all"
              className="h-9 px-1"
              onClick={() => setFilters({})}
            >
              {t("attendees.clearAll")}
            </Button>
          )}
        </div>

        {selected.size > 0 && (
          <div
            data-testid="attendees-bulk-bar"
            data-count={selected.size}
            className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 p-2"
          >
            <span className="px-2 text-sm">
              {t("attendees.selectedCount", { count: selected.size })}
            </span>
            {data.check_in_open && (
              <>
                <Button
                  data-testid="attendees-bulk-check-in"
                  variant="outline"
                  className="h-11"
                  disabled={busy === "bulk"}
                  onClick={() => void markSelected("attended")}
                >
                  <UserCheck aria-hidden />
                  {t("attendees.bulkCheckIn")}
                </Button>
                {data.event_started && (
                  <Button
                    data-testid="attendees-bulk-no-show"
                    variant="outline"
                    className="h-11"
                    disabled={busy === "bulk"}
                    onClick={() => void markSelected("no_show")}
                  >
                    <UserX aria-hidden />
                    {t("attendees.bulkNoShow")}
                  </Button>
                )}
              </>
            )}
            {organiser && (
              <Button
                data-testid="attendees-bulk-export"
                variant="outline"
                className="h-11"
                onClick={() => download(selectedRows, "-selected")}
              >
                <Download aria-hidden />
                {t("attendees.bulkExport")}
              </Button>
            )}
            <Button
              variant="ghost"
              data-testid="attendees-bulk-clear"
              className="h-11"
              onClick={() => setSelected(new Set())}
            >
              {t("attendees.clearSelection")}
            </Button>
          </div>
        )}

        {!data.check_in_open && (
          <p className="text-sm text-muted-foreground">{t("attendees.checkInAfterStart")}</p>
        )}
        {error && (
          <p data-testid="attendees-error" role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {rows.length === 0 ? (
          <p data-testid="attendees-empty" className="text-sm text-muted-foreground">
            {t("attendees.empty")}
          </p>
        ) : (
          <AttendeesTable
            rows={rows}
            allRows={all}
            columns={columns}
            questions={questions}
            ticketTypes={ticketTypes}
            words={words}
            sort={sort}
            onSort={(col) => setSort((s) => nextSort(s, col))}
            filters={filters}
            onFilter={setFilter}
            selected={selected}
            onSelect={select}
            checkInOpen={data.check_in_open}
            started={data.event_started}
            busy={busy}
            onMark={(a, next) => void mark(a, next)}
            onOpen={(a) => setOpenId(a.registration_id)}
          />
        )}
      </section>

      <AttendeePanel
        attendee={open}
        questions={questions}
        personQuestions={personQuestions}
        checkInOpen={data.check_in_open}
        onCheckedIn={() => void refresh()}
        onRemoveWalkIn={async (id) => {
          await removeWalkInFn({ data: { registrationId: id } });
          setOpenId(null);
          setSelected((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          await refresh();
        }}
        onClose={() => setOpenId(null)}
      />

      {data.can_share && (
        <div className="max-w-4xl">
          <AttendeeSharing eventId={eventId} />
        </div>
      )}
    </div>
  );
}

function BackLink({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  return (
    <Link
      to="/events/$id"
      params={{ id: eventId }}
      data-testid="attendees-back"
      className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t("attendees.backToEvent")}
    </Link>
  );
}
