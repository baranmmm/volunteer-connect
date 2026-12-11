import { describe, expect, it } from "vitest";
import {
  attendeeCounts,
  attendeeListCsv,
  filterAttendees,
  offersAttendeeList,
  OTHER_ANSWER,
  questionSummary,
  type AttendeeRow,
} from "@/lib/attendee-list";
import type { EventQuestion } from "@/lib/event-questions";

const q = (
  n: number,
  type: EventQuestion["type"],
  extra: Partial<EventQuestion> = {},
): EventQuestion => ({
  id: `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`,
  position: n,
  type,
  label: `Q${n}`,
  help: null,
  required: false,
  options: [],
  allow_other: false,
  ...extra,
});
const meal = q(1, "single_choice", { label: "Meal", options: ["Veg", "Any"], allow_other: true });
const sessions = q(2, "multiple_choice", { label: "Sessions", options: ["AM", "PM"] });
const photos = q(3, "checkbox", { label: "Photos" });
const org = q(4, "short_text", { label: "Org" });
const questions = [meal, sessions, photos, org];

let n = 0;
const row = (over: Partial<AttendeeRow>): AttendeeRow => ({
  registration_id: `10000000-0000-4000-8000-0000000000${String(++n).padStart(2, "0")}`,
  kind: "member",
  user_id: null,
  full_name: "Name",
  email: null,
  phone: null,
  places: 1,
  status: "registered",
  registered_at: "2026-12-01T10:00:00Z",
  cancelled_at: null,
  checked_in_at: null,
  checked_in_by_name: null,
  waitlist_position: null,
  answers: {},
  ...over,
});
const ada = row({
  full_name: "Ada",
  email: "ada@example.org",
  answers: {
    [meal.id]: "Veg",
    [sessions.id]: { choices: ["AM", "PM"], other: null },
    [photos.id]: true,
    [org.id]: "=cmd",
  },
});
const bo = row({
  full_name: "Bo",
  kind: "guest",
  places: 2,
  status: "attended",
  answers: { [meal.id]: { other: "Fish" }, [photos.id]: false },
});
const cy = row({ full_name: "Cy", status: "waitlisted", answers: { [meal.id]: "Veg" } });
const all = [ada, bo, cy];

describe("attendee list", () => {
  it("summarises answers over the people holding a place (not the waitlist)", () => {
    expect(questionSummary(meal, all)).toEqual({
      kind: "counts",
      answered: 2,
      counts: [
        { value: "Veg", count: 1 },
        { value: "Any", count: 0 },
        { value: OTHER_ANSWER, count: 1 },
      ],
    });
    expect(questionSummary(photos, all)).toMatchObject({
      counts: [
        { value: "yes", count: 1 },
        { value: "no", count: 1 },
      ],
    });
    expect(questionSummary(org, all)).toEqual({ kind: "answered", answered: 1 });
    expect(attendeeCounts(all)).toEqual({ seats: 3, waitlisted: 1, checkedIn: 2 });
  });

  it("filters by status, search and answer together", () => {
    const base = { search: "", status: "active" as const, answer: null };
    expect(filterAttendees(all, questions, base).map((a) => a.full_name)).toEqual(["Ada", "Bo"]);
    expect(
      filterAttendees(all, questions, { ...base, search: "ADA@" }).map((a) => a.full_name),
    ).toEqual(["Ada"]);
    expect(
      filterAttendees(all, questions, {
        ...base,
        answer: { questionId: meal.id, value: OTHER_ANSWER },
      }).map((a) => a.full_name),
    ).toEqual(["Bo"]);
    expect(
      filterAttendees(all, questions, {
        ...base,
        answer: { questionId: sessions.id, value: "PM" },
      }).map((a) => a.full_name),
    ).toEqual(["Ada"]);
    expect(
      filterAttendees(all, questions, {
        ...base,
        status: "waitlisted",
        answer: { questionId: meal.id, value: "Veg" },
      }).map((a) => a.full_name),
    ).toEqual(["Cy"]);
  });

  it("exports one column per question, neutralising formulas", () => {
    const csv = attendeeListCsv({ questions, attendees: [ada, bo] }, { yes: "Yes", no: "No" });
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe(
      '"name","type","email","phone","places","status","checked_in","registered_at","Meal","Sessions","Photos","Org"',
    );
    expect(lines[1]).toContain('"Veg","AM, PM","Yes","\'=cmd"');
    expect(lines[2]).toContain('"Fish","","No",""');
  });

  it("offers the list link to the likely organiser only", () => {
    const e = {
      scope: "branch",
      branch_id: "b1",
      status: "published",
      registration_enabled: true,
      past_record: false,
    };
    expect(offersAttendeeList(e, ["branch_manager"], "b1")).toBe(true);
    expect(offersAttendeeList(e, ["branch_manager"], "b2")).toBe(false);
    expect(offersAttendeeList(e, ["regional_director"], null)).toBe(false);
    expect(
      offersAttendeeList({ ...e, scope: "region", branch_id: null }, ["regional_director"], null),
    ).toBe(true);
    expect(
      offersAttendeeList(
        { ...e, scope: "national", branch_id: null },
        ["national_coordinator"],
        null,
      ),
    ).toBe(true);
    expect(offersAttendeeList({ ...e, status: "draft" }, ["branch_manager"], "b1")).toBe(false);
  });
});
