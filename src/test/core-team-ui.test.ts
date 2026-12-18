import { describe, expect, it } from "vitest";
import en from "@/locales/en.json";
import tr from "@/locales/tr.json";
import type { Task } from "@/lib/tasks";
import { groupTaskSections, NO_SOURCES } from "@/lib/task-grouping";
import { canBeCoreTeam, filterMembers } from "@/lib/member-rules";
import { historyChange } from "@/lib/history";
import {
  carryNeedsConfirm,
  meetingCoreOnly,
  audienceForScope,
  initialMeetingAudience,
  meetingPrivate,
  nonCoreInvitees,
  validateMeetingForm,
  type CarryOverMeeting,
} from "@/lib/meetings";

// Core team and meeting audience (20261226090100): the pure client rules. The database enforces visibility
// (src/test/core-team-db.test.ts); these only shape the forms, lists and confirmations.
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("meeting audience", () => {
  it("counts older blank branch meetings as Core team only; private, region and national meetings never are", () => {
    expect(meetingCoreOnly({ scope: "branch", audience: "core" })).toBe(true);
    expect(meetingCoreOnly({ scope: "branch", audience: null })).toBe(true);
    expect(meetingCoreOnly({ scope: "branch", audience: "all" })).toBe(false);
    expect(meetingCoreOnly({ scope: "branch", audience: "private" })).toBe(false);
    expect(meetingCoreOnly({ scope: "region", audience: null })).toBe(false);
    expect(meetingPrivate({ audience: "private" })).toBe(true);
    expect(meetingPrivate({ audience: "all" })).toBe(false);
  });

  it("starts on All volunteers for new branch meetings and on Core team only for an older blank one", () => {
    expect(initialMeetingAudience("branch")).toBe("all");
    expect(initialMeetingAudience("region")).toBeNull();
    expect(initialMeetingAudience("branch", { audience: null })).toBe("core");
    expect(initialMeetingAudience("branch", { audience: "private" })).toBe("private");
    expect(initialMeetingAudience("national", { audience: null })).toBeNull();
    expect(audienceForScope("branch", null)).toBe("all");
    expect(audienceForScope("region", "all")).toBeNull();
    expect(audienceForScope("national", "private")).toBe("private");
  });

  it("never requires an audience", () => {
    const base = {
      title: "Weekly",
      start: new Date("2027-01-04T18:00:00Z"),
      end: new Date("2027-01-04T19:00:00Z"),
      location_type: "in_person" as const,
      location: "Hall",
      online_url: "",
    };
    expect(validateMeetingForm(base)).toEqual({});
  });

  it("lists invitees who are not marked core_ok, including people the picker no longer lists", () => {
    const people = [
      { id: uuid(1), core_ok: true },
      { id: uuid(2), core_ok: false },
      { id: uuid(3) },
    ];
    expect(nonCoreInvitees(people, [uuid(1), uuid(2), uuid(3), uuid(4)])).toEqual([
      uuid(2),
      uuid(3),
      uuid(4),
    ]);
  });

  it("asks before carrying Core team only items into an All volunteers meeting", () => {
    const meeting = (core: boolean, item: number): CarryOverMeeting =>
      ({
        meeting_id: uuid(100 + item),
        meeting_title: "M",
        starts_at: "2026-12-01T18:00:00Z",
        core_only: core,
        items: [{ id: uuid(item), title: "Item", notes: null, decisions: [], tasks: [] }],
      }) as unknown as CarryOverMeeting;
    const meetings = [meeting(true, 1), meeting(false, 2)];
    const pick = (n: number) => [{ item_id: uuid(n), decision_ids: [], task_ids: [] }];
    expect(carryNeedsConfirm(false, meetings, pick(1))).toBe(true);
    expect(carryNeedsConfirm(false, meetings, pick(2))).toBe(false);
    expect(carryNeedsConfirm(true, meetings, pick(1))).toBe(false);
  });
});

describe("Core team members", () => {
  const member = (n: number, roles: string[], core = false, branch: string | null = uuid(900)) => ({
    id: uuid(n),
    full_name: `P${n}`,
    email: null,
    status: "active" as const,
    branch_id: branch,
    roles: roles as never[],
    core_team: core,
  });

  it("only volunteers and trustees with a branch can be in the Core team", () => {
    expect(canBeCoreTeam(member(1, ["volunteer"]))).toBe(true);
    expect(canBeCoreTeam(member(2, ["trustee"]))).toBe(true);
    expect(canBeCoreTeam(member(3, ["volunteer"], false, null))).toBe(false);
    expect(canBeCoreTeam(member(4, ["branch_manager"]))).toBe(false);
    expect(canBeCoreTeam(member(5, ["follower"]))).toBe(false);
    expect(canBeCoreTeam(member(6, []))).toBe(false);
  });

  it("filters the Users list by Core team", () => {
    const list = [
      member(1, ["volunteer"], true),
      member(2, ["volunteer"]),
      member(3, ["trustee"], true),
    ];
    const f = { search: "", status: "all", role: "all", branch: "all" };
    expect(filterMembers(list, { ...f, core: "core" }).map((m) => m.id)).toEqual([
      uuid(1),
      uuid(3),
    ]);
    expect(filterMembers(list, { ...f, core: "not-core" }).map((m) => m.id)).toEqual([uuid(2)]);
    expect(filterMembers(list, { ...f, core: "all" })).toHaveLength(3);
    expect(filterMembers(list, f)).toHaveLength(3);
  });

  it("renders the audit history of Core team changes", () => {
    expect(
      historyChange({ action: "core_team_change", old_value: "false", new_value: "true" }),
    ).toEqual({
      key: "history.coreAdded",
    });
    expect(
      historyChange({ action: "core_team_change", old_value: "true", new_value: "false" }),
    ).toEqual({
      key: "history.coreRemoved",
    });
  });
});

describe("tasks from a team meeting", () => {
  it("puts assigned tasks of a hidden Core team meeting under 'From a team meeting', before Other tasks", () => {
    const task = (n: number, extra: Partial<Task> = {}) =>
      ({
        id: uuid(n),
        title: `Task ${n}`,
        status: "todo",
        priority: "medium",
        due_date: null,
        created_at: "2026-11-26T10:00:00Z",
        event_id: null,
        meeting_id: null,
        decision_id: null,
        assignees: [],
        ...extra,
      }) as unknown as Task;
    const sections = groupTaskSections(
      [task(1, { team_meeting: true }), task(2)],
      "meeting",
      NO_SOURCES,
      "2026-12-03",
      {
        other: "Other",
        team: "Team",
        events: "Events",
        unassigned: "U",
        allMembers: "A",
        formerMember: "F",
      },
    );
    expect(sections.map((s) => [s.kind, s.title, s.tasks.map((t) => t.id)])).toEqual([
      ["team", "Team", [uuid(1)]],
      ["other", "Other", [uuid(2)]],
    ]);
  });
});

describe("locales", () => {
  it("names the Core team neutrally in both languages", () => {
    expect(en.coreTeam.badge).toBe("Core team");
    expect(tr.coreTeam.badge).toBe("Çekirdek ekip");
    expect(en.tasks.teamMeeting).toBe("From a team meeting");
  });
});
