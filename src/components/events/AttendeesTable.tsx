import { useTranslation } from "react-i18next";
import { useColumnLabels } from "./attendee-labels";
import { ArrowDown, ArrowUp, ArrowUpDown, Filter, UserCheck, UserX } from "lucide-react";
import type { EventQuestion } from "@/lib/event-questions";
import { OTHER_ANSWER, arrivedOf, seated, type AttendeeRow } from "@/lib/attendee-list";
import {
  NO_ANSWER,
  cellText,
  checkInOf,
  filterKind,
  filterValues,
  isActive,
  questionIdOf,
  tableStatus,
  type ColumnFilter,
  type ColumnId,
  type Filters,
  type Sort,
  type TableWords,
} from "@/lib/attendee-table";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

type Props = {
  rows: AttendeeRow[];
  columns: ColumnId[];
  questions: EventQuestion[];
  /** The event's ticket types (Tickets column labels). */
  ticketTypes: { id: string; name: string }[];
  words: TableWords;
  sort: Sort;
  onSort: (col: ColumnId) => void;
  filters: Filters;
  onFilter: (col: ColumnId, f: ColumnFilter | undefined) => void;
  /** All rows (for the Places filter values). */
  allRows: AttendeeRow[];
  selected: Set<string>;
  onSelect: (ids: string[], on: boolean) => void;
  checkInOpen: boolean;
  /** No-shows only once the event has started (check-in opens 2 hours earlier). */
  started: boolean;
  busy: string | null;
  onMark: (a: AttendeeRow, next: "attended" | "no_show" | "registered") => void;
  onOpen: (a: AttendeeRow) => void;
};

/**
 * The attendee table: sticky header and Name column, horizontal scroll, sortable and filterable headers, row
 * selection, inline check-in. A row click (or Enter) opens the registration panel.
 */
export function AttendeesTable(p: Props) {
  const { t } = useTranslation();
  const { columnLabel, valueLabel } = useColumnLabels(p.questions, p.ticketTypes);
  const allSelected = p.rows.length > 0 && p.rows.every((r) => p.selected.has(r.registration_id));
  const someSelected = p.rows.some((r) => p.selected.has(r.registration_id));

  const cell = (a: AttendeeRow, col: ColumnId) => {
    switch (col) {
      case "name":
        return (
          <span className="font-medium">
            {a.full_name || t("registrations.anonymised")}
            {a.walk_in && (
              <span
                data-testid="attendees-row-walk-in"
                className="ml-2 rounded border px-1.5 py-0.5 text-xs font-normal text-muted-foreground"
              >
                {t("walkIn.badge")}
              </span>
            )}
            {a.waitlist_position ? (
              <span className="ml-1 text-muted-foreground">#{a.waitlist_position}</span>
            ) : null}
          </span>
        );
      case "status":
        return (
          <span data-testid="attendees-row-status">
            {t(`attendees.statusValues.${tableStatus(a)}`)}
          </span>
        );
      case "places":
        return <span data-testid="attendees-row-places">{a.places}</span>;
      case "tickets":
        return (
          <span data-testid="attendees-row-tickets">{cellText(a, col, p.questions, p.words)}</span>
        );
      case "checked_in": {
        // A group booking checked in: how many of its places arrived ("3 of 4").
        const arrived =
          a.status === "attended" && a.places > 1 ? (
            <span
              data-testid="attendees-row-arrived"
              className="whitespace-nowrap text-muted-foreground"
            >
              {t("groupCheckIn.short", { arrived: arrivedOf(a), places: a.places })}
            </span>
          ) : null;
        if (p.checkInOpen && seated(a.status) && !a.walk_in)
          return (
            <div className="flex items-center gap-2">
              <CheckInButtons a={a} busy={p.busy} onMark={p.onMark} noShow={p.started} />
              {arrived}
            </div>
          );
        return seated(a.status) ? (
          <span className="flex items-center gap-2">
            {t(`attendees.checkInValues.${checkInOf(a)}`)}
            {arrived}
          </span>
        ) : (
          ""
        );
      }
      default:
        return cellText(a, col, p.questions, p.words);
    }
  };

  return (
    <div
      data-testid="attendees-table-scroll"
      className="max-h-[70vh] overflow-auto rounded-lg border"
    >
      <table
        data-testid="attendees-table"
        className="w-max min-w-full border-separate border-spacing-0 text-sm"
      >
        <thead>
          <tr>
            <th className="sticky left-0 top-0 z-30 w-11 border-b bg-background px-1">
              <Checkbox
                data-testid="attendees-select-all"
                className="m-3"
                aria-label={t("attendees.selectAll")}
                checked={allSelected ? true : someSelected ? "indeterminate" : false}
                onCheckedChange={(on) =>
                  p.onSelect(
                    p.rows.map((r) => r.registration_id),
                    on === true,
                  )
                }
              />
            </th>
            {p.columns.map((col) => {
              const sorted = p.sort?.column === col ? p.sort.dir : null;
              const name = col === "name";
              return (
                <th
                  key={col}
                  scope="col"
                  data-testid="attendees-header"
                  data-column={col}
                  aria-sort={
                    sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none"
                  }
                  className={cn(
                    "sticky top-0 z-20 whitespace-nowrap border-b bg-background px-1 text-left font-medium",
                    name && "left-11 z-30 border-r",
                  )}
                >
                  <div className="flex items-center">
                    <Button
                      variant="ghost"
                      size="sm"
                      data-testid="attendees-sort"
                      data-column={col}
                      data-sort={sorted ?? "none"}
                      className="h-11 max-w-56 justify-start px-2"
                      onClick={() => p.onSort(col)}
                    >
                      <span className="truncate">{columnLabel(col)}</span>
                      {sorted === "asc" ? (
                        <ArrowUp aria-hidden />
                      ) : sorted === "desc" ? (
                        <ArrowDown aria-hidden />
                      ) : (
                        <ArrowUpDown aria-hidden className="opacity-40" />
                      )}
                    </Button>
                    <ColumnFilterButton
                      col={col}
                      label={columnLabel(col)}
                      filter={p.filters[col]}
                      kind={filterKind(col, p.questions)}
                      values={filterValues(col, p.questions, p.allRows)}
                      valueLabel={(v) => valueLabel(col, v)}
                      onChange={(f) => p.onFilter(col, f)}
                    />
                  </div>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {p.rows.map((a) => {
            const on = p.selected.has(a.registration_id);
            return (
              <tr
                key={a.registration_id}
                data-testid="attendees-row"
                data-registration-id={a.registration_id}
                data-kind={a.kind}
                data-status={a.status}
                tabIndex={0}
                aria-label={t("attendees.openRow", { name: a.full_name ?? "" })}
                className={cn(
                  "group cursor-pointer hover:bg-muted/50 focus-visible:bg-muted/50",
                  on && "bg-muted/40",
                )}
                onClick={() => p.onOpen(a)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && e.target === e.currentTarget) p.onOpen(a);
                }}
              >
                <td
                  className="sticky left-0 z-10 border-b bg-background px-1 group-hover:bg-muted"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Checkbox
                    data-testid="attendees-row-select"
                    className="m-3"
                    aria-label={t("attendees.selectRow", { name: a.full_name ?? "" })}
                    checked={on}
                    onCheckedChange={(v) => p.onSelect([a.registration_id], v === true)}
                  />
                </td>
                {p.columns.map((col) => (
                  <td
                    key={col}
                    data-column={col}
                    className={cn(
                      "h-11 max-w-72 truncate border-b px-3 py-1",
                      col === "name" &&
                        "sticky left-11 z-10 max-w-32 border-r bg-background group-hover:bg-muted sm:max-w-48",
                      col === "checked_in" && "py-0",
                    )}
                    title={
                      col === "checked_in" ? undefined : cellText(a, col, p.questions, p.words)
                    }
                  >
                    {cell(a, col)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Check in / no-show in the row (44px targets); a click never opens the panel. */
function CheckInButtons({
  a,
  busy,
  onMark,
  noShow,
}: {
  a: AttendeeRow;
  busy: string | null;
  onMark: Props["onMark"];
  noShow: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
      <Button
        data-testid="attendees-row-check-in"
        aria-pressed={a.status === "attended"}
        variant={a.status === "attended" ? "default" : "outline"}
        size="sm"
        className="h-11 min-w-11 px-3"
        disabled={busy === a.registration_id || busy === "bulk"}
        aria-label={t(a.status === "attended" ? "attendees.undoCheckIn" : "attendees.checkIn", {
          name: a.full_name ?? "",
        })}
        onClick={() => onMark(a, a.status === "attended" ? "registered" : "attended")}
      >
        <UserCheck aria-hidden />
        <span className="hidden sm:inline">
          {t(a.status === "attended" ? "attendees.checkedIn" : "attendees.checkInShort")}
        </span>
      </Button>
      {(noShow || a.status === "no_show") && (
        <Button
          data-testid="attendees-row-no-show"
          aria-pressed={a.status === "no_show"}
          variant={a.status === "no_show" ? "secondary" : "ghost"}
          size="sm"
          className="h-11 min-w-11 px-3"
          disabled={busy === a.registration_id || busy === "bulk"}
          aria-label={t("attendees.noShow", { name: a.full_name ?? "" })}
          onClick={() => onMark(a, a.status === "no_show" ? "registered" : "no_show")}
        >
          <UserX aria-hidden />
        </Button>
      )}
    </div>
  );
}

function ColumnFilterButton({
  col,
  label,
  filter,
  kind,
  values,
  valueLabel,
  onChange,
}: {
  col: ColumnId;
  label: string;
  filter: ColumnFilter | undefined;
  kind: "values" | "contains";
  values: string[];
  valueLabel: (v: string) => string;
  onChange: (f: ColumnFilter | undefined) => void;
}) {
  const { t } = useTranslation();
  const active = isActive(filter);
  const chosen = filter?.kind === "values" ? filter.values : [];
  const text = filter?.kind === "contains" ? filter.text : "";
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant={active ? "secondary" : "ghost"}
          size="icon"
          data-testid="attendees-filter-button"
          data-column={col}
          data-active={active}
          className="size-11"
          aria-label={t("attendees.filterColumn", { column: label })}
        >
          <Filter aria-hidden className={active ? "" : "opacity-50"} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        data-testid="attendees-filter-popover"
        data-column={col}
        className="w-64 p-2"
        align="start"
      >
        {kind === "contains" ? (
          <Input
            data-testid="attendees-filter-contains"
            aria-label={t("attendees.containsLabel", { column: label })}
            placeholder={t("attendees.contains")}
            value={text}
            className="h-11"
            onChange={(e) =>
              onChange(e.target.value ? { kind: "contains", text: e.target.value } : undefined)
            }
          />
        ) : (
          <ul className="max-h-72 space-y-0.5 overflow-auto">
            {values.map((v) => {
              const on = chosen.includes(v);
              return (
                <li key={v}>
                  <label
                    data-testid="attendees-filter-option"
                    data-value={v}
                    className="flex min-h-11 cursor-pointer items-center gap-3 rounded px-2 hover:bg-muted"
                  >
                    <Checkbox
                      checked={on}
                      onCheckedChange={(next) => {
                        const values =
                          next === true ? [...chosen, v] : chosen.filter((x) => x !== v);
                        onChange(values.length ? { kind: "values", values } : undefined);
                      }}
                    />
                    <span className="min-w-0 break-words">{valueLabel(v)}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {active && (
          <Button
            variant="ghost"
            size="sm"
            data-testid="attendees-filter-clear"
            className="mt-1 h-11 w-full"
            onClick={() => onChange(undefined)}
          >
            {t("attendees.clearFilter")}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
