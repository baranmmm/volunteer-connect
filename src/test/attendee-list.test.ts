import { describe, expect, it } from "vitest";
import {
  attendeeCounts,
  offersAttendeeList,
  OTHER_ANSWER,
  questionSummary,
  type AttendeeRow,
} from "@/lib/attendee-list";
import type { EventQuestion } from "@/lib/event-questions";
import {
  NO_ANSWER,
  attendeeRowsCsv,
  filterValues,
  nextSort,
  questionColumn,
  readHiddenColumns,
  tableRows,
  type Filters,
  type Sort,
  type TableWords,
} from "@/lib/attendee-table";

const q = (
  n: number,
  type: EventQuestion["type"],
  extra: Partial<EventQuestion> = {},
): EventQuestion => ({
  id: `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`,
  per_person: false,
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

  const words: TableWords = { yes: "Yes", no: "No", date: (iso) => iso.slice(0, 10) };
  const names = (filters: Filters, search = "", sort: Sort = null) =>
    tableRows(all, questions, { search, filters, sort }, words).map((a) => a.full_name);
  const values = (id: string, v: string[]): Filters => ({
    [questionColumn(id)]: { kind: "values" as const, values: v },
  });

  it("table filters: status, check-in, choices (Other, No answer), tick boxes, contains, global search", () => {
    const registered: Filters = { status: { kind: "values", values: ["registered"] } };
    expect(names(registered)).toEqual(["Ada", "Bo"]);
    expect(names({ status: { kind: "values", values: ["waitlisted", "cancelled"] } })).toEqual([
      "Cy",
    ]);
    expect(names({ checked_in: { kind: "values", values: ["yes"] } })).toEqual(["Bo"]);
    expect(names({ checked_in: { kind: "values", values: ["no"] } })).toEqual(["Ada"]); // waitlist has no check-in
    expect(names(values(meal.id, [OTHER_ANSWER]))).toEqual(["Bo"]);
    expect(names(values(meal.id, ["Veg", OTHER_ANSWER]))).toEqual(["Ada", "Bo", "Cy"]);
    expect(names(values(sessions.id, ["PM"]))).toEqual(["Ada"]);
    expect(names(values(sessions.id, [NO_ANSWER]))).toEqual(["Bo", "Cy"]);
    expect(names(values(photos.id, ["no"]))).toEqual(["Bo"]);
    expect(names(values(photos.id, [NO_ANSWER]))).toEqual(["Cy"]);
    expect(names({ [questionColumn(org.id)]: { kind: "contains" as const, text: "CMD" } })).toEqual(
      ["Ada"],
    );
    expect(names({ places: { kind: "values", values: ["2"] } })).toEqual(["Bo"]);
    expect(names({ ...registered, ...values(meal.id, ["Veg"]) })).toEqual(["Ada"]);
    expect(names({}, "ADA@")).toEqual(["Ada"]);
    expect(names({}, "fish")).toEqual(["Bo"]); // any answer
    expect(names({ name: { kind: "contains", text: "" } })).toEqual(["Ada", "Bo", "Cy"]); // empty = no filter
    expect(filterValues(questionColumn(meal.id), questions, all)).toEqual([
      "Veg",
      "Any",
      OTHER_ANSWER,
      NO_ANSWER,
    ]);
    expect(filterValues("places", questions, all)).toEqual(["1", "2"]);
  });

  it("table sorting: every column, ascending then descending then none; ties keep the list order", () => {
    expect(names({}, "", { column: "name", dir: "desc" })).toEqual(["Cy", "Bo", "Ada"]);
    expect(names({}, "", { column: "places", dir: "desc" })).toEqual(["Bo", "Ada", "Cy"]);
    expect(names({}, "", { column: "status", dir: "desc" })).toEqual(["Cy", "Ada", "Bo"]);
    expect(names({}, "", { column: "checked_in", dir: "asc" })).toEqual(["Bo", "Ada", "Cy"]);
    expect(names({}, "", { column: questionColumn(meal.id), dir: "asc" })).toEqual([
      "Bo",
      "Ada",
      "Cy",
    ]);
    // Empty cells stay last both ways (Bo and Cy answered no organisation).
    expect(names({}, "", { column: questionColumn(org.id), dir: "desc" })).toEqual([
      "Ada",
      "Bo",
      "Cy",
    ]);
    expect(nextSort(null, "name")).toEqual({ column: "name", dir: "asc" });
    expect(nextSort({ column: "name", dir: "asc" }, "name")).toEqual({
      column: "name",
      dir: "desc",
    });
    expect(nextSort({ column: "name", dir: "desc" }, "name")).toBeNull();
    expect(nextSort({ column: "name", dir: "desc" }, "email")).toEqual({
      column: "email",
      dir: "asc",
    });
  });

  it("remembered columns ignore junk, unknown columns and Name", () => {
    expect(readHiddenColumns(null, questions)).toEqual([]);
    expect(readHiddenColumns("{", questions)).toEqual([]);
    expect(
      readHiddenColumns(
        JSON.stringify(["email", "name", "q:gone", questionColumn(org.id), 3]),
        questions,
      ),
    ).toEqual(["email", questionColumn(org.id)]);
  });

  it("exports the rows given with one column per question, neutralising formulas", () => {
    const csv = attendeeRowsCsv(questions, [ada, bo], { yes: "Yes", no: "No" });
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe(
      '"name","type","email","phone","places","status","checked_in","registered_at","cancelled_at","Meal","Sessions","Photos","Org"',
    );
    expect(lines[1]).toContain('"Veg","AM, PM","Yes","\'=cmd"');
    expect(lines[2]).toContain('"Fish","","No",""');
    expect(lines).toHaveLength(4); // header, two rows, final CRLF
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
