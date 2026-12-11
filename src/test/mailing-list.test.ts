import { describe, expect, it } from "vitest";
import {
  answerText,
  cleanFilter,
  contactsCsv,
  filterConditionCount,
  type MailingContact,
} from "@/lib/mailing-list";
import { mailingFilterSchema } from "@/lib/mailing-list.functions";
import { NAV_ITEMS, navItemsFor } from "@/components/app/nav";
import en from "@/locales/en.json";
import tr from "@/locales/tr.json";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("mailing list filters", () => {
  it("cleanFilter drops empty values and keeps the rest", () => {
    expect(
      cleanFilter({
        tags_any: [],
        tags_none: [A, A],
        sources: ["landing"],
        joined_after: "",
        joined_before: "2027-01-31",
        attended_since: "not a date",
        min_attended: 0,
        branches_any: [B],
        answers: [
          { question_id: A, contains: "  vegan " },
          { question_id: B, contains: "   " },
          { question_id: B, value: "" },
          { question_id: B, value: false },
        ],
      }),
    ).toEqual({
      tags_none: [A],
      sources: ["landing"],
      joined_before: "2027-01-31",
      branches_any: [B],
      answers: [
        { question_id: A, contains: "vegan" },
        { question_id: B, value: false },
      ],
    });
    expect(cleanFilter({})).toEqual({});
    // Ticket types: duplicates dropped, an empty list left out.
    const type = "00000000-0000-4000-8000-0000000000a1";
    expect(cleanFilter({ ticket_types: [type, type] })).toEqual({ ticket_types: [type] });
    expect(cleanFilter({ ticket_types: [] })).toEqual({});
    expect(filterConditionCount({ tags_any: [A], min_attended: 2, joined_after: "" })).toBe(2);
  });

  it("the server schema accepts a cleaned filter and refuses unknown keys", () => {
    const f = cleanFilter({
      tags_any: [A],
      min_attended: 3,
      answers: [{ question_id: B, value: "__other__" }],
    });
    expect(mailingFilterSchema.parse(f)).toEqual(f);
    expect(() => mailingFilterSchema.parse({ religion: ["x"] })).toThrow();
    expect(() =>
      mailingFilterSchema.parse({ answers: [{ question_id: A, value: "x", contains: "y" }] }),
    ).toThrow();
  });
});

describe("mailing list display and export", () => {
  it("answerText shows choices, an Other text and ticks", () => {
    expect(answerText({ choices: ["Halal", "Vegan"], other: " Nut-free " })).toBe(
      "Halal, Vegan, Nut-free",
    );
    expect(answerText(true, "Evet", "Hayır")).toBe("Evet");
    expect(answerText(false)).toBe("No");
    expect(answerText(12)).toBe("12");
    expect(answerText(null)).toBe("");
  });

  it("contactsCsv has a BOM, CRLF lines and neutralised formulas", () => {
    const row: MailingContact = {
      id: A,
      email: "a@example.org",
      full_name: "=HYPERLINK(1)",
      source: "event_registration",
      joined_at: "2027-01-02T10:00:00Z",
      registered: 3,
      attended: 2,
      last_attended: "2027-02-01T18:00:00Z",
      branches: [
        { id: A, name: "Medway" },
        { id: B, name: "Brighton" },
      ],
      tags: [{ id: B, name: "Volunteer interest" }],
    };
    const csv = contactsCsv([row]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe(
      '"name","email","source","joined_at","registered","attended","last_attended","branches","tags"',
    );
    expect(lines[1]).toBe(
      `"'=HYPERLINK(1)","a@example.org","event_registration","2027-01-02","3","2","2027-02-01","Medway; Brighton","Volunteer interest"`,
    );
    expect(lines[2]).toBe("");
  });
});

describe("mailing list navigation and strings", () => {
  it("Branch Managers, Regional Directors and NCs see the Mailing list; others do not", () => {
    for (const role of ["branch_manager", "regional_director", "national_coordinator"] as const)
      expect(navItemsFor(role).map((i) => i.testId)).toContain("nav-mailing-list");
    for (const role of ["follower", "volunteer"] as const)
      expect(navItemsFor(role).map((i) => i.testId)).not.toContain("nav-mailing-list");
    expect(NAV_ITEMS.find((i) => i.to === "/mailing-list")?.labelKey).toBe(
      "navigation.mailingList",
    );
  });

  it("every mailing key exists in English and Turkish, and the 'any branch' option is gone", () => {
    const keys = (o: object, prefix = ""): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        v && typeof v === "object" ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
      );
    expect(keys(en.mailing).sort()).toEqual(keys(tr.mailing).sort());
    expect(keys(en.announce).sort()).toEqual(keys(tr.announce).sort());
    expect("allBranches" in en.subscribe).toBe(false);
    expect("allBranches" in tr.subscribe).toBe(false);
  });
});
