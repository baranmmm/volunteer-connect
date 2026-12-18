import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase, PRIVACY_VERSION } from "./recycle-db-fixture";

// "All volunteers" and "Core team only" include those people (20270118090000_meetings_audience_includes_people.sql),
// against every migration in PGlite: the audience is a rule (branch members / Core team eligible people see the meeting
// without an invitee row; followers, other branches and old blank-audience meetings as before), included people are
// invited once (a series once, past meetings never), told about changes in-app only and about cancellations as usual,
// switching to a smaller audience tells nobody, tasks follow the rule, and their invitation emails wait first when the
// day's email budget runs low. Each test is rolled back.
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
  vol: id(12),
  plain: id(13),
  core: id(14),
  tr: id(15),
  other: id(16),
  fol: id(17),
  late: id(18),
};
type Row = Record<string, unknown>;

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
    starts_at: new Date(Date.now() + 7 * day).toISOString(),
    ends_at: new Date(Date.now() + 7 * day + 3600000).toISOString(),
    location_type: "in_person",
    location: "Hall",
    ...p,
  });
const createMeeting = (p: Row = {}) =>
  one<string>("SELECT public.create_meeting($1::jsonb) v", [meetingIn(p)]);
const updateMeeting = (m: string, p: Row) =>
  db.query("SELECT public.update_meeting($1, $2::jsonb)", [m, json(p)]);
const getMeeting = (m: string) => one<Row | null>("SELECT public.get_meeting($1) v", [m]);
const listed = async () =>
  (await one<{ id: string }[]>("SELECT public.list_meetings() v")).map((m) => m.id);
const canView = (m: string) => one<boolean>("SELECT public.can_view_meeting($1) v", [m]);
/** Who may see the meeting, out of the given people. */
async function viewers(m: string, people: string[]) {
  const seen: string[] = [];
  for (const p of people) {
    await as(p);
    if (await canView(m)) seen.push(p);
  }
  return seen.sort();
}
type Notice = { user_id: string; kind: string; payload: Row };
/** Notices about a meeting (as the superuser). */
async function notices(m: string, kind?: string) {
  await as(null);
  return q<Notice>(
    `SELECT user_id, kind, payload FROM notifications WHERE entity_id=$1 ${kind ? "AND kind=$2" : ""} ORDER BY user_id`,
    kind ? [m, kind] : [m],
  );
}
const people = (rows: Notice[]) => rows.map((r) => r.user_id).sort();
/** The notice email rows of a person's notices of a kind about a meeting. */
async function noticeMail(m: string, user: string, kind: string) {
  await as(null);
  return q<{ priority: number; payload: Row }>(
    `SELECT o.priority, o.payload FROM email_outbox o JOIN notifications n ON n.id=o.notification_id
     WHERE n.entity_id=$1 AND n.user_id=$2 AND n.kind=$3`,
    [m, user, kind],
  );
}
const branch = [ids.rd, ids.bm, ids.vol, ids.plain, ids.core, ids.tr].sort();
const everyone = [...branch, ids.other, ids.fol];

beforeAll(async () => {
  await initializeRecycleDatabase(db);
  const users = Object.entries(ids).filter(([k]) => !["region", "b1", "b2"].includes(k));
  await db.exec(`INSERT INTO regions(id,name) VALUES ('${ids.region}','Region');
    INSERT INTO branches(id,name,region_id) VALUES ('${ids.b1}','One','${ids.region}'),('${ids.b2}','Two','${ids.region}');
    INSERT INTO auth.users(id, raw_user_meta_data) VALUES ${users
      .map(
        ([k, v]) =>
          `('${v}', jsonb_build_object('full_name','Person ${k}','privacy_notice_version','${PRIVACY_VERSION}'))`,
      )
      .join(",")};
    UPDATE profiles SET status='active';
    UPDATE profiles SET branch_id='${ids.b1}'
      WHERE id IN ('${ids.bm}','${ids.vol}','${ids.plain}','${ids.core}','${ids.tr}','${ids.fol}');
    UPDATE profiles SET branch_id='${ids.b2}' WHERE id IN ('${ids.other}','${ids.late}');
    UPDATE profiles SET branch_id=NULL WHERE id='${ids.rd}';
    UPDATE user_roles SET role='volunteer' WHERE user_id IN ('${ids.vol}','${ids.plain}','${ids.core}','${ids.other}','${ids.late}');
    UPDATE user_roles SET role='follower' WHERE user_id='${ids.fol}';
    UPDATE user_roles SET role='branch_manager' WHERE user_id='${ids.bm}';
    UPDATE user_roles SET role='trustee' WHERE user_id='${ids.tr}';
    UPDATE user_roles SET role='regional_director', region_id='${ids.region}' WHERE user_id='${ids.rd}';
    UPDATE profiles SET core_team=true WHERE id='${ids.core}';`);
}, 60000);
afterAll(() => db.close());

describe("who sees an All volunteers / Core team only meeting", () => {
  it("All volunteers: the whole branch (volunteers, Core team, trustee, managers); not another branch, not followers", () =>
    tx(async () => {
      await as(ids.vol);
      const m = await createMeeting();
      expect(await viewers(m, everyone)).toEqual(branch);
      await as(ids.plain);
      expect(await listed()).toContain(m);
      // Included by the rule: no invitee row, not "invited", but "included" (the card's marker); no editing.
      expect(await getMeeting(m)).toMatchObject({
        invited: false,
        included: true,
        can_edit: false,
        audience_count: 6,
      });
      await fails(
        "SELECT public.update_meeting($1, $2::jsonb)",
        [m, json({ title: "Mine now" })],
        "Not allowed",
      );
      await as(ids.vol);
      expect(await getMeeting(m)).toMatchObject({ included: false });
      await as(ids.other);
      expect(await getMeeting(m)).toBeNull();
      expect(await listed()).not.toContain(m);
    }));

  it("Core team only: Core team eligible people (Core team, trustee, managers), not a volunteer outside it", () =>
    tx(async () => {
      await as(ids.bm);
      const m = await createMeeting({ audience: "core" });
      expect(await viewers(m, everyone)).toEqual([ids.rd, ids.bm, ids.core, ids.tr].sort());
      await as(ids.plain);
      expect(await getMeeting(m)).toBeNull();
    }));

  it("a meeting saved before audiences existed (blank) is visible exactly as before", () =>
    tx(async () => {
      await as(ids.vol);
      const m = await createMeeting({ invitee_ids: [ids.plain] });
      await as(null);
      await db.query("UPDATE meetings SET audience=NULL WHERE id=$1", [m]);
      // Blank means Core team only for invitees: the creator and the invitee are not in the Core team.
      expect(await viewers(m, everyone)).toEqual([ids.rd, ids.bm, ids.tr].sort());
      await as(ids.bm);
      expect(await getMeeting(m)).toMatchObject({ audience_count: 0 });
    }));

  it("people who join the branch later see it (without an invitation); people who leave stop seeing it", () =>
    tx(async () => {
      await as(ids.vol);
      const m = await createMeeting();
      await as(null);
      await db.query("UPDATE profiles SET branch_id=$1 WHERE id=$2", [ids.b1, ids.late]);
      await db.query("UPDATE profiles SET branch_id=$1 WHERE id=$2", [ids.b2, ids.plain]);
      expect(await viewers(m, [ids.late, ids.plain])).toEqual([ids.late]);
      expect(people(await notices(m, "meeting_invited"))).not.toContain(ids.late);
    }));

  it("tasks from the meeting's decisions follow the same rule", () =>
    tx(async () => {
      await as(ids.bm);
      const open = await createMeeting();
      const core = await createMeeting({ audience: "core" });
      const task = async (m: string) => {
        const i = await one<string>("SELECT public.add_agenda_item($1,'Item') v", [m]);
        const d = await one<string>("SELECT public.add_meeting_decision($1,'Decide') v", [i]);
        return one<string>("SELECT public.create_task($1::jsonb) v", [
          json({ scope: "branch", branch_id: ids.b1, title: "Do it", decision_id: d }),
        ]);
      };
      const openTask = await task(open);
      const coreTask = await task(core);
      const tasksOf = async (who: string) => {
        await as(who);
        return (await one<{ id: string }[]>("SELECT public.list_tasks() v")).map((t) => t.id);
      };
      expect(await tasksOf(ids.plain)).toContain(openTask);
      expect(await tasksOf(ids.plain)).not.toContain(coreTask);
      expect(await tasksOf(ids.core)).toEqual(expect.arrayContaining([openTask, coreTask]));
      expect(await tasksOf(ids.other)).not.toContain(openTask);
    }));
});

describe("invitations and notices", () => {
  it("creating an All volunteers meeting invites everyone it includes once (not the creator); invitees once", () =>
    tx(async () => {
      await as(ids.vol);
      const m = await createMeeting({ invitee_ids: [ids.plain] });
      const invited = await notices(m, "meeting_invited");
      expect(people(invited)).toEqual([ids.rd, ids.bm, ids.plain, ids.core, ids.tr].sort());
      expect(invited.find((n) => n.user_id === ids.core)!.payload).toMatchObject({
        audience: "all",
      });
      // The explicit invitee's invitation is the usual one (no audience marker).
      expect(invited.find((n) => n.user_id === ids.plain)!.payload).not.toHaveProperty("audience");
      // The included volunteer's invitation email is bulk (waits first); the invitee's is a normal notice email.
      expect(await noticeMail(m, ids.core, "meeting_invited")).toEqual([
        { priority: 3, payload: expect.objectContaining({ bulk: true }) },
      ]);
      expect((await noticeMail(m, ids.plain, "meeting_invited"))[0]).toMatchObject({ priority: 2 });
    }));

  it("Core team only invites Core team eligible people only", () =>
    tx(async () => {
      await as(ids.bm);
      const m = await createMeeting({ audience: "core" });
      expect(people(await notices(m, "meeting_invited"))).toEqual(
        [ids.rd, ids.core, ids.tr].sort(),
      );
    }));

  it("a recurring series sends one invitation per person; a past meeting none", () =>
    tx(async () => {
      await as(ids.vol);
      const m = await createMeeting({ recurrence: { freq: "weekly", interval: 1, count: 3 } });
      await as(null);
      const series = await q<{ id: string }>(
        "SELECT id FROM meetings WHERE series_id=(SELECT series_id FROM meetings WHERE id=$1)",
        [m],
      );
      expect(series).toHaveLength(3);
      const all = await q<{ user_id: string }>(
        "SELECT user_id FROM notifications WHERE kind='meeting_invited' AND entity_id = ANY($1::uuid[])",
        [series.map((s) => s.id)],
      );
      expect(all.filter((n) => n.user_id === ids.plain)).toHaveLength(1);
      for (const s of series) expect(await viewers(s.id, [ids.plain])).toEqual([ids.plain]);

      await as(ids.vol);
      const past = await createMeeting({
        starts_at: new Date(Date.now() - 2 * day).toISOString(),
        ends_at: new Date(Date.now() - 2 * day + 3600000).toISOString(),
      });
      expect(await notices(past, "meeting_invited")).toEqual([]);
      expect(await viewers(past, [ids.plain])).toEqual([ids.plain]);
    }));

  it("a place change: included people in-app only (no email, no push), explicit invitees as before", () =>
    tx(async () => {
      await as(ids.vol);
      const m = await createMeeting({ invitee_ids: [ids.core] });
      await updateMeeting(m, { location: "Second hall" });
      const changed = await notices(m, "meeting_changed");
      expect(people(changed)).toEqual([ids.rd, ids.bm, ids.plain, ids.core, ids.tr].sort());
      expect(changed.find((n) => n.user_id === ids.plain)!.payload).toMatchObject({
        in_app_only: true,
      });
      expect(await noticeMail(m, ids.plain, "meeting_changed")).toEqual([]);
      expect(await noticeMail(m, ids.core, "meeting_changed")).toHaveLength(1);
      await as(null);
      const push = await one<number>(
        "SELECT count(*)::int v FROM push_outbox o JOIN notifications n ON n.id=o.notification_id WHERE n.entity_id=$1 AND n.kind='meeting_changed' AND n.user_id=$2",
        [m, ids.plain],
      );
      expect(push).toBe(0);
    }));

  it("a cancellation reaches included people by email as usual", () =>
    tx(async () => {
      await as(ids.vol);
      const m = await createMeeting();
      await db.query("SELECT public.set_meeting_status($1, 'cancelled')", [m]);
      expect(people(await notices(m, "meeting_cancelled"))).toEqual(
        [ids.rd, ids.bm, ids.plain, ids.core, ids.tr].sort(),
      );
      expect((await noticeMail(m, ids.plain, "meeting_cancelled"))[0]).toMatchObject({
        priority: 2,
      });
    }));

  it("switching All volunteers to Only me hides it from the branch and tells nobody", () =>
    tx(async () => {
      await as(ids.vol);
      const m = await createMeeting();
      const before = (await notices(m)).length;
      await as(ids.vol);
      await updateMeeting(m, { audience: "private", location: "Elsewhere" });
      expect(await viewers(m, everyone)).toEqual([ids.vol]);
      expect((await notices(m)).length).toBe(before);
    }));

  it("All volunteers → Core team only tells nobody; Core team only → All volunteers invites the newly included only", () =>
    tx(async () => {
      await as(ids.bm);
      const m = await createMeeting();
      const before = (await notices(m)).length;
      await as(ids.bm);
      await updateMeeting(m, { audience: "core" });
      expect((await notices(m)).length).toBe(before);
      expect(await viewers(m, [ids.plain, ids.core])).toEqual([ids.core]);

      await as(ids.bm);
      const c = await createMeeting({ audience: "core" });
      await as(ids.bm);
      await updateMeeting(c, { audience: "all" });
      const invited = await notices(c, "meeting_invited");
      expect(invited.filter((n) => n.user_id === ids.core)).toHaveLength(1);
      expect(invited.filter((n) => n.user_id === ids.plain)).toHaveLength(1);
      expect(invited.filter((n) => n.user_id === ids.vol)).toHaveLength(1);
    }));

  it("switching an old blank meeting to All volunteers invites the people it now includes; existing ones are not re-sent", () =>
    tx(async () => {
      await as(ids.bm);
      const m = await createMeeting();
      await as(null);
      await db.query("UPDATE meetings SET audience=NULL WHERE id=$1", [m]);
      await db.query("DELETE FROM notifications WHERE entity_id=$1", [m]);
      await as(ids.bm);
      await updateMeeting(m, { title: "Committee (renamed)" });
      expect(await notices(m, "meeting_invited")).toEqual([]);
      await as(ids.bm);
      await updateMeeting(m, { audience: "all" });
      expect(people(await notices(m, "meeting_invited"))).toEqual(
        [ids.rd, ids.vol, ids.plain, ids.core, ids.tr].sort(),
      );
    }));
});

describe("the form's count and the email budget", () => {
  it("get_meeting_audience_count: people included without the caller, only for people who can create there", () =>
    tx(async () => {
      await as(ids.vol);
      expect(await one("SELECT public.get_meeting_audience_count($1,'all') v", [ids.b1])).toBe(5);
      expect(await one("SELECT public.get_meeting_audience_count($1,'core') v", [ids.b1])).toBe(4);
      expect(
        await one("SELECT public.get_meeting_audience_count($1,'private') v", [ids.b1]),
      ).toBeNull();
      await as(ids.other);
      expect(
        await one("SELECT public.get_meeting_audience_count($1,'all') v", [ids.b1]),
      ).toBeNull();
      await as(ids.fol);
      expect(
        await one("SELECT public.get_meeting_audience_count($1,'all') v", [ids.b1]),
      ).toBeNull();
      await as(ids.tr);
      expect(
        await one("SELECT public.get_meeting_audience_count($1,'all') v", [ids.b1]),
      ).toBeNull();
    }));

  it("bulk invitation emails wait while fewer than 60 of the day's emails are left; others still go", () =>
    tx(async () => {
      await as(ids.vol);
      const m = await createMeeting({ invitee_ids: [ids.plain] });
      await as(null);
      await db.exec(`INSERT INTO email_outbox (template, to_email, status, sent_at)
        SELECT 'guest_confirm', 'x' || g || '@example.org', 'sent', now() FROM generate_series(1, 230) g`);
      const claimed = await q<{ notification_id: string | null; priority: number }>(
        "SELECT notification_id, priority FROM public.claim_email_batch(100, 5)",
      );
      const bulk = await q<{ id: string }>(
        "SELECT o.id FROM email_outbox o JOIN notifications n ON n.id=o.notification_id WHERE n.entity_id=$1 AND (o.payload->>'bulk')::boolean",
        [m],
      );
      expect(bulk.length).toBeGreaterThan(0);
      expect(claimed.every((c) => c.priority !== 3)).toBe(true);
      expect(claimed.length).toBeGreaterThan(0);
      // With room again (a new day), they go.
      await db.exec(
        "UPDATE email_outbox SET sent_at = now() - interval '2 days' WHERE template='guest_confirm'",
      );
      const later = await q<{ priority: number }>(
        "SELECT priority FROM public.claim_email_batch(100, 5)",
      );
      expect(later.filter((c) => c.priority === 3).length).toBe(bulk.length);
    }));

  it("the new helpers are not callable by clients", () =>
    tx(async () => {
      await as(ids.vol);
      const m = await createMeeting();
      await fails(
        "SELECT public.meeting_rule_members(m) FROM meetings m WHERE id=$1",
        [m],
        /permission denied/,
      );
      await fails("SELECT public.email_bulk_reserve()", [], /permission denied/);
    }));
});
