import { csvCell } from "./attendees";
import { answerText, type EventQuestion } from "./event-questions";
import { OTHER_ANSWER, arrivedOf, matchesAnswer, seated, type AttendeeRow } from "./attendee-list";

/**
 * The attendees table (/events/$id/attendees): columns, cell text, per-column filters, sorting, the global search,
 * the CSV of what is shown and the remembered column choice. Pure (the page passes the words and date formatting).
 */

export const NO_ANSWER = "__none__";
export const BASE_COLUMNS = [
  "name",
  "email",
  "phone",
  "places",
  "tickets",
  "status",
  "checked_in",
  "registered_at",
] as const;
export type BaseColumn = (typeof BASE_COLUMNS)[number];
/** A base column, or a question column `q:<question id>`. */
export type ColumnId = BaseColumn | `q:${string}`;
export const questionColumn = (id: string): ColumnId => `q:${id}`;
export const questionIdOf = (col: ColumnId) => (col.startsWith("q:") ? col.slice(2) : null);

/** Status as the table shows it: a place (registered, also after check-in), the waitlist, or cancelled. */
export type TableStatus = "registered" | "waitlisted" | "cancelled";
export const tableStatus = (a: AttendeeRow): TableStatus =>
  seated(a.status) ? "registered" : a.status === "waitlisted" ? "waitlisted" : "cancelled";
/** Checked in: yes, no-show, or not (yet). Only people with a place have one. */
export type CheckIn = "yes" | "no_show" | "no";
export const checkInOf = (a: AttendeeRow): CheckIn =>
  a.status === "attended" ? "yes" : a.status === "no_show" ? "no_show" : "no";

export type ColumnFilter =
  { kind: "values"; values: string[] } | { kind: "contains"; text: string };
export type Filters = Partial<Record<ColumnId, ColumnFilter>>;
export type Sort = { column: ColumnId; dir: "asc" | "desc" } | null;

export type TableWords = {
  yes: string;
  no: string;
  /** The registered-at text as shown (the page's date format). */
  date: (iso: string) => string;
};

export type FilterKind = "values" | "contains";
/** Choice questions, tick boxes, Status and Checked in filter by values; everything else by "contains". */
export function filterKind(col: ColumnId, questions: EventQuestion[]): FilterKind {
  if (col === "status" || col === "checked_in" || col === "places" || col === "tickets")
    return "values";
  const q = questionById(col, questions);
  if (q && (q.type === "single_choice" || q.type === "multiple_choice" || q.type === "checkbox"))
    return "values";
  return "contains";
}

const questionById = (col: ColumnId, questions: EventQuestion[]) => {
  const id = questionIdOf(col);
  return id ? questions.find((q) => q.id === id) : undefined;
};

/** The values a "values" filter offers (in order). Places: the counts present in the list. */
export function filterValues(
  col: ColumnId,
  questions: EventQuestion[],
  rows: AttendeeRow[],
): string[] {
  if (col === "status") return ["registered", "waitlisted", "cancelled"];
  if (col === "checked_in") return ["yes", "no", "no_show"];
  if (col === "places")
    return [...new Set(rows.map((r) => r.places))].sort((a, b) => a - b).map(String);
  // Ticket types: their ids, in the order they first appear (the page labels them with the type names).
  if (col === "tickets")
    return [...new Set(rows.flatMap((r) => r.tickets.map((x) => x.ticket_type_id)))];
  const q = questionById(col, questions);
  if (!q) return [];
  if (q.type === "checkbox") return ["yes", "no", NO_ANSWER];
  const options = q.allow_other ? [...q.options, OTHER_ANSWER] : [...q.options];
  return [...options, NO_ANSWER];
}

const answered = (v: unknown) => v !== undefined && v !== null && v !== "";

/** Whether a row has this value in a "values" column. */
export function hasValue(
  a: AttendeeRow,
  col: ColumnId,
  value: string,
  questions: EventQuestion[],
): boolean {
  if (col === "status") return tableStatus(a) === value;
  if (col === "checked_in") return seated(a.status) && checkInOf(a) === value;
  if (col === "places") return String(a.places) === value;
  if (col === "tickets") return a.tickets.some((x) => x.ticket_type_id === value);
  const q = questionById(col, questions);
  if (!q) return false;
  const v = a.answers[q.id];
  if (value === NO_ANSWER) return !answered(v);
  if (q.type === "checkbox") return answered(v) && (value === "yes" ? v === true : v !== true);
  return answered(v) && matchesAnswer(a, q, value);
}

/** The cell text as shown (also what "contains" and the global search look at). */
export function cellText(
  a: AttendeeRow,
  col: ColumnId,
  questions: EventQuestion[],
  words: TableWords,
): string {
  switch (col) {
    case "name":
      return a.full_name ?? "";
    case "email":
      return a.email ?? "";
    case "phone":
      return a.phone ?? "";
    case "places":
      return String(a.places);
    case "tickets":
      return ticketsText(a);
    case "status":
      return tableStatus(a);
    case "checked_in":
      return checkInOf(a);
    case "registered_at":
      return words.date(a.registered_at);
  }
  const q = questionById(col, questions);
  return q ? answerText(a.answers[q.id], words) : "";
}

function matchesFilter(
  a: AttendeeRow,
  col: ColumnId,
  f: ColumnFilter,
  questions: EventQuestion[],
  words: TableWords,
) {
  if (f.kind === "values")
    return !f.values.length || f.values.some((v) => hasValue(a, col, v, questions));
  const text = f.text.trim().toLowerCase();
  return !text || cellText(a, col, questions, words).toLowerCase().includes(text);
}

/** Whether a filter narrows anything (an empty one is no filter). */
export const isActive = (f: ColumnFilter | undefined): f is ColumnFilter =>
  !!f && (f.kind === "values" ? f.values.length > 0 : f.text.trim().length > 0);

/** "2 × Adult, 1 × Child" */
export const ticketsText = (a: AttendeeRow) =>
  a.tickets.map((x) => `${x.quantity} × ${x.name}`).join(", ");

/** The global search: name, email, phone, the named people and every answer. */
export function matchesSearch(
  a: AttendeeRow,
  search: string,
  questions: EventQuestion[],
  words: TableWords,
) {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  const texts = [
    a.full_name,
    a.email,
    a.phone,
    ...a.people.map((p) => p.full_name),
    ...questions.map((x) => answerText(a.answers[x.id], words)),
  ];
  return texts.some((t) => (t ?? "").toLowerCase().includes(q));
}

const STATUS_ORDER: Record<TableStatus, number> = { registered: 0, waitlisted: 1, cancelled: 2 };
const CHECK_IN_ORDER: Record<CheckIn, number> = { yes: 0, no: 1, no_show: 2 };

function compare(
  a: AttendeeRow,
  b: AttendeeRow,
  col: ColumnId,
  questions: EventQuestion[],
  words: TableWords,
) {
  switch (col) {
    case "places":
      return a.places - b.places;
    case "registered_at":
      return Date.parse(a.registered_at) - Date.parse(b.registered_at);
    case "status":
      return STATUS_ORDER[tableStatus(a)] - STATUS_ORDER[tableStatus(b)];
    case "checked_in":
      return CHECK_IN_ORDER[checkInOf(a)] - CHECK_IN_ORDER[checkInOf(b)];
  }
  const x = cellText(a, col, questions, words),
    y = cellText(b, col, questions, words);
  const nx = Number(x),
    ny = Number(y);
  if (x && y && Number.isFinite(nx) && Number.isFinite(ny)) return nx - ny;
  return x.localeCompare(y, undefined, { sensitivity: "base" });
}

/** Search, column filters and sorting (stable: ties keep the database order). */
export function tableRows(
  rows: AttendeeRow[],
  questions: EventQuestion[],
  { search, filters, sort }: { search: string; filters: Filters; sort: Sort },
  words: TableWords,
) {
  const active = (Object.entries(filters) as [ColumnId, ColumnFilter | undefined][]).filter(
    (e): e is [ColumnId, ColumnFilter] => isActive(e[1]),
  );
  const shown = rows.filter(
    (a) =>
      matchesSearch(a, search, questions, words) &&
      active.every(([col, f]) => matchesFilter(a, col, f, questions, words)),
  );
  if (!sort) return shown;
  const dir = sort.dir === "asc" ? 1 : -1;
  // Empty cells (no answer, no phone…) stay last in both directions.
  const empty = (a: AttendeeRow) => !cellText(a, sort.column, questions, words);
  return shown
    .map((a, i) => ({ a, i, e: empty(a) }))
    .sort(
      (p, q) =>
        Number(p.e) - Number(q.e) ||
        dir * compare(p.a, q.a, sort.column, questions, words) ||
        p.i - q.i,
    )
    .map((x) => x.a);
}

/** The next sort after a header click: ascending, descending, then none. */
export function nextSort(sort: Sort, column: ColumnId): Sort {
  if (!sort || sort.column !== column) return { column, dir: "asc" };
  return sort.dir === "asc" ? { column, dir: "desc" } : null;
}

/** Every column in order: the base columns (Tickets only for events with ticket types), then one per question. */
export const allColumns = (questions: EventQuestion[], withTickets = false): ColumnId[] => [
  ...BASE_COLUMNS.filter((c) => withTickets || c !== "tickets"),
  ...questions.map((q) => questionColumn(q.id)),
];

/** The remembered hidden columns (per person and event); junk is ignored. Name always shows. */
export const columnsStorageKey = (userId: string, eventId: string) =>
  `dsvh-attendee-columns:${userId}:${eventId}`;
export function readHiddenColumns(raw: string | null, questions: EventQuestion[]): ColumnId[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const known = new Set<string>(allColumns(questions, true));
    return parsed.filter(
      (c): c is ColumnId => typeof c === "string" && c !== "name" && known.has(c),
    );
  } catch {
    return [];
  }
}

const CSV_HEADER: Record<Exclude<BaseColumn, "tickets"> | "type", string> = {
  name: "name",
  type: "type",
  email: "email",
  phone: "phone",
  places: "places",
  status: "status",
  checked_in: "checked_in",
  registered_at: "registered_at",
};

const csv = (lines: unknown[][]) =>
  `\uFEFF${lines.map((l) => l.map((v) => csvCell(v as string)).join(",")).join("\r\n")}\r\n`;

/**
 * The rows given (what the filters show, or the selection) as CSV with one column per question and, for events with
 * ticket types, one count column per type (UTF-8 with a BOM, CRLF line ends, every cell quoted and neutralised).
 * Answers use `words` for a tick box.
 */
export function attendeeRowsCsv(
  questions: EventQuestion[],
  rows: AttendeeRow[],
  words: { yes: string; no: string },
  ticketTypes: { id: string; name: string }[] = [],
) {
  const header = [
    CSV_HEADER.name,
    CSV_HEADER.type,
    CSV_HEADER.email,
    CSV_HEADER.phone,
    CSV_HEADER.places,
    CSV_HEADER.status,
    CSV_HEADER.checked_in,
    "arrived_places",
    CSV_HEADER.registered_at,
    "cancelled_at",
    ...ticketTypes.map((x) => `ticket: ${x.name}`),
    ...questions.map((q) => q.label),
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const r of rows)
    lines.push(
      [
        r.full_name,
        r.walk_in ? "walk_in" : r.kind,
        r.email,
        r.phone,
        r.places,
        r.status,
        r.status === "attended" ? (r.checked_in_at ?? "yes") : "",
        r.status === "attended" ? arrivedOf(r) : "",
        r.registered_at,
        r.cancelled_at ?? "",
        ...ticketTypes.map((x) => r.tickets.find((l) => l.ticket_type_id === x.id)?.quantity ?? 0),
        ...questions.map((q) => answerText(r.answers[q.id], words)),
      ]
        .map(csvCell)
        .join(","),
    );
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/**
 * One row per named person of the bookings given (events that collect names): who they are, their ticket, the booking
 * they belong to, whether they arrived and their per-person answers.
 */
export function attendeePeopleCsv(
  personQuestions: EventQuestion[],
  rows: AttendeeRow[],
  words: { yes: string; no: string },
) {
  const lines: unknown[][] = [
    [
      "name",
      "ticket",
      "booked_by",
      "email",
      "phone",
      "status",
      "arrived_at",
      ...personQuestions.map((q) => q.label),
    ],
  ];
  for (const r of rows)
    for (const p of r.people)
      lines.push([
        p.full_name,
        r.tickets.find((x) => x.ticket_type_id === p.ticket_type_id)?.name ?? "",
        r.full_name ?? "",
        r.email ?? "",
        r.phone ?? "",
        r.status,
        p.arrived_at ?? "",
        ...personQuestions.map((q) => answerText(p.answers[q.id], words)),
      ]);
  return csv(lines);
}
