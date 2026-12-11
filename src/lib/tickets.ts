import { z } from "zod";
import { londonInput, londonToIso } from "@/lib/london-time";
import {
  answerErrors,
  answersPayload,
  answersSchema,
  answerValueSchema,
  questionsSchema,
  type AnswerDrafts,
  type EventQuestion,
} from "@/lib/event-questions";

/**
 * Ticket types (20270106090000_ticket_types.sql). The price is shown only (no online payment). The database stays the
 * real check (set_event_ticket_settings, registration_tickets_clean, registration_people_clean); these rules give the
 * forms their messages before anything is sent.
 */
export const MAX_TICKET_TYPES = 20;
export const TICKET_LIMITS = { name: 80, description: 300, person: 120 };

export const ticketTypeSchema = z.object({
  id: z.string().uuid(),
  position: z.number().int(),
  name: z.string(),
  description: z.string().nullable(),
  price_pence: z.number().int().nullable(),
  capacity: z.number().int().nullable(),
  counts_toward_capacity: z.boolean(),
  members_only: z.boolean(),
  max_per_booking: z.number().int(),
  sales_start: z.string().nullable(),
  sales_end: z.string().nullable(),
  archived: z.boolean(),
  /** Places held on this type (organisers only). */
  booked: z.number().int().optional(),
  spots_left: z.number().int().nullable(),
  on_sale: z.boolean(),
});
export type TicketType = z.infer<typeof ticketTypeSchema>;

/** get_event_ticket_settings / set_event_ticket_settings. */
export const ticketSettingsSchema = z.object({
  collect_names: z.boolean(),
  max_places: z.number().int(),
  types: z.array(ticketTypeSchema),
});
export type TicketSettings = z.infer<typeof ticketSettingsSchema>;

/** get_event_ticket_options / guest_event_ticket_options: what the booking form offers. */
export const ticketOptionsSchema = z.object({
  collect_names: z.boolean(),
  max_places: z.number().int(),
  types: z.array(ticketTypeSchema),
  person_questions: questionsSchema,
});
export type TicketOptions = z.infer<typeof ticketOptionsSchema>;

/** A booking's ticket line (registration_tickets_json). */
export const ticketLineSchema = z.object({
  ticket_type_id: z.string().uuid(),
  name: z.string(),
  price_pence: z.number().int().nullable(),
  quantity: z.number().int(),
});
export type TicketLine = z.infer<typeof ticketLineSchema>;

/** A named person of a booking (registration_people_json). */
export const bookingPersonSchema = z.object({
  id: z.string().uuid(),
  position: z.number().int(),
  full_name: z.string(),
  ticket_type_id: z.string().uuid().nullable(),
  answers: z.record(z.string(), answerValueSchema),
  arrived_at: z.string().nullable(),
});
export type BookingPerson = z.infer<typeof bookingPersonSchema>;

/** {ticket type id: quantity} as register_for_event / guest_register take it. */
export const ticketChoiceSchema = z.record(z.string().uuid(), z.number().int().min(0).max(10));
export type TicketChoice = z.infer<typeof ticketChoiceSchema>;
export const peopleInputSchema = z
  .array(
    z.object({
      name: z.string().trim().min(1).max(TICKET_LIMITS.person),
      ticket_type_id: z.string().uuid().nullable(),
      answers: answersSchema,
    }),
  )
  .max(10);
export type PeopleInput = z.infer<typeof peopleInputSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Prices

/** "£10.00", or the word for free. */
export function formatPrice(pence: number | null, freeWord: string, language = "en") {
  if (pence === null) return freeWord;
  return new Intl.NumberFormat(language.startsWith("tr") ? "tr-TR" : "en-GB", {
    style: "currency",
    currency: "GBP",
  }).format(pence / 100);
}

/** "12.50" → 1250; "" → null (free); undefined when it is not a price. */
export function parsePrice(text: string): number | null | undefined {
  const s = text.trim().replace(/^£/, "").replace(",", ".");
  if (s === "") return null;
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(s)) return undefined;
  const pence = Math.round(Number(s) * 100);
  return pence === 0 ? null : pence;
}

/** "2 × Adult (£10.00), 1 × Child (Free)" */
export function ticketLinesText(lines: TicketLine[], freeWord: string, language = "en") {
  return lines
    .map((l) => `${l.quantity} × ${l.name} (${formatPrice(l.price_pence, freeWord, language)})`)
    .join(", ");
}

// ---------------------------------------------------------------------------------------------------------------
// The organiser's editor

export type TicketTypeDraft = {
  key: string;
  id: string | null;
  name: string;
  description: string;
  /** Pounds as typed ("" = free). */
  price: string;
  /** "" = no own limit. */
  capacity: string;
  counts_toward_capacity: boolean;
  members_only: boolean;
  max_per_booking: number;
  /** London wall time (datetime-local), "" = none. */
  sales_start: string;
  sales_end: string;
  /** Places already booked (a capacity cannot go below it). */
  booked: number;
};

let counter = 0;
const newKey = () => `t${Date.now().toString(36)}${(counter++).toString(36)}`;

export function draftFromTicketType(t: TicketType): TicketTypeDraft {
  return {
    key: newKey(),
    id: t.id,
    name: t.name,
    description: t.description ?? "",
    price: t.price_pence === null ? "" : (t.price_pence / 100).toFixed(2),
    capacity: t.capacity === null ? "" : String(t.capacity),
    counts_toward_capacity: t.counts_toward_capacity,
    members_only: t.members_only,
    max_per_booking: t.max_per_booking,
    sales_start: t.sales_start ? londonInput(t.sales_start) : "",
    sales_end: t.sales_end ? londonInput(t.sales_end) : "",
    booked: t.booked ?? 0,
  };
}

export function blankTicketType(maxPerBooking: number): TicketTypeDraft {
  return {
    key: newKey(),
    id: null,
    name: "",
    description: "",
    price: "",
    capacity: "",
    counts_toward_capacity: true,
    members_only: false,
    max_per_booking: Math.min(Math.max(maxPerBooking, 1), 10),
    sales_start: "",
    sales_end: "",
    booked: 0,
  };
}

function validLondon(value: string) {
  if (!value) return true;
  try {
    londonToIso(value);
    return true;
  } catch {
    return false;
  }
}

/** Editor errors by draft key (locale keys), or {} when the list can be saved. */
export function ticketDraftErrors(drafts: TicketTypeDraft[]): Record<string, string> {
  const errors: Record<string, string> = {};
  const names = new Set<string>();
  for (const d of drafts) {
    const name = d.name.trim();
    const cap = d.capacity.trim();
    if (!name) errors[d.key] = "tickets.errors.name";
    else if (name.length > TICKET_LIMITS.name) errors[d.key] = "tickets.errors.nameLong";
    else if (names.has(name.toLowerCase())) errors[d.key] = "tickets.errors.duplicate";
    else if (d.description.trim().length > TICKET_LIMITS.description)
      errors[d.key] = "tickets.errors.descriptionLong";
    else if (parsePrice(d.price) === undefined) errors[d.key] = "tickets.errors.price";
    else if (cap && (!/^\d{1,6}$/.test(cap) || Number(cap) < 1 || Number(cap) > 100000))
      errors[d.key] = "tickets.errors.capacity";
    else if (cap && Number(cap) < d.booked) errors[d.key] = "tickets.errors.capacityBelowBooked";
    else if (!validLondon(d.sales_start) || !validLondon(d.sales_end))
      errors[d.key] = "tickets.errors.salesDate";
    else if (d.sales_start && d.sales_end && d.sales_start >= d.sales_end)
      errors[d.key] = "tickets.errors.salesWindow";
    names.add(name.toLowerCase());
  }
  return errors;
}

export type TicketTypeInput = {
  id: string | null;
  name: string;
  description: string;
  price_pence: number | null;
  capacity: number | null;
  counts_toward_capacity: boolean;
  members_only: boolean;
  max_per_booking: number;
  sales_start: string | null;
  sales_end: string | null;
};
export const ticketTypeInputSchema = z.object({
  id: z.string().uuid().nullable(),
  name: z.string().trim().min(1).max(TICKET_LIMITS.name),
  description: z.string().trim().max(TICKET_LIMITS.description),
  price_pence: z.number().int().min(1).max(10_000_000).nullable(),
  capacity: z.number().int().min(1).max(100_000).nullable(),
  counts_toward_capacity: z.boolean(),
  members_only: z.boolean(),
  max_per_booking: z.number().int().min(1).max(10),
  sales_start: z.string().datetime({ offset: true }).nullable(),
  sales_end: z.string().datetime({ offset: true }).nullable(),
});

/**
 * Recurring series: every event has its own ticket type ids, so a type edited on one event is found on another by the
 * name it had on the event it was loaded from; a new type is new everywhere, and types left out are removed (archived
 * where booked).
 */
export function mapTicketTypeIds<T extends { id: string | null }>(
  source: { id: string; name: string }[],
  target: { id: string; name: string }[],
  next: T[],
): T[] {
  const used = new Set<string>();
  const key = (name: string) => name.trim().toLowerCase();
  return next.map((item) => {
    const was = item.id ? source.find((s) => s.id === item.id) : undefined;
    const match = was && target.find((x) => !used.has(x.id) && key(x.name) === key(was.name));
    if (match) used.add(match.id);
    return { ...item, id: match ? match.id : null };
  });
}

export function toTicketTypeInput(d: TicketTypeDraft): TicketTypeInput {
  return {
    id: d.id,
    name: d.name.trim(),
    description: d.description.trim(),
    price_pence: parsePrice(d.price) ?? null,
    capacity: d.capacity.trim() ? Number(d.capacity.trim()) : null,
    counts_toward_capacity: d.counts_toward_capacity,
    members_only: d.members_only,
    max_per_booking: d.max_per_booking,
    sales_start: d.sales_start ? londonToIso(d.sales_start) : null,
    sales_end: d.sales_end ? londonToIso(d.sales_end) : null,
  };
}

export function sameTicketSettings(
  a: { collectNames: boolean; types: TicketTypeDraft[] },
  b: { collectNames: boolean; types: TicketTypeDraft[] },
) {
  return (
    a.collectNames === b.collectNames &&
    JSON.stringify(a.types.map(toTicketTypeInput)) ===
      JSON.stringify(b.types.map(toTicketTypeInput))
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The booking form

/** A person being named in the booking form. */
export type PersonDraft = {
  key: string;
  name: string;
  ticket_type_id: string | null;
  answers: AnswerDrafts;
};

/** Total places of a ticket choice. */
export const ticketCount = (choice: TicketChoice) =>
  Object.values(choice).reduce((sum, n) => sum + n, 0);

/** Types on offer that can be chosen now (on sale and with places left on the type). */
export function bookable(t: TicketType) {
  return t.on_sale && (t.spots_left === null || t.spots_left > 0);
}

/**
 * One person per place, in the order of the types (a type's people keep their names when other quantities change).
 * Without ticket types, `places` people with no type.
 */
export function syncPeople(
  people: PersonDraft[],
  types: TicketType[],
  choice: TicketChoice,
  places: number,
): PersonDraft[] {
  const slots: (string | null)[] = types.length
    ? types.flatMap((t) => Array.from({ length: choice[t.id] ?? 0 }, () => t.id))
    : Array.from({ length: places }, () => null);
  const pool = [...people];
  return slots.map((typeId) => {
    const i = pool.findIndex((p) => p.ticket_type_id === typeId);
    if (i >= 0) return pool.splice(i, 1)[0]!;
    return { key: newKey(), name: "", ticket_type_id: typeId, answers: {} };
  });
}

/** Booking form errors: `tickets` (a locale key) and per person `name` / question errors by person key. */
export function bookingErrors(
  options: TicketOptions | null,
  choice: TicketChoice,
  people: PersonDraft[],
): {
  tickets?: string;
  people: Record<string, { name?: string; answers: Record<string, string> }>;
} {
  const out: ReturnType<typeof bookingErrors> = { people: {} };
  if (!options) return out;
  if (options.types.length) {
    const total = ticketCount(choice);
    if (total === 0) out.tickets = "tickets.errors.choose";
    else if (total > options.max_places) out.tickets = "tickets.errors.tooMany";
  }
  if (options.collect_names) {
    for (const p of people) {
      const name = p.name.trim();
      const answers = answerErrors(options.person_questions, p.answers);
      const nameError = !name
        ? "tickets.errors.personName"
        : name.length > TICKET_LIMITS.person
          ? "tickets.errors.personNameLong"
          : undefined;
      if (nameError || Object.keys(answers).length)
        out.people[p.key] = { ...(nameError ? { name: nameError } : {}), answers };
    }
  }
  return out;
}

export const hasBookingErrors = (e: ReturnType<typeof bookingErrors>) =>
  !!e.tickets || Object.keys(e.people).length > 0;

/** What register_for_event / guest_register take: tickets (only with types) and people (only when names are asked). */
export function bookingPayload(
  options: TicketOptions | null,
  choice: TicketChoice,
  people: PersonDraft[],
): { tickets?: TicketChoice; people?: PeopleInput } {
  if (!options) return {};
  const tickets = options.types.length
    ? Object.fromEntries(Object.entries(choice).filter(([, n]) => n > 0))
    : undefined;
  const named = options.collect_names
    ? people.map((p) => ({
        name: p.name.trim(),
        ticket_type_id: p.ticket_type_id,
        answers: answersPayload(options.person_questions, p.answers),
      }))
    : undefined;
  return { ...(tickets ? { tickets } : {}), ...(named ? { people: named } : {}) };
}

/** The questions asked once per booking (per-person questions are asked for each person, or not at all). */
export const bookingQuestions = (questions: EventQuestion[]) =>
  questions.filter((q) => !q.per_person);
