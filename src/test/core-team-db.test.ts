import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase, PRIVACY_VERSION } from "./recycle-db-fixture";

// Core team and meeting audience (20261226090000_core_team_audit_action.sql, 20261226090100_core_team_meeting_audience.sql),
// against every migration in PGlite: the Core team flag (managers only, audited, a notice, cleared on a branch move or a
// role change), the required audience of branch meetings, who sees a Core team only meeting (core invitees and
// creator, managers, every trustee of the branch), invitee rules and the switch to Core team only, tasks and "@all"
// groups from such a meeting (hidden from non-core volunteers; a directly assigned person keeps the task without the
// meeting or decision), undecided (NULL) meetings, notices, the carry-over confirmation, and grants.
// Each test is rolled back.
const db = new PGlite();
const id = (n: number) => {
  const h = n.toString(16).padStart(2, "0");
  return `${h.repeat(4)}-${h.repeat(2)}-4${h}${h[0]}-8${h}${h[0]}-${h.repeat(6)}`;
};
const ids = {
  region: id(1),
  b1: id(2),
  b2: id(3),
  rd: id(10),
  bm: id(11),
  core: id(12),
  core2: id(13),
  plain: id(14),
  tr: id(15),
  other: id(16),
  bm2: id(17),
};
type Row = Record<string, unknown>;
type Sources = {
  decisions: { id: string; text: string; can_view: boolean }[];
  meetings: { id: string }[];
};

async function as(user: string | null) {
  await db.exec("RESET ROLE");
  await db.query(
    "SELECT set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.aal','aal1',true)",
    [user ?? ""],
  );
  if (user) await db.exec("SET LOCAL ROLE authenticated");
}
async function q<T = Row>(sql: string, params: unknown[] = []) {
  return (await db.query<T>(sql, params)).rows;
}
async function one<T = unknown>(sql: string, params: unknown[] = []) {
  return (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T;
}
async function fails(sql: string, params: unknown[], message: string | RegExp) {
  await db.exec("SAVEPOINT sp");
  try {
    await expect(db.query(sql, params)).rejects.toThrow(message);
  } finally {
    await db.exec("ROLLBACK TO SAVEPOINT sp");
  }
}
async function tx(action: () => Promise<void>) {
  await db.exec("BEGIN");
  try {
    await action();
  } finally {
    await db.exec("ROLLBACK");
  }
}
const json = (v: unknown) => JSON.stringify(v);
const day = 86400000;
const meetingIn = (p: Row = {}) =>
  json({
    scope: "branch",
    branch_id: ids.b1,
    title: "Committee",
    starts_at: new Date(Date.now() - 7 * day).toISOString(),
    ends_at: new Date(Date.now() - 7 * day + 3600000).toISOString(),
    location_type: "in_person",
    location: "Hall",
    audience: "core",
    ...p,
  });
const createMeeting = (p: Row = {}) =>
  one<string>("SELECT public.create_meeting($1::jsonb) v", [meetingIn(p)]);
const getMeeting = (m: string) => one<Row | null>("SELECT public.get_meeting($1) v", [m]);
const item = (m: string, title = "Iftar") =>
  one<string>("SELECT public.add_agenda_item($1,$2) v", [m, title]);
const decision = (i: string, text = "Book a caterer") =>
  one<string>("SELECT public.add_meeting_decision($1,$2) v", [i, text]);
const createTask = (p: Row) =>
  one<string>("SELECT public.create_task($1::jsonb) v", [
    json({ scope: "branch", branch_id: ids.b1, ...p }),
  ]);
const taskIds = async () =>
  (await one<{ id: string }[]>("SELECT public.list_tasks() v")).map((t) => t.id);
const sources = () => one<Sources>("SELECT public.list_task_sources() v");
const canView = (fn: string, x: string) => one<boolean>(`SELECT public.${fn}($1) v`, [x]);
const invitees = async (m: string) =>
  (
    await q<{ user_id: string }>(
      "SELECT user_id FROM meeting_invitees WHERE meeting_id=$1 ORDER BY user_id",
      [m],
    )
  ).map((r) => r.user_id);
const noticesOf = (user: string, kind: string) =>
  q<{ payload: Row; title: string }>(
    "SELECT payload, title FROM notifications WHERE user_id=$1 AND kind=$2",
    [user, kind],
  );

/** As the Branch Manager: a Core team only meeting (core2 invited), an item with a decision, a task on the decision
 * for the Core team volunteer and one for the non-core volunteer, and an ordinary branch task. */
async function coreFixture() {
  await as(ids.bm);
  const meeting = await createMeeting({ invitee_ids: [ids.core2] });
  const d = await decision(await item(meeting));
  const forCore = await createTask({
    title: "Caterer quotes",
    decision_id: d,
    assignee_ids: [ids.core],
  });
  const forPlain = await createTask({
    title: "Hall keys",
    decision_id: d,
    assignee_ids: [ids.plain],
  });
  const ordinary = await createTask({ title: "Leaflets", assignee_ids: [ids.core] });
  return { meeting, d, forCore, forPlain, ordinary };
}

beforeAll(async () => {
  await initializeRecycleDatabase(db);
  const people = Object.entries(ids).filter(([k]) => !["region", "b1", "b2"].includes(k));
  await db.exec(`INSERT INTO regions(id,name) VALUES ('${ids.region}','Region');
    INSERT INTO branches(id,name,region_id) VALUES ('${ids.b1}','One','${ids.region}'),('${ids.b2}','Two','${ids.region}');
    INSERT INTO auth.users(id, raw_user_meta_data) VALUES ${people
      .map(
        ([k, v]) =>
          `('${v}', jsonb_build_object('full_name','Person ${k}','privacy_notice_version','${PRIVACY_VERSION}'))`,
      )
      .join(",")};
    UPDATE profiles SET status='active';
    UPDATE profiles SET branch_id='${ids.b1}' WHERE id IN ('${ids.bm}','${ids.core}','${ids.core2}','${ids.plain}','${ids.tr}');
    UPDATE profiles SET branch_id='${ids.b2}' WHERE id IN ('${ids.other}','${ids.bm2}');
    UPDATE profiles SET branch_id=NULL WHERE id='${ids.rd}';
    UPDATE user_roles SET role='volunteer' WHERE user_id IN ('${ids.core}','${ids.core2}','${ids.plain}','${ids.other}');
    UPDATE user_roles SET role='branch_manager' WHERE user_id IN ('${ids.bm}','${ids.bm2}');
    UPDATE user_roles SET role='trustee' WHERE user_id='${ids.tr}';
    UPDATE user_roles SET role='regional_director', region_id='${ids.region}' WHERE user_id='${ids.rd}';
    UPDATE profiles SET core_team=true WHERE id IN ('${ids.core}','${ids.core2}');`);
}, 60000);
afterAll(() => db.close());

describe("the Core team flag", () => {
  it("is set by the person's managers for volunteers and trustees, audited, with a notice", () =>
    tx(async () => {
      await as(ids.bm);
      await db.query("SELECT public.set_core_team($1, true)", [ids.plain]);
      await db.query("SELECT public.set_core_team($1, true)", [ids.plain]); // no change: no second audit row
      await db.query("SELECT public.set_core_team($1, true)", [ids.tr]);
      expect(await one("SELECT core_team v FROM profiles WHERE id=$1", [ids.plain])).toBe(true);
      await as(null);
      expect(
        await q(
          "SELECT actor_id, action::text, old_value, new_value FROM user_audit_log WHERE target_id=$1",
          [ids.plain],
        ),
      ).toEqual([
        { actor_id: ids.bm, action: "core_team_change", old_value: "false", new_value: "true" },
      ]);
      const notices = await noticesOf(ids.plain, "core_team_changed");
      expect(notices).toHaveLength(1);
      expect(notices[0]!.payload).toMatchObject({ core: true, branch: "One" });
      expect(await one("SELECT public.notification_type('core_team_changed') v")).toBe(
        "request_decided",
      );
      // The history reads it like a role change.
      await as(ids.bm);
      expect(
        (
          await q<{ action: string }>(
            "SELECT action::text FROM public.get_user_audit_history($1)",
            [ids.plain],
          )
        )[0],
      ).toEqual({ action: "core_team_change" });
      // Removing: audited, a notice saying so.
      await db.query("SELECT public.set_core_team($1, false)", [ids.plain]);
      await as(null);
      expect(
        (await noticesOf(ids.plain, "core_team_changed")).map((n) => n.payload["core"]),
      ).toEqual([true, false]);
      // The region's Regional Director manages every branch of the region.
      await as(ids.rd);
      await db.query("SELECT public.set_core_team($1, true)", [ids.other]);
      expect(await one("SELECT core_team v FROM profiles WHERE id=$1", [ids.other])).toBe(true);
    }));

  it("is refused to volunteers, other branches, managers, followers and direct writes", () =>
    tx(async () => {
      await as(ids.plain);
      await fails(
        "SELECT public.set_core_team($1, false)",
        [ids.core],
        "You cannot manage this user",
      );
      await as(ids.tr);
      await fails(
        "SELECT public.set_core_team($1, true)",
        [ids.plain],
        "You cannot manage this user",
      );
      await as(ids.bm2);
      await fails(
        "SELECT public.set_core_team($1, true)",
        [ids.plain],
        "You cannot manage this user",
      );
      await as(ids.bm);
      await fails("SELECT public.set_core_team($1, true)", [ids.bm], "You cannot manage this user");
      await fails(
        "SELECT public.set_core_team($1, true)",
        [ids.other],
        "You cannot manage this user",
      );
      await as(ids.rd);
      await fails(
        "SELECT public.set_core_team($1, true)",
        [ids.bm],
        "Core team is only for volunteers and trustees",
      );
      // No client write: the column has no UPDATE grant.
      await as(ids.core);
      await fails(
        "UPDATE profiles SET core_team=false WHERE id=$1",
        [ids.core],
        /permission denied/,
      );
      await as(null);
      expect(await one("SELECT core_team v FROM profiles WHERE id=$1", [ids.core])).toBe(true);
    }));

  it("is cleared by a branch move and by a role other than volunteer or trustee", () =>
    tx(async () => {
      await as(ids.rd);
      await db.query("SELECT public.set_user_branch($1, $2)", [ids.core, ids.b2]);
      expect(await one("SELECT core_team v FROM profiles WHERE id=$1", [ids.core])).toBe(false);
      await as(ids.bm);
      await db.query("SELECT public.set_user_role($1, 'trustee'::public.app_role)", [ids.core2]);
      expect(await one("SELECT core_team v FROM profiles WHERE id=$1", [ids.core2])).toBe(true);
      await db.query("SELECT public.set_user_role($1, 'follower'::public.app_role)", [ids.core2]);
      expect(await one("SELECT core_team v FROM profiles WHERE id=$1", [ids.core2])).toBe(false);
    }));
});

describe("meeting audience", () => {
  it("defaults to All volunteers for branch meetings; only the Core team holds a Core team only meeting", () =>
    tx(async () => {
      await as(ids.bm);
      // No audience (or a blank one): saved as All volunteers, never refused (20270115090000).
      const plain = await createMeeting({ audience: null });
      expect(await getMeeting(plain)).toMatchObject({ audience: "all" });
      const { audience: _omit, ...withoutAudience } = JSON.parse(meetingIn()) as Row;
      void _omit;
      const unset = await one<string>("SELECT public.create_meeting($1::jsonb) v", [
        json(withoutAudience),
      ]);
      expect(await getMeeting(unset)).toMatchObject({ audience: "all" });
      await fails(
        "SELECT public.create_meeting($1::jsonb)",
        [meetingIn({ audience: "friends" })],
        "Not allowed",
      );
      await as(ids.plain);
      await fails(
        "SELECT public.create_meeting($1::jsonb)",
        [meetingIn({ audience: "core" })],
        "Only the Core team can hold a Core team only meeting",
      );
      const open = await createMeeting({ audience: "all" });
      await fails(
        "SELECT public.update_meeting($1, $2::jsonb)",
        [open, json({ audience: "core" })],
        "Only the Core team can hold a Core team only meeting",
      );
      await as(ids.core);
      const core = await createMeeting({ audience: "core" });
      expect(await getMeeting(core)).toMatchObject({ audience: "core", can_edit: true });
      // Region meetings have no audience (the Core team is a branch thing).
      await as(ids.rd);
      const region = await createMeeting({
        scope: "region",
        branch_id: null,
        region_id: ids.region,
        audience: "core",
      });
      expect(await getMeeting(region)).toMatchObject({ audience: null });
      // A recurring meeting: every occurrence gets the audience.
      await as(ids.bm);
      const first = await createMeeting({
        audience: "all",
        recurrence: { freq: "weekly", interval: 1, count: 3 },
      });
      await as(null);
      expect(
        await q(
          "SELECT DISTINCT audience FROM meetings WHERE series_id=(SELECT series_id FROM meetings WHERE id=$1)",
          [first],
        ),
      ).toEqual([{ audience: "all" }]);
    }));

  it("a Core team only meeting: the whole Core team (invited or not), managers and every trustee of the branch; nobody else", () =>
    tx(async () => {
      const { meeting } = await coreFixture();
      const event = await one<string>("SELECT event_id v FROM meetings WHERE id=$1", [meeting]);
      // Since 20270118090000 the audience is a rule: the Core team member who is not invited sees it too.
      for (const who of [ids.bm, ids.rd, ids.tr, ids.core2, ids.core]) {
        await as(who);
        expect(await getMeeting(meeting), who).not.toBeNull();
        expect(await canView("can_view_event", event), who).toBe(true);
      }
      // Not core; another branch: nothing (decisions, files, invitees, calendar entry).
      for (const who of [ids.plain, ids.other, ids.bm2]) {
        await as(who);
        expect(await getMeeting(meeting), who).toBeNull();
        expect(await canView("can_view_event", event), who).toBe(false);
        expect(await one("SELECT count(*)::int v FROM meeting_decisions"), who).toBe(0);
        expect(await one("SELECT count(*)::int v FROM meetings WHERE id=$1", [meeting]), who).toBe(
          0,
        );
        expect(
          (await one<{ id: string }[]>("SELECT public.list_meetings('past') v")).map((m) => m.id),
          who,
        ).not.toContain(meeting);
      }
      // Only core-eligible people may be invited.
      await as(ids.bm);
      await fails(
        "SELECT public.set_meeting_invitees($1, $2::jsonb)",
        [meeting, json([ids.core2, ids.plain])],
        "Only Core team members can be invited to this meeting",
      );
      expect(
        await one("SELECT public.set_meeting_invitees($1, $2::jsonb) v", [
          meeting,
          json([ids.core2, ids.core]),
        ]),
      ).toBe(1);
      // Out of the Core team: the meeting is gone for them, even as invitee or creator.
      await as(ids.core2);
      const own = await createMeeting({ title: "Own" });
      await as(ids.bm);
      await db.query("SELECT public.set_core_team($1, false)", [ids.core2]);
      await as(ids.core2);
      expect(await getMeeting(meeting)).toBeNull();
      expect(await getMeeting(own)).toBeNull();
      expect(await canView("can_edit_meeting", own)).toBe(false);
    }));

  it("an All volunteers meeting: the whole branch (Core team or not, invited or not), trustees; not another branch", () =>
    tx(async () => {
      await as(ids.bm);
      const meeting = await createMeeting({ audience: "all", invitee_ids: [ids.plain] });
      for (const [who, sees] of [
        [ids.plain, true],
        [ids.tr, true],
        [ids.core, true],
        [ids.other, false],
      ] as const) {
        await as(who);
        expect(!!(await getMeeting(meeting)), who).toBe(sees);
      }
    }));

  it("switching to Core team only with non-core invitees: refused, listed, removed only on request", () =>
    tx(async () => {
      await as(ids.bm);
      const meeting = await createMeeting({ audience: "all", invitee_ids: [ids.core, ids.plain] });
      await fails(
        "SELECT public.update_meeting($1, $2::jsonb)",
        [meeting, json({ audience: "core" })],
        "Some invitees are not in the Core team",
      );
      expect(await one("SELECT public.set_meeting_audience($1, 'core') v", [meeting])).toEqual({
        ok: false,
        not_core: [{ id: ids.plain, full_name: "Person plain" }],
      });
      expect(await getMeeting(meeting)).toMatchObject({ audience: "all" });
      expect(
        await one("SELECT public.set_meeting_audience($1, 'core', true) v", [meeting]),
      ).toEqual({ ok: true });
      expect(await getMeeting(meeting)).toMatchObject({ audience: "core" });
      expect(await invitees(meeting)).toEqual([ids.core]);
      // The edit form removes them itself and saves both at once.
      const second = await createMeeting({ audience: "all", invitee_ids: [ids.core, ids.plain] });
      await db.query("SELECT public.update_meeting($1, $2::jsonb)", [
        second,
        json({ audience: "core", invitee_ids: [ids.core] }),
      ]);
      expect(await invitees(second)).toEqual([ids.core]);
      // A series edit ("all") checks every occurrence.
      const series = await createMeeting({
        audience: "all",
        invitee_ids: [ids.plain],
        starts_at: new Date(Date.now() + 7 * day).toISOString(),
        ends_at: new Date(Date.now() + 7 * day + 3600000).toISOString(),
        recurrence: { freq: "weekly", interval: 1, count: 2 },
      });
      await fails(
        "SELECT public.update_meeting_series($1, 'all', $2::jsonb)",
        [series, json({ audience: "core" })],
        "Some invitees are not in the Core team",
      );
      // A volunteer who is not core cannot switch, and nobody switches a meeting they cannot edit.
      await as(ids.plain);
      await fails("SELECT public.set_meeting_audience($1, 'all')", [meeting], "Not allowed");
    }));

  it("the invitee picker says who may join a Core team only meeting, to core-eligible callers only", () =>
    tx(async () => {
      type Person = { id: string; core_ok?: boolean };
      await as(ids.bm);
      const people = await one<Person[]>("SELECT public.list_meeting_people('branch', $1) v", [
        ids.b1,
      ]);
      const ok = Object.fromEntries(people.map((p) => [p.id, p.core_ok]));
      expect(ok).toMatchObject({
        [ids.core]: true,
        [ids.core2]: true,
        [ids.tr]: true,
        [ids.plain]: false,
        [ids.rd]: true,
      });
      await as(ids.plain);
      for (const p of await one<Person[]>("SELECT public.list_meeting_people('branch', $1) v", [
        ids.b1,
      ])) {
        expect(p).not.toHaveProperty("core_ok");
      }
    }));
});

describe("tasks and groups from a Core team only meeting", () => {
  it("are hidden from non-core volunteers; a directly assigned person keeps the task without the meeting", () =>
    tx(async () => {
      const { meeting, d, forCore, forPlain, ordinary } = await coreFixture();
      // The non-core volunteer: only their own task and ordinary branch tasks; no meeting, no decision.
      await as(ids.plain);
      const seen = await taskIds();
      expect(seen).toEqual(expect.arrayContaining([forPlain, ordinary]));
      expect(seen).not.toContain(forCore);
      expect(await canView("can_view_task", forCore)).toBe(false);
      expect(await one("SELECT count(*)::int v FROM tasks WHERE id=$1", [forCore])).toBe(0);
      expect(await one("SELECT public.get_task($1) v", [forCore])).toBeNull();
      expect(await one("SELECT public.get_task($1) v", [forPlain])).toMatchObject({
        team_meeting: true,
        meeting_id: null,
        decision_id: null,
        meeting_title: null,
        decision_text: null,
        meeting_can_view: null,
      });
      expect(await sources()).toEqual({ decisions: [], meetings: [], events: [] });
      await fails("SELECT public.take_task($1)", [forCore], "You cannot take this task");
      expect(
        (await one<{ next: { id: string }[] }>("SELECT public.get_my_task_summary() v")).next.map(
          (t) => t.id,
        ),
      ).toEqual([forPlain]);
      // The Core team (not invited, but included by the audience): every task, the meeting and the decision, with the link.
      await as(ids.core);
      expect(await taskIds()).toEqual(expect.arrayContaining([forCore, forPlain]));
      expect(await one("SELECT public.get_task($1) v", [forPlain])).toMatchObject({
        team_meeting: false,
        meeting_id: meeting,
        decision_id: d,
        meeting_title: "Committee",
        decision_text: "Book a caterer",
        meeting_can_view: true,
      });
      expect((await sources()).decisions.map((x) => [x.text, x.can_view])).toEqual([
        ["Book a caterer", true],
      ]);
      // A trustee and the Branch Manager: everything, with the link.
      for (const who of [ids.tr, ids.bm, ids.rd]) {
        await as(who);
        expect(await taskIds(), who).toEqual(expect.arrayContaining([forCore, forPlain]));
        expect(await one("SELECT public.get_task($1) v", [forCore]), who).toMatchObject({
          decision_text: "Book a caterer",
          meeting_can_view: true,
        });
      }
      // Another branch: nothing.
      await as(ids.other);
      expect(await taskIds()).toEqual([]);
      // Notices and mentions: the non-core volunteer is not a viewer of the Core team's task.
      await as(null);
      expect(await one("SELECT public.task_viewer($1, $2) v", [forCore, ids.plain])).toBe(false);
      expect(await one("SELECT public.task_viewer($1, $2) v", [forPlain, ids.plain])).toBe(true);
      expect(await one("SELECT public.task_viewer($1, $2) v", [forCore, ids.core2])).toBe(true);
      await as(ids.bm);
      const mention = (
        await one<{ id: string }[]>("SELECT public.list_task_mention_people($1) v", [forCore])
      ).map((p) => p.id);
      expect(mention).toEqual(expect.arrayContaining([ids.core, ids.core2, ids.tr]));
      expect(mention).not.toContain(ids.plain);
    }));

  it("an '@all' group from such a decision includes only the Core team; others see nothing of it", () =>
    tx(async () => {
      const { d } = await coreFixture();
      const group = await one<string>("SELECT public.create_task_group($1::jsonb) v", [
        json({
          scope: "branch",
          branch_id: ids.b1,
          title: "Everyone brings a dish",
          decision_id: d,
        }),
      ]);
      await as(null);
      const members = (
        await q<{ user_id: string }>(
          "SELECT a.user_id FROM tasks t JOIN task_assignees a ON a.task_id=t.id WHERE t.group_id=$1 ORDER BY a.user_id",
          [group],
        )
      ).map((r) => r.user_id);
      expect(members).toEqual(expect.arrayContaining([ids.core, ids.core2]));
      expect(members).not.toContain(ids.plain);
      await as(ids.plain);
      expect(await one("SELECT public.get_task_group($1) v", [group])).toBeNull();
      expect(await one("SELECT public.list_task_groups() v")).toEqual([]);
      await as(ids.core);
      expect(await one("SELECT public.get_task_group($1) v", [group])).toMatchObject({
        decision_id: d,
        team_meeting: false,
      });
      // An "@all" group from an All volunteers decision still includes everyone.
      await as(ids.bm);
      const open = await createMeeting({ audience: "all" });
      const openDecision = await decision(await item(open));
      const everyone = await one<string>("SELECT public.create_task_group($1::jsonb) v", [
        json({ scope: "branch", branch_id: ids.b1, title: "Everyone", decision_id: openDecision }),
      ]);
      await as(ids.plain);
      expect(await one("SELECT public.get_task_group($1) v", [everyone])).toMatchObject({
        mine: true,
      });
    }));
});

describe("meetings without an audience yet (made before this change)", () => {
  it("still count as Core team only; no list to choose from; notices go to who can see", () =>
    tx(async () => {
      await as(ids.bm);
      const meeting = await createMeeting({ audience: "all", invitee_ids: [ids.plain, ids.core] });
      const t = await createTask({
        title: "Caterer",
        decision_id: await decision(await item(meeting)),
        assignee_ids: [ids.core],
      });
      await as(null);
      await db.query("UPDATE meetings SET audience=NULL WHERE id=$1", [meeting]);
      await as(ids.plain);
      expect(await getMeeting(meeting)).toBeNull();
      expect(await taskIds()).not.toContain(t);
      expect(await one("SELECT public.list_meetings_needing_audience() v")).toEqual([]);
      await as(ids.core);
      expect(await getMeeting(meeting)).not.toBeNull();
      expect(await one("SELECT public.list_meetings_needing_audience() v")).toEqual([]);
      await as(ids.bm);
      // The banner list is gone (20270115090000).
      expect(await one("SELECT public.list_meetings_needing_audience() v")).toEqual([]);
      // Editing without sending an audience keeps the blank one (and its Core team only meaning).
      await db.query("SELECT public.update_meeting($1, $2::jsonb)", [
        meeting,
        json({ title: "Committee (moved)" }),
      ]);
      expect(await getMeeting(meeting)).toMatchObject({
        audience: null,
        title: "Committee (moved)",
      });
      // Cancelling notifies only the invitees who can see it.
      await db.query("SELECT public.set_meeting_status($1, 'cancelled')", [meeting]);
      await as(null);
      expect(await noticesOf(ids.core, "meeting_cancelled")).toHaveLength(1);
      expect(await noticesOf(ids.plain, "meeting_cancelled")).toHaveLength(0);
      // All volunteers: open again.
      await as(ids.bm);
      expect(await one("SELECT public.set_meeting_audience($1, 'all') v", [meeting])).toEqual({
        ok: true,
      });
      expect(await one("SELECT public.list_meetings_needing_audience() v")).toEqual([]);
      await as(ids.plain);
      expect(await getMeeting(meeting)).not.toBeNull();
      expect(await taskIds()).toContain(t);
    }));
});

describe("carry-over", () => {
  it("from a Core team only meeting into an All volunteers one needs confirmation, then opens its tasks", () =>
    tx(async () => {
      const { meeting, d, forCore } = await coreFixture();
      const source = await one<string>(
        "SELECT id v FROM meeting_agenda_items WHERE meeting_id=$1",
        [meeting],
      );
      const target = await createMeeting({
        audience: "all",
        title: "Open meeting",
        starts_at: new Date(Date.now() + 7 * day).toISOString(),
        ends_at: new Date(Date.now() + 7 * day + 3600000).toISOString(),
      });
      const offered = await one<{ meeting_id: string; core_only: boolean }[]>(
        "SELECT public.list_meeting_carry_in($1) v",
        [target],
      );
      expect(offered.map((m) => [m.meeting_id, m.core_only])).toEqual([[meeting, true]]);
      const p = json([{ item_id: source, decision_ids: [d] }]);
      await fails(
        "SELECT public.carry_over_agenda($1, $2::jsonb)",
        [target, p],
        "Confirm making these decisions visible to all volunteers",
      );
      await fails(
        "SELECT public.carry_over_agenda($1, $2::jsonb, false)",
        [target, p],
        "Confirm making these decisions visible to all volunteers",
      );
      await as(ids.plain);
      expect(await canView("can_view_task", forCore)).toBe(false);
      await as(ids.bm);
      expect(await one("SELECT public.carry_over_agenda($1, $2::jsonb, true) v", [target, p])).toBe(
        1,
      );
      // The decision is now in an All volunteers meeting: its tasks are open to the branch, with the decision.
      await as(ids.plain);
      expect(await canView("can_view_task", forCore)).toBe(true);
      expect((await sources()).decisions.map((x) => x.id)).toContain(d);
      // Deleting that meeting closes them again.
      await as(ids.bm);
      await db.query("SELECT public.delete_meeting($1)", [target]);
      await as(ids.plain);
      expect(await canView("can_view_task", forCore)).toBe(false);
    }));

  it("into a Core team only meeting from any meeting: no confirmation", () =>
    tx(async () => {
      await as(ids.bm);
      const open = await createMeeting({ audience: "all", title: "Open" });
      const openItem = await item(open, "Stalls");
      const core = await createMeeting({ audience: "core", title: "Core" });
      const coreItem = await item(core, "Budget");
      const target = await createMeeting({
        audience: "core",
        title: "Next core",
        starts_at: new Date(Date.now() + 7 * day).toISOString(),
        ends_at: new Date(Date.now() + 7 * day + 3600000).toISOString(),
      });
      const offered = await one<{ meeting_id: string }[]>(
        "SELECT public.list_meeting_carry_in($1) v",
        [target],
      );
      expect(offered.map((m) => m.meeting_id).sort()).toEqual([open, core].sort());
      expect(
        await one("SELECT public.carry_over_agenda($1, $2::jsonb) v", [
          target,
          json([{ item_id: openItem }, { item_id: coreItem }]),
        ]),
      ).toBe(2);
    }));
});

describe("grants and security attributes", () => {
  const CLIENT = [
    "set_core_team(uuid,boolean)",
    "set_meeting_audience(uuid,text,boolean)",
    "list_meetings_needing_audience()",
    "carry_over_agenda(uuid,jsonb,boolean)",
  ];
  const INTERNAL = [
    "core_eligible(uuid,uuid)",
    "meeting_open_to(uuid,uuid)",
    "meeting_new_invitee_ok(meetings,uuid)",
    "meeting_core_switch_check(meetings,meetings)",
    "work_core_only(uuid,uuid)",
    "work_source_open_to(uuid,uuid,uuid,uuid)",
    "core_team_role_reset()",
  ];
  it("client RPCs: authenticated only; helpers: nobody; all SECURITY DEFINER with search_path=public", async () => {
    await db.exec("RESET ROLE");
    for (const fn of [...CLIENT, ...INTERNAL]) {
      const row = (
        await q<{ secdef: boolean; config: string[] | null }>(
          `SELECT p.prosecdef secdef, p.proconfig config FROM pg_proc p WHERE p.oid = 'public.${fn}'::regprocedure`,
        )
      )[0]!;
      expect(row.secdef, fn).toBe(true);
      expect(row.config, fn).toContain("search_path=public");
      expect(
        await one(`SELECT has_function_privilege('anon','public.${fn}','EXECUTE') v`),
        fn,
      ).toBe(false);
      expect(
        await one(`SELECT has_function_privilege('authenticated','public.${fn}','EXECUTE') v`),
        fn,
      ).toBe(CLIENT.includes(fn));
    }
    // The old two-argument carry-over is gone (one function, the confirmation defaults to false).
    expect(await one("SELECT count(*)::int v FROM pg_proc WHERE proname='carry_over_agenda'")).toBe(
      1,
    );
    // RLS stays on; no client UPDATE of the flag.
    expect(
      await one("SELECT relrowsecurity v FROM pg_class WHERE oid='public.profiles'::regclass"),
    ).toBe(true);
    expect(
      await one(
        "SELECT has_column_privilege('authenticated','public.profiles','core_team','UPDATE') v",
      ),
    ).toBe(false);
    expect(
      await one("SELECT has_column_privilege('anon','public.profiles','core_team','SELECT') v"),
    ).toBe(false);
  });
});
