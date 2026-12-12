import { z } from "zod";
import { questionSchema, type EventQuestion } from "./event-questions";
import { bookingPersonSchema, ticketLineSchema, ticketTypeSchema } from "./tickets";

/**
 * The attendees page (/events/$id/attendees): get_event_attendee_list (20261231090000). Organisers (a branch event's
 * Branch Managers, a region event's Regional Directors, NCs for national events) and the people a Branch Manager shared
 * the list with see it; CSV export and sharing stay with the organisers. The database decides who may read and check in.
 */
const status = z.enum(["registered", "waitlisted", "cancelled", "attended", "no_show"]);
export const attendeeRowSchema = z.object({
  registration_id: z.string().uuid(),
  kind: z.enum(["member", "guest"]),
  user_id: z.string().uuid().nullable(),
  full_name: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  places: z.number().int(),
  status,
  registered_at: z.string(),
  cancelled_at: z.string().nullable(),
  checked_in_at: z.string().nullable(),
  checked_in_by_name: z.string().nullable(),
  waitlist_position: z.number().int().nullable(),
  answers: z.record(z.string(), z.unknown()),
  /** Ticket lines and named people (20270106090000_ticket_types.sql); empty for events without them. */
  tickets: z.array(ticketLineSchema).default([]),
  people: z.array(bookingPersonSchema).default([]),
  /** Group check-in: how many of the places arrived (null until checked in). */
  arrived_places: z.number().int().nullable().default(null),
  /** Added at the door (20270108090000_walk_ins.sql): a guest, always checked in, counted apart from bookings. */
  walk_in: z.boolean().default(false),
});
export type AttendeeRow = z.infer<typeof attendeeRowSchema>;
export const attendeeListSchema = z.object({
  event_id: z.string().uuid(),
  access: z.enum(["organiser", "shared"]),
  can_share: z.boolean(),
  share_ends_at: z.string().nullable(),
  /** Check-in opens 2 hours before the start; no-shows wait for the start (20270105090000). */
  check_in_open: z.boolean(),
  event_started: z.boolean(),
  collect_names: z.boolean().default(false),
  ticket_types: z.array(ticketTypeSchema).default([]),
  questions: z.array(questionSchema),
  attendees: z.array(attendeeRowSchema),
});
export type AttendeeList = z.infer<typeof attendeeListSchema>;

export const seated = (s: AttendeeRow["status"]) =>
  s === "registered" || s === "attended" || s === "no_show";

/** "Other" as a filter value and summary row of a choice question. */
export const OTHER_ANSWER = "__other__";

/** The options an answer filter offers for a question (choices with "Other", yes/no); null for other types. */
export function filterOptions(q: EventQuestion): string[] | null {
  if (q.type === "single_choice" || q.type === "multiple_choice")
    return q.allow_other ? [...q.options, OTHER_ANSWER] : q.options;
  if (q.type === "checkbox") return ["yes", "no"];
  return null;
}

export function matchesAnswer(a: AttendeeRow, q: EventQuestion, value: string) {
  const v = a.answers[q.id];
  if (q.type === "checkbox") return value === "yes" ? v === true : v !== true;
  if (q.type === "single_choice")
    return value === OTHER_ANSWER ? !!v && typeof v === "object" && "other" in v : v === value;
  if (q.type === "multiple_choice") {
    const m = (v ?? {}) as { choices?: unknown; other?: unknown };
    return value === OTHER_ANSWER
      ? typeof m.other === "string" && !!m.other
      : Array.isArray(m.choices) && m.choices.includes(value);
  }
  return false;
}

export type QuestionSummary =
  | { kind: "counts"; counts: { value: string; count: number }[]; answered: number }
  | { kind: "answered"; answered: number };

/**
 * Per question, over the people holding a place (registered, attended, no-show): how many chose each option (and
 * "Other"), ticked the box, or answered at all. Counts are people, not places.
 */
export function questionSummary(q: EventQuestion, rows: AttendeeRow[]): QuestionSummary {
  const holders = rows.filter((a) => seated(a.status));
  const answered = holders.filter(
    (a) => a.answers[q.id] !== undefined && a.answers[q.id] !== null,
  ).length;
  const options = filterOptions(q);
  if (!options) return { kind: "answered", answered };
  return {
    kind: "counts",
    answered,
    counts: options.map((value) => ({
      value,
      count: holders.filter((a) => a.answers[q.id] !== undefined && matchesAnswer(a, q, value))
        .length,
    })),
  };
}

/** How many of a checked-in booking's places arrived (all of them for check-ins before group check-in). */
export const arrivedOf = (r: AttendeeRow) =>
  r.status === "attended" ? (r.arrived_places ?? r.places) : 0;
/** Checked in, but not every place has arrived yet ("3 of 4"). */
export const partlyArrived = (r: AttendeeRow) => r.status === "attended" && arrivedOf(r) < r.places;

/** Per ticket type, over the people holding a place: places booked and places arrived. */
export function ticketSummary(types: { id: string }[], rows: AttendeeRow[]) {
  return types.map((type) => {
    let booked = 0,
      arrived = 0;
    for (const r of rows) {
      if (!seated(r.status)) continue;
      const n = r.tickets.find((x) => x.ticket_type_id === type.id)?.quantity ?? 0;
      booked += n;
      if (r.status !== "attended" || !n) continue;
      // Named people tell exactly who arrived; otherwise a full check-in counts every ticket.
      if (r.people.length)
        arrived += r.people.filter((p) => p.ticket_type_id === type.id && p.arrived_at).length;
      else if (arrivedOf(r) >= r.places) arrived += n;
    }
    return { id: type.id, booked, arrived };
  });
}

export function attendeeCounts(rows: AttendeeRow[]) {
  let seats = 0,
    waitlisted = 0,
    checkedIn = 0,
    walkIns = 0;
  for (const r of rows) {
    // Walk-ins are counted on their own (places), not as booked or checked-in places.
    if (r.walk_in) {
      walkIns += r.places;
      continue;
    }
    if (seated(r.status)) seats += r.places;
    if (r.status === "attended") checkedIn += arrivedOf(r);
    if (r.status === "waitlisted") waitlisted += 1;
  }
  return { seats, waitlisted, checkedIn, walkIns };
}

export const shareSchema = z.object({
  user_id: z.string().uuid(),
  name: z.string().nullable(),
  role: z.enum(["volunteer", "trustee"]),
  granted_at: z.string(),
  granted_by_name: z.string().nullable(),
  ends_at: z.string().nullable(),
});
export type AttendeeShare = z.infer<typeof shareSchema>;
export const candidateSchema = z.object({
  id: z.string().uuid(),
  name: z.string().nullable(),
  role: z.enum(["volunteer", "trustee"]),
});
export const shareHistorySchema = z.object({
  user_id: z.string().uuid(),
  name: z.string().nullable(),
  granted_at: z.string(),
  granted_by_name: z.string().nullable(),
  revoked_at: z.string().nullable(),
  revoked_by_name: z.string().nullable(),
});

/**
 * Whether the Events list offers the attendee-list link: the caller is probably this event's organiser (a branch
 * event's Branch Manager, a Regional Director for region events, a National Coordinator for national events).
 * Convenience only: the page asks the database, which also lets in the people a Branch Manager shared the list with.
 */
export function offersAttendeeList(
  event: {
    scope: string;
    branch_id: string | null;
    status: string;
    registration_enabled: boolean;
    past_record: boolean;
  },
  roles: readonly string[],
  branchId: string | null | undefined,
) {
  if (event.status === "draft" || event.past_record || !event.registration_enabled) return false;
  if (event.scope === "branch")
    return roles.includes("branch_manager") && !!branchId && event.branch_id === branchId;
  if (event.scope === "region") return roles.includes("regional_director");
  return event.scope === "national" && roles.includes("national_coordinator");
}
