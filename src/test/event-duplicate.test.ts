import { describe, expect, it } from "vitest";
import { eventCopy, isDuplicable, offersDuplicate } from "@/lib/event-duplicate";
import type { EventQuestion } from "@/lib/event-questions";
import type { HubEvent } from "@/lib/event-rules";
import type { TicketType } from "@/lib/tickets";

const BRANCH = "00000000-0000-4000-8000-0000000000b1",
  REGION = "00000000-0000-4000-8000-0000000000c1";
const event = {
  id: "00000000-0000-4000-8000-000000000001",
  title: "Dialogue dinner",
  category: "dinner",
  past_record: false,
  scope: "branch",
  branch_id: BRANCH,
  region_id: REGION,
} as HubEvent;
const question: EventQuestion = {
  id: "00000000-0000-4000-8000-0000000000d1",
  position: 0,
  type: "single_choice",
  label: "Diet",
  help: null,
  required: true,
  options: ["None", "Vegan"],
  allow_other: true,
  per_person: true,
};
const ticket: TicketType = {
  id: "00000000-0000-4000-8000-0000000000e1",
  position: 0,
  name: "Adult",
  description: null,
  price_pence: 1250,
  capacity: 40,
  counts_toward_capacity: true,
  members_only: false,
  max_per_booking: 4,
  sales_start: "2026-01-01T10:00:00Z",
  sales_end: "2026-01-05T10:00:00Z",
  archived: false,
  booked: 12,
  spots_left: 28,
  on_sale: true,
};

describe("eventCopy", () => {
  it("copies questions and ticket types as new ones: no ids, sales dates, bookings or archived types", () => {
    const copy = eventCopy(
      event,
      [question],
      {
        collect_names: true,
        max_places: 4,
        types: [ticket, { ...ticket, name: "Old", archived: true }],
      },
      { file: null, failed: false },
    );
    expect(copy.collectNames).toBe(true);
    expect(copy.questions).toEqual([
      expect.objectContaining({
        id: null,
        type: "single_choice",
        label: "Diet",
        required: true,
        options: "None\nVegan",
        allow_other: true,
        per_person: true,
      }),
    ]);
    expect(copy.ticketTypes).toEqual([
      expect.objectContaining({
        id: null,
        name: "Adult",
        price: "12.50",
        capacity: "40",
        max_per_booking: 4,
        sales_start: "",
        sales_end: "",
        booked: 0,
      }),
    ]);
  });
});

describe("who is offered Duplicate", () => {
  const branch = { scope: "branch" as const, branch_id: BRANCH, region_id: REGION };
  it("the managers of the event's own branch, region or national scope", () => {
    expect(offersDuplicate(event, true, [branch])).toBe(true);
    expect(offersDuplicate(event, false, [branch])).toBe(false);
    expect(offersDuplicate(event, true, [])).toBe(false);
    expect(offersDuplicate({ ...event, branch_id: REGION }, true, [branch])).toBe(false);
    expect(offersDuplicate({ ...event, scope: "region", branch_id: null }, true, [branch])).toBe(
      false,
    );
    expect(
      offersDuplicate({ ...event, scope: "region", branch_id: null }, true, [
        { scope: "region", branch_id: null, region_id: REGION },
      ]),
    ).toBe(true);
    expect(
      offersDuplicate({ ...event, scope: "national", branch_id: null, region_id: null }, true, [
        branch,
      ]),
    ).toBe(false);
  });
  it("never meetings or past-event records", () => {
    expect(isDuplicable({ category: "meeting", past_record: false })).toBe(false);
    expect(isDuplicable({ category: "dinner", past_record: true })).toBe(false);
  });
});
