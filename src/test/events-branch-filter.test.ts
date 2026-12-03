import { describe, expect, it } from "vitest";
import type { EventsStructure } from "@/lib/browse-events";
import {
  ALL_BRANCHES,
  branchFilterParam,
  idsFromParam,
  paramFromIds,
  pickerRows,
  rowChecked,
  summarise,
  toggleRow,
} from "@/lib/events-branch-filter";

// The /events branch filter: URL value ↔ branch ids, the button's summary, and the searchable grouped list.
const S = "00000000-0000-4000-8000-0000000000a1";
const L = "00000000-0000-4000-8000-0000000000a2";
const b = (n: number, name: string, region: string) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  name,
  region_id: region,
  latitude: null,
  longitude: null,
});
const MEDWAY = b(1, "Medway", S);
const BRIGHTON = b(2, "Brighton", S);
const CANTERBURY = b(3, "Canterbury", S);
const CAMDEN = b(4, "Camden", L);
const STRUCTURE: EventsStructure = {
  regions: [
    { id: S, name: "South" },
    { id: L, name: "London" },
  ],
  branches: [MEDWAY, BRIGHTON, CANTERBURY, CAMDEN],
};

describe("URL value", () => {
  it("slugs ↔ ids; all, empty and unknown slugs mean all branches", () => {
    expect(idsFromParam("medway,camden", STRUCTURE.branches)).toEqual([MEDWAY.id, CAMDEN.id]);
    expect(idsFromParam(" Medway , nowhere", STRUCTURE.branches)).toEqual([MEDWAY.id]);
    for (const v of [undefined, "", ALL_BRANCHES, "nowhere"])
      expect(idsFromParam(v, STRUCTURE.branches)).toBeNull();
    expect(paramFromIds([MEDWAY.id, BRIGHTON.id], STRUCTURE.branches)).toBe("brighton,medway");
    expect(paramFromIds([], STRUCTURE.branches)).toBeUndefined();
    expect(branchFilterParam({ branches: "medway" })).toBe("medway");
    expect(branchFilterParam({ branches: ALL_BRANCHES })).toBeUndefined();
    expect(branchFilterParam({})).toBeUndefined();
  });
});

describe("summary", () => {
  it("All branches, one branch, first +N, a whole region", () => {
    expect(summarise([], STRUCTURE)).toEqual({ kind: "all" });
    expect(
      summarise(
        STRUCTURE.branches.map((x) => x.id),
        STRUCTURE,
      ),
    ).toEqual({ kind: "all" });
    expect(summarise([MEDWAY.id], STRUCTURE)).toEqual({
      kind: "branches",
      first: "Medway",
      more: 0,
    });
    expect(summarise([MEDWAY.id, CAMDEN.id, BRIGHTON.id], STRUCTURE)).toEqual({
      kind: "branches",
      first: "Brighton",
      more: 2,
    });
    expect(summarise([MEDWAY.id, BRIGHTON.id, CANTERBURY.id], STRUCTURE)).toEqual({
      kind: "region",
      name: "South",
    });
    // A one-branch region reads as the branch.
    expect(summarise([CAMDEN.id], STRUCTURE)).toEqual({
      kind: "branches",
      first: "Camden",
      more: 0,
    });
  });
});

describe("list", () => {
  it("All branches, then regions by name with All of <region> before their branches", () => {
    const { rows } = pickerRows(STRUCTURE, "");
    expect(
      rows.map((r) =>
        r.kind === "all" ? "all" : r.kind === "region" ? `region:${r.name}` : r.name,
      ),
    ).toEqual([
      "all",
      "region:London",
      "Camden",
      "region:South",
      "Brighton",
      "Canterbury",
      "Medway",
    ]);
  });
  it("the search filters branch names as you type; a region name keeps its group", () => {
    const names = (q: string) =>
      pickerRows(STRUCTURE, q).rows.map((r) => (r.kind === "branch" ? r.name : r.kind));
    expect(names("Med")).toEqual(["Medway"]);
    expect(names("ca")).toEqual(["Camden", "Canterbury"]);
    expect(names("south")).toEqual(["region", "Brighton", "Canterbury", "Medway"]);
    expect(names("zzz")).toEqual([]);
  });
  it("ticks: a branch, All of <region> (all on, then all off), All branches clears", () => {
    const { rows } = pickerRows(STRUCTURE, "");
    const south = rows.find((r) => r.kind === "region" && r.name === "South")!;
    const medway = rows.find((r) => r.kind === "branch" && r.name === "Medway")!;
    let sel = toggleRow(new Set(), medway);
    expect([...sel]).toEqual([MEDWAY.id]);
    expect(rowChecked(sel, south)).toBe(false);
    sel = toggleRow(sel, south);
    expect(sel.size).toBe(3);
    expect(rowChecked(sel, south)).toBe(true);
    sel = toggleRow(sel, south);
    expect(sel.size).toBe(0);
    expect(rowChecked(sel, rows[0]!)).toBe(true);
    expect(toggleRow(new Set([MEDWAY.id]), rows[0]!).size).toBe(0);
  });
});
