import type { Json } from "@/integrations/supabase/types";
import { csvCell } from "./attendees";

// Mailing list shapes (20270101090000_mailing_list.sql, 20270101090100_mailing_list_full_control.sql) and the pure
// helpers of the Mailing list page: filter clean-up, answer text and the CSV export.

export const MAILING_SOURCES = ["landing", "event_registration", "member_registration"] as const;
export type MailingSource = (typeof MAILING_SOURCES)[number];

export type AnswerCondition =
  | { question_id: string; value: string | number | boolean }
  | { question_id: string; contains: string };

/** A segment filter: every key is optional and every condition must match (an empty filter = the whole list). */
export type MailingFilter = {
  tags_any?: string[] | undefined;
  tags_none?: string[] | undefined;
  sources?: MailingSource[] | undefined;
  joined_after?: string | undefined;
  joined_before?: string | undefined;
  attended_events?: string[] | undefined;
  registered_events?: string[] | undefined;
  min_attended?: number | undefined;
  attended_since?: string | undefined;
  branches_any?: string[] | undefined;
  answers?: AnswerCondition[] | undefined;
  /** Booked any of these ticket types (20270106090000_ticket_types.sql). */
  ticket_types?: string[] | undefined;
};

export type MailingRef = { id: string; name: string };
export type MailingContact = {
  id: string;
  email: string;
  full_name: string | null;
  source: MailingSource;
  joined_at: string | null;
  registered: number;
  attended: number;
  last_attended: string | null;
  branches: MailingRef[];
  tags: MailingRef[];
};
export type MailingContactAnswer = {
  question_id: string;
  label: string;
  type: string;
  value: Json;
};
export type MailingContactDetail = MailingContact & {
  events: {
    event_id: string;
    title: string;
    starts_at: string | null;
    branch: string | null;
    attended: boolean;
    answers: MailingContactAnswer[];
  }[];
  tag_history: { tag_id: string; name: string; added_at: string; added_by: string | null }[];
};
export type MailingTag = MailingRef & { contacts?: number };
export type MailingSegment = {
  id: string;
  name: string;
  filter: MailingFilter;
  contacts: number;
  updated_at?: string;
  updated_by?: string | null;
};
export type MailingCount = { branch_id: string; branch: string; contacts: number };
export type SegmentSendResult = {
  recipients: number;
  already: number;
  days: number;
  last_day: string | null;
  before_start: boolean;
  announcement_id?: string;
};

/** The filter without empty values (what the database keeps too), so "no conditions" is `{}`. */
export function cleanFilter(f: MailingFilter): MailingFilter {
  const out: MailingFilter = {};
  for (const key of [
    "tags_any",
    "tags_none",
    "sources",
    "attended_events",
    "registered_events",
    "branches_any",
    "ticket_types",
  ] as const) {
    const list = f[key];
    if (list && list.length) (out as Record<string, unknown>)[key] = [...new Set(list as string[])];
  }
  for (const key of ["joined_after", "joined_before", "attended_since"] as const) {
    const value = f[key];
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) out[key] = value;
  }
  if (f.min_attended && Number.isInteger(f.min_attended) && f.min_attended >= 1)
    out.min_attended = Math.min(f.min_attended, 1000);
  const answers = (f.answers ?? []).filter((a) =>
    "contains" in a ? a.contains.trim() !== "" : a.value !== "",
  );
  if (answers.length)
    out.answers = answers
      .slice(0, 10)
      .map((a) =>
        "contains" in a
          ? { question_id: a.question_id, contains: a.contains.trim() }
          : { question_id: a.question_id, value: a.value },
      );
  return out;
}

/** How many conditions a filter has (shown on the filter button). */
export const filterConditionCount = (f: MailingFilter) => Object.keys(cleanFilter(f)).length;

/** An answer as text: options joined, an "Other" text after them, yes/no for a tick. */
export function answerText(value: unknown, yes = "Yes", no = "No"): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? yes : no;
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map((v) => answerText(v, yes, no)).join(", ");
  if (typeof value === "object") {
    const v = value as { choices?: unknown; other?: unknown };
    const parts = Array.isArray(v.choices) ? v.choices.map(String) : [];
    if (typeof v.other === "string" && v.other.trim()) parts.push(v.other.trim());
    return parts.join(", ");
  }
  return "";
}

const CSV_HEADER = [
  "name",
  "email",
  "source",
  "joined_at",
  "registered",
  "attended",
  "last_attended",
  "branches",
  "tags",
];
/** The contacts as CSV (UTF-8 with a BOM, CRLF), the dates as ISO dates. */
export function contactsCsv(rows: MailingContact[]) {
  const day = (v: string | null) => (v ? v.slice(0, 10) : "");
  const lines = [CSV_HEADER.map(csvCell).join(",")];
  for (const c of rows)
    lines.push(
      [
        c.full_name ?? "",
        c.email,
        c.source,
        day(c.joined_at),
        c.registered,
        c.attended,
        day(c.last_attended),
        c.branches.map((b) => b.name).join("; "),
        c.tags.map((t) => t.name).join("; "),
      ]
        .map(csvCell)
        .join(","),
    );
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
