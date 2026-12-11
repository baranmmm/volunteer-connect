import { describe, expect, it } from "vitest";
import {
  blankTicketType,
  bookingErrors,
  bookingPayload,
  formatPrice,
  hasBookingErrors,
  mapTicketTypeIds,
  parsePrice,
  syncPeople,
  ticketDraftErrors,
  ticketLinesText,
  toTicketTypeInput,
  type TicketOptions,
  type TicketType,
} from "@/lib/tickets";
import { ticketsText } from "@/lib/email/templates";
import type { EventQuestion } from "@/lib/event-questions";

const ADULT = "00000000-0000-4000-8000-0000000000a1";
const CHILD = "00000000-0000-4000-8000-0000000000c1";
const type = (id: string, name: string, extra: Partial<TicketType> = {}): TicketType => ({
  id,
  position: 0,
  name,
  description: null,
  price_pence: null,
  capacity: null,
  counts_toward_capacity: true,
  members_only: false,
  max_per_booking: 10,
  sales_start: null,
  sales_end: null,
  archived: false,
  spots_left: null,
  on_sale: true,
  ...extra,
});
const diet: EventQuestion = {
  id: "00000000-0000-4000-8000-0000000000d1",
  position: 0,
  type: "short_text",
  label: "Dietary needs",
  help: null,
  required: true,
  options: [],
  allow_other: false,
  per_person: true,
};
const options = (extra: Partial<TicketOptions> = {}): TicketOptions => ({
  collect_names: false,
  max_places: 4,
  types: [type(ADULT, "Adult", { price_pence: 1000 }), type(CHILD, "Child")],
  person_questions: [],
  ...extra,
});

describe("prices", () => {
  it("parses pounds to pence, empty or zero as free, rejects others", () => {
    expect(parsePrice("12.50")).toBe(1250);
    expect(parsePrice("£10")).toBe(1000);
    expect(parsePrice("3,5")).toBe(350);
    expect(parsePrice("")).toBeNull();
    expect(parsePrice("0")).toBeNull();
    expect(parsePrice("1.234")).toBeUndefined();
    expect(parsePrice("ten")).toBeUndefined();
  });
  it("formats pence or the free word", () => {
    expect(formatPrice(1000, "Free")).toBe("£10.00");
    expect(formatPrice(null, "Free")).toBe("Free");
  });
  it("writes ticket lines for the page and for emails", () => {
    const lines = [
      { ticket_type_id: ADULT, name: "Adult", price_pence: 1000, quantity: 2 },
      { ticket_type_id: CHILD, name: "Child", price_pence: null, quantity: 1 },
    ];
    expect(ticketLinesText(lines, "Free")).toBe("2 × Adult (£10.00), 1 × Child (Free)");
    expect(ticketsText(lines)).toBe("2 × Adult (£10.00), 1 × Child (Free)");
    expect(ticketsText(lines, "tr")).toContain("1 × Child (Ücretsiz)");
  });
});

describe("the organiser's editor", () => {
  it("checks names, prices, capacity against bookings and the sales window", () => {
    const ok = { ...blankTicketType(4), name: "Adult", price: "10" };
    expect(ticketDraftErrors([ok])).toEqual({});
    const dup = { ...ok, key: "dup" };
    expect(ticketDraftErrors([ok, dup])[dup.key]).toBe("tickets.errors.duplicate");
    const price = { ...ok, price: "abc" };
    expect(ticketDraftErrors([price])[price.key]).toBe("tickets.errors.price");
    const below = { ...ok, capacity: "2", booked: 3 };
    expect(ticketDraftErrors([below])[below.key]).toBe("tickets.errors.capacityBelowBooked");
    const window = { ...ok, sales_start: "2027-03-02T10:00", sales_end: "2027-03-01T10:00" };
    expect(ticketDraftErrors([window])[window.key]).toBe("tickets.errors.salesWindow");
    const gap = { ...ok, sales_start: "2027-03-28T01:30" };
    expect(ticketDraftErrors([gap])[gap.key]).toBe("tickets.errors.salesDate");
  });
  it("sends pence, numbers and London times as instants", () => {
    const input = toTicketTypeInput({
      ...blankTicketType(12),
      name: " Adult ",
      price: "7.5",
      capacity: "40",
      sales_end: "2027-07-01T18:00",
    });
    expect(input).toMatchObject({
      name: "Adult",
      price_pence: 750,
      capacity: 40,
      max_per_booking: 10,
      sales_start: null,
      sales_end: "2027-07-01T17:00:00.000Z",
    });
  });
});

describe("the booking form", () => {
  it("keeps one person per ticket, in type order, keeping typed names", () => {
    const types = options().types;
    const two = syncPeople([], types, { [ADULT]: 1, [CHILD]: 1 }, 1);
    expect(two.map((p) => p.ticket_type_id)).toEqual([ADULT, CHILD]);
    const named = two.map((p, i) => ({ ...p, name: `P${i}` }));
    const three = syncPeople(named, types, { [ADULT]: 2, [CHILD]: 1 }, 1);
    expect(three.map((p) => [p.ticket_type_id, p.name])).toEqual([
      [ADULT, "P0"],
      [ADULT, ""],
      [CHILD, "P1"],
    ]);
    expect(syncPeople([], [], {}, 3).map((p) => p.ticket_type_id)).toEqual([null, null, null]);
  });
  it("needs a ticket, at most the event's places, and names when they are collected", () => {
    const o = options({ collect_names: true, person_questions: [diet] });
    expect(bookingErrors(o, {}, []).tickets).toBe("tickets.errors.choose");
    expect(bookingErrors(o, { [ADULT]: 5 }, []).tickets).toBe("tickets.errors.tooMany");
    const people = syncPeople([], o.types, { [ADULT]: 1 }, 1);
    const e = bookingErrors(o, { [ADULT]: 1 }, people);
    expect(e.people[people[0]!.key]).toEqual({
      name: "tickets.errors.personName",
      answers: { [diet.id]: "eventQuestions.answerErrors.required" },
    });
    const filled = [{ ...people[0]!, name: "Ada", answers: { [diet.id]: { text: "None" } } }];
    expect(hasBookingErrors(bookingErrors(o, { [ADULT]: 1 }, filled))).toBe(false);
    expect(bookingPayload(o, { [ADULT]: 1, [CHILD]: 0 }, filled)).toEqual({
      tickets: { [ADULT]: 1 },
      people: [{ name: "Ada", ticket_type_id: ADULT, answers: { [diet.id]: "None" } }],
    });
  });
  it("sends nothing extra for an event without types or names", () => {
    expect(bookingPayload(null, {}, [])).toEqual({});
    const namesOnly = options({ types: [], collect_names: true });
    const people = syncPeople([], [], {}, 2).map((p, i) => ({ ...p, name: `N${i}` }));
    expect(bookingPayload(namesOnly, {}, people)).toEqual({
      people: [
        { name: "N0", ticket_type_id: null, answers: {} },
        { name: "N1", ticket_type_id: null, answers: {} },
      ],
    });
  });
});

describe("recurring series", () => {
  it("matches an edited type on another date by the name it had; new types stay new", () => {
    const source = [
      { id: "a1", name: "Adult" },
      { id: "c1", name: "Child" },
    ];
    const target = [
      { id: "c2", name: " child " },
      { id: "a2", name: "Adult" },
    ];
    expect(
      mapTicketTypeIds(source, target, [
        { id: "a1", name: "Grown-up" },
        { id: null, name: "Infant" },
        { id: "c1", name: "Child" },
        { id: "x", name: "Unknown" },
      ]),
    ).toEqual([
      { id: "a2", name: "Grown-up" },
      { id: null, name: "Infant" },
      { id: "c2", name: "Child" },
      { id: null, name: "Unknown" },
    ]);
  });
});
