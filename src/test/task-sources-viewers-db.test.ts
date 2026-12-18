import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase } from "./recycle-db-fixture";

// A task's meeting and decision for everyone who can see the task (20261225090000_task_sources_for_task_viewers.sql),
// against every migration in PGlite: a volunteer of the branch who is not invited gets the meeting's id, title and start
// and the decision text, and may open an All volunteers meeting (can_view true since 20270118090000; the Core team
// case without a link is in core-team-db.test.ts); the manager and a trustee of the branch get can_view true; someone
// who cannot see the task gets nothing; a deleted meeting is left out.
const id = (n: number) => {
  const h = n.toString(16).padStart(2, "0");
  return `${h.repeat(4)}-${h.repeat(2)}-4${h}${h[0]}-8${h}${h[0]}-${h.repeat(6)}`;
};
const ids = {
  region: id(1),
  b1: id(2),
  b2: id(3),
  bm: id(11),
  vol: id(12),
  trustee: id(13),
  other: id(14),
};
type Sources = {
  decisions: { id: string; meeting_id: string; meeting: string; text: string; can_view: boolean }[];
  meetings: { id: string; title: string; starts_at: string; can_view: boolean }[];
};

describe("task sources for everyone who can see the task", () => {
  const db = new PGlite();
  const as = async (user: string | null) => {
    await db.exec("RESET ROLE");
    await db.query(
      "SELECT set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claim.aal','aal1',false)",
      [user ?? ""],
    );
    if (user) await db.exec("SET ROLE authenticated");
  };
  const one = async <T = unknown>(sql: string, params: unknown[] = []) =>
    (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T;
  const sources = () => one<Sources>("SELECT public.list_task_sources() v");
  let meeting = "",
    decision = "",
    task = "",
    direct = "";

  beforeAll(async () => {
    await initializeRecycleDatabase(db);
    const people = [ids.bm, ids.vol, ids.trustee, ids.other];
    await db.exec(`INSERT INTO regions(id,name) VALUES ('${ids.region}','Region');
      INSERT INTO branches(id,name,region_id) VALUES ('${ids.b1}','One','${ids.region}'),('${ids.b2}','Two','${ids.region}');
      INSERT INTO auth.users(id, raw_user_meta_data) SELECT x, jsonb_build_object('full_name','Person '||left(x::text,2),'privacy_notice_version','1.9')
        FROM unnest(ARRAY['${people.join("','")}']::uuid[]) x;
      UPDATE profiles SET status='active';
      UPDATE profiles SET branch_id='${ids.b1}' WHERE id IN ('${ids.bm}','${ids.vol}','${ids.trustee}');
      UPDATE profiles SET branch_id='${ids.b2}' WHERE id='${ids.other}';
      UPDATE user_roles SET role='branch_manager' WHERE user_id='${ids.bm}';
      UPDATE user_roles SET role='trustee' WHERE user_id='${ids.trustee}';`);
    await as(ids.bm);
    meeting = await one<string>("SELECT public.create_meeting($1::jsonb) v", [
      JSON.stringify({
        scope: "branch",
        branch_id: ids.b1,
        title: "Committee",
        starts_at: new Date(Date.now() - 7 * 86400000).toISOString(),
        ends_at: new Date(Date.now() - 7 * 86400000 + 3600000).toISOString(),
        location_type: "in_person",
        location: "Hall",
        audience: "all",
      }),
    ]);
    const item = await one<string>("SELECT public.add_agenda_item($1,$2) v", [meeting, "Iftar"]);
    decision = await one<string>("SELECT public.add_meeting_decision($1,$2) v", [
      item,
      "Book a caterer",
    ]);
    const create = (extra: Record<string, unknown>) =>
      one<string>("SELECT public.create_task($1::jsonb) v", [
        JSON.stringify({ scope: "branch", branch_id: ids.b1, assignee_ids: [ids.vol], ...extra }),
      ]);
    task = await create({ title: "Caterer", decision_id: decision });
    direct = await create({ title: "Chairs" });
    // A meeting's own task (from no decision).
    await as(null);
    await db.query("UPDATE tasks SET meeting_id = $1 WHERE id = $2", [meeting, direct]);
  }, 60000);
  afterAll(() => db.close());

  it("a volunteer of the branch who is not invited gets the meeting and the decision text, and may open it (All volunteers)", async () => {
    await as(ids.vol);
    expect(await one<boolean>("SELECT public.can_view_meeting($1) v", [meeting])).toBe(true);
    const s = await sources();
    expect(s.meetings).toEqual([
      { id: meeting, title: "Committee", starts_at: expect.any(String), can_view: true },
    ]);
    expect(s.decisions).toHaveLength(1);
    expect(s.decisions[0]).toMatchObject({
      id: decision,
      meeting_id: meeting,
      meeting: "Committee",
      text: "Book a caterer",
      can_view: true,
    });
    // Nothing else of the meeting.
    expect(Object.keys(s.meetings[0]!).sort()).toEqual(["can_view", "id", "starts_at", "title"]);
    const detail = await one<Record<string, unknown>>("SELECT public.get_task($1) v", [task]);
    expect(detail).toMatchObject({
      meeting_title: "Committee",
      decision_text: "Book a caterer",
      meeting_can_view: true,
    });
    expect(
      await one<Record<string, unknown>>("SELECT public.get_task($1) v", [direct]),
    ).toMatchObject({ meeting_title: "Committee", decision_text: null, meeting_can_view: true });
    expect(await one("SELECT public.get_meeting($1) v", [meeting])).not.toBeNull();
  });

  it("the manager and a trustee of the branch may open it; someone who cannot see the task gets nothing", async () => {
    await as(ids.bm);
    expect((await sources()).meetings.map((m) => m.can_view)).toEqual([true]);
    expect(await one("SELECT public.get_task($1) v", [task])).toMatchObject({
      meeting_can_view: true,
    });
    await as(ids.trustee);
    const trustee = await sources();
    for (const m of trustee.meetings) expect(m.can_view).toBe(true);
    await as(ids.other);
    expect(await sources()).toEqual({ decisions: [], meetings: [], events: [] });
    expect(await one("SELECT public.get_task($1) v", [task])).toBeNull();
  });

  it("a deleted meeting is left out", async () => {
    await as(null);
    await db.query("UPDATE meetings SET deleted_at = now() WHERE id = $1", [meeting]);
    await as(ids.vol);
    const s = await sources();
    expect(s.meetings).toEqual([]);
    expect(s.decisions).toEqual([]);
    expect(await one("SELECT public.get_task($1) v", [task])).toMatchObject({
      meeting_title: null,
      decision_text: null,
    });
  });
});
