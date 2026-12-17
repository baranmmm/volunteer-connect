import { describe, expect, it } from "vitest";
import type { HubEvent } from "@/lib/event-rules";
import {
  branchMatcher,
  managedGroups,
  memberBrowseLists,
  toBrowseEvent,
  type BrowseEvent,
  type EventsStructure,
} from "@/lib/browse-events";

// Signed-in /events: members-only events in the public page's shape, and the lists (who sees what, branch chips).
const NOW = new Date("2026-12-03T12:00:00Z");
const MEDWAY = "00000000-0000-4000-8000-0000000000b1";
const BRIGHTON = "00000000-0000-4000-8000-0000000000b2";
const SOUTH = "00000000-0000-4000-8000-0000000000a1";
const NORTH = "00000000-0000-4000-8000-0000000000a2";
const STRUCTURE: EventsStructure = {
  regions: [
    { id: SOUTH, name: "South" },
    { id: NORTH, name: "North" },
  ],
  branches: [
    { id: MEDWAY, name: "Medway", region_id: SOUTH, latitude: 51.38, longitude: 0.52 },
    { id: BRIGHTON, name: "Brighton", region_id: NORTH, latitude: null, longitude: null },
  ],
};

let n = 0;
function row(over: Partial<HubEvent> = {}): HubEvent {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    title: `Members ${n}`,
    description: "",
    location: " Hall ",
    organizer: "Dialogue Society",
    category: "dinner",
    collect_names: false,
    start_at: "2026-12-10T18:00:00Z",
    end_at: "2026-12-10T20:00:00Z",
    capacity: null,
    registration_enabled: true,
    reminders_enabled: true,
    thank_you_email_enabled: true,
    no_show_email_enabled: true,
    is_external: false,
    location_tba: false,
    max_places: 1,
    ics_sequence: 0,
    past_record: false,
    postcode: null,
    latitude: null,
    longitude: null,
    located_at: null,
    audience: "members",
    scope: "branch",
    branch_id: MEDWAY,
    region_id: SOUTH,
    status: "published",
    created_by: null,
    created_at: "",
    updated_at: "",
    deleted_at: null,
    deleted_by: null,
    all_day: false,
    start_date: null,
    end_date: null,
    location_type: "in_person",
    online_url: null,
    series_id: null,
    recurrence_key: null,
    series_exception: false,
    series_template: false,
    deleted_with_series: false,
    media: [],
    ...over,
  };
}
const pub = (over: Partial<BrowseEvent> = {}): BrowseEvent => {
  // A public event (as get_public_events returns it): no members-only marks.
  const {
    members_only: _m,
    registration_hidden: _r,
    ...r
  } = toBrowseEvent(row(over as Partial<HubEvent>), STRUCTURE)!;
  return { ...r, ...over };
};
const lists = (o: Partial<Parameters<typeof memberBrowseLists>[0]>) =>
  memberBrowseLists({
    members: [],
    publicUpcoming: [],
    publicPast: [],
    structure: STRUCTURE,
    followed: null,
    branch: undefined,
    now: NOW,
    ...o,
  });
const ids = (xs: BrowseEvent[]) => xs.map((x) => x.id);

describe("toBrowseEvent", () => {
  it("keeps public fields only, names from the structure, and marks the event members-only", () => {
    const e = toBrowseEvent(row({ online_url: "https://secret.example" }), STRUCTURE)!;
    expect(e).toMatchObject({
      branch: "Medway",
      region: "South",
      location: "Hall",
      is_online: false,
      organizer: null,
      has_image: false,
      members_only: true,
      registration_hidden: true,
      map: { latitude: 51.38, longitude: 0.52, precision: "branch" },
    });
    expect(JSON.stringify(e)).not.toContain("secret");
  });
  it("draws the venue when located, nothing for online events; skips unscheduled events", () => {
    expect(toBrowseEvent(row({ latitude: 51.4, longitude: 0.6 }), STRUCTURE)!.map).toEqual({
      latitude: 51.4,
      longitude: 0.6,
      precision: "venue",
    });
    const online = toBrowseEvent(row({ location_type: "online" }), STRUCTURE)!;
    expect(online).toMatchObject({ is_online: true, map: null, location: null });
    expect(toBrowseEvent(row({ start_at: null, end_at: null }), STRUCTURE)).toBeNull();
    // No branch location: no map point.
    expect(
      toBrowseEvent(row({ branch_id: BRIGHTON, region_id: NORTH }), STRUCTURE)!.map,
    ).toBeNull();
  });
});

describe("memberBrowseLists", () => {
  it("adds published members-only events; drafts, cancelled events and meetings stay out; public rows are not doubled", () => {
    const shown = row();
    const draft = row({ status: "draft" });
    const cancelled = row({ status: "cancelled" });
    const meeting = row({ category: "meeting" });
    const publicRow = row({ audience: "public" });
    const p = pub({ id: publicRow.id, audience: "public" } as Partial<BrowseEvent>);
    const r = lists({
      members: [shown, draft, cancelled, meeting, publicRow],
      publicUpcoming: [p],
    });
    expect(ids(r.upcoming)).toEqual([p.id, shown.id]);
  });
  it("past members-only events of the last 12 months go to the map only", () => {
    const recent = row({ start_at: "2026-06-01T18:00:00Z", end_at: "2026-06-01T20:00:00Z" });
    const old = row({ start_at: "2025-06-01T18:00:00Z", end_at: "2025-06-01T20:00:00Z" });
    const r = lists({ members: [recent, old] });
    expect(r.upcoming).toEqual([]);
    expect(ids(r.past)).toEqual([recent.id]);
  });
  it("followers: public events of the branches they follow (and national ones), never members-only events", () => {
    const medway = pub();
    const brighton = pub({ branch_id: BRIGHTON, region_id: NORTH });
    const national = pub({ scope: "national", branch_id: null, region_id: null });
    const r = lists({
      members: [row()],
      publicUpcoming: [medway, brighton, national],
      followed: [{ branch_id: MEDWAY, region_id: SOUTH } as never],
    });
    expect(ids(r.upcoming)).toEqual([medway.id, national.id]);
  });
  it("branch chips: the chosen branches' events, their regions' events and national events", () => {
    const medway = pub();
    const brighton = pub({ branch_id: BRIGHTON, region_id: NORTH });
    const south = pub({ scope: "region", branch_id: null, region_id: SOUTH });
    const north = pub({ scope: "region", branch_id: null, region_id: NORTH });
    const national = pub({ scope: "national", branch_id: null, region_id: null });
    const membersOnly = row();
    const r = lists({
      members: [membersOnly],
      publicUpcoming: [medway, brighton, south, north, national],
      branch: "medway",
    });
    expect(ids(r.upcoming)).toEqual([medway.id, south.id, national.id, membersOnly.id]);
  });
});

describe("Manage events on /events", () => {
  it("groups drafts (undated ones too), cancelled and past events; meetings and live events stay out", () => {
    const undated = row({ status: "draft", start_at: null, end_at: null });
    const draft = row({ status: "draft" });
    const cancelled = row({ status: "cancelled" });
    const older = row({ start_at: "2026-10-01T18:00:00Z", end_at: "2026-10-01T20:00:00Z" });
    const newer = row({ start_at: "2026-11-01T18:00:00Z", end_at: "2026-11-01T20:00:00Z" });
    const meeting = row({ category: "meeting", start_at: older.start_at, end_at: older.end_at });
    const groups = managedGroups([undated, older, draft, cancelled, newer, meeting, row()], NOW);
    expect(groups.drafts.map((e) => e.id)).toEqual([draft.id, undated.id]);
    expect(groups.cancelled.map((e) => e.id)).toEqual([cancelled.id]);
    expect(groups.past.map((e) => e.id)).toEqual([newer.id, older.id]);
  });
  it("follows the branch filter", () => {
    const here = row({ status: "draft" });
    const there = row({ status: "draft", branch_id: BRIGHTON });
    expect([here, there].filter(branchMatcher("brighton", STRUCTURE))).toEqual([there]);
    expect([here, there].filter(branchMatcher(undefined, STRUCTURE))).toHaveLength(2);
  });
});
