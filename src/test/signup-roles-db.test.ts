import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase, PRIVACY_VERSION } from "./recycle-db-fixture";

// Shorter sign-up, roles chosen by the Branch Manager (20261223090000_signup_roles_by_manager.sql), against every
// migration in PGlite: the join notice, followers on the Branch Manager's Users page, Follower/Volunteer/Trustee in any
// direction for their branch, the role-change notice, and the one-step volunteer request.
const id = (n: number) => {
  const h = n.toString(16).padStart(2, "0");
  return `${h.repeat(4)}-${h.repeat(2)}-4${h}${h[0]}-8${h}${h[0]}-${h.repeat(6)}`;
};
const ids = {
  region: id(1),
  b1: id(2),
  b2: id(3),
  bm1: id(11),
  bm2: id(12),
  rd: id(13),
  vol1: id(14),
  nc: id(15),
};
type Row = Record<string, unknown>;

describe("sign-up and roles chosen by the Branch Manager", () => {
  const db = new PGlite();
  const as = async (user: string | null) => {
    await db.exec("RESET ROLE");
    await db.query(
      "SELECT set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claim.aal','aal2',false)",
      [user ?? ""],
    );
    if (user) await db.exec("SET ROLE authenticated");
  };
  const q = async <T = Row>(sql: string, params: unknown[] = []) =>
    (await db.query<T>(sql, params)).rows;
  const one = async <T = unknown>(sql: string, params: unknown[] = []) =>
    (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T;
  const fails = async (sql: string, params: unknown[], message: RegExp) =>
    expect(db.query(sql, params)).rejects.toThrow(message);
  let n = 100;
  /** A real sign-up: a follower of the branch, no phone. */
  const signUp = async (name: string, branch: string, extra: Record<string, unknown> = {}) => {
    const uid = id(++n);
    await as(null);
    await db.query(
      "INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES ($1, $2, $3::jsonb)",
      [
        uid,
        `${name.toLowerCase().replace(/\W/g, "")}${n}@example.org`,
        JSON.stringify({
          full_name: name,
          branch_id: branch,
          preferred_language: "en",
          privacy_notice_version: PRIVACY_VERSION,
          updates_email_consent: false,
          follower: true,
          ...extra,
        }),
      ],
    );
    return uid;
  };
  const noticesOf = (user: string) =>
    q<{ kind: string; title: string; link: string; entity_id: string; payload: Row }>(
      "SELECT kind, title, link, entity_id, payload FROM notifications WHERE user_id=$1 ORDER BY created_at, id",
      [user],
    );
  const roleOf = (user: string) =>
    one<string>(
      "SELECT string_agg(role::text, ',' ORDER BY role) v FROM user_roles WHERE user_id=$1",
      [user],
    );
  const setRole = (target: string, role: string) =>
    db.query("SELECT public.set_user_role($1, $2::public.app_role)", [target, role]);

  beforeAll(async () => {
    await initializeRecycleDatabase(db);
    const staff = [ids.bm1, ids.bm2, ids.rd, ids.vol1, ids.nc];
    await db.exec(`INSERT INTO regions(id,name) VALUES ('${ids.region}','Region');
      INSERT INTO branches(id,name,region_id) VALUES ('${ids.b1}','Medway Test','${ids.region}'),('${ids.b2}','Leeds Test','${ids.region}');
      INSERT INTO auth.users(id, raw_user_meta_data) SELECT x, jsonb_build_object('full_name','Staff '||left(x::text,2),'privacy_notice_version','${PRIVACY_VERSION}')
        FROM unnest(ARRAY['${staff.join("','")}']::uuid[]) x;
      UPDATE profiles SET status='active';
      UPDATE profiles SET branch_id='${ids.b1}' WHERE id IN ('${ids.bm1}','${ids.vol1}');
      UPDATE profiles SET branch_id='${ids.b2}' WHERE id='${ids.bm2}';
      UPDATE user_roles SET role='branch_manager' WHERE user_id IN ('${ids.bm1}','${ids.bm2}');
      UPDATE user_roles SET role='regional_director', region_id='${ids.region}' WHERE user_id='${ids.rd}';
      UPDATE user_roles SET role='national_coordinator' WHERE user_id='${ids.nc}';`);
  }, 60000);
  afterAll(() => db.close());

  it("sign-up: a follower of the branch without a phone; the branch's Branch Managers are told", async () => {
    const amy = await signUp("Amy Arrival", ids.b1);
    await as(null);
    expect(await q("SELECT phone, branch_id, status FROM profiles WHERE id=$1", [amy])).toEqual([
      { phone: null, branch_id: null, status: "active" },
    ]);
    expect(await roleOf(amy)).toBe("follower");
    expect(
      await one("SELECT branch_id v FROM user_followed_branches WHERE user_id=$1", [amy]),
    ).toBe(ids.b1);
    const notice = (await noticesOf(ids.bm1)).find((x) => x.entity_id === amy)!;
    expect(notice).toMatchObject({
      kind: "member_joined",
      title: "Amy Arrival",
      link: `/users/${amy}`,
    });
    expect(notice.payload).toMatchObject({ branch: "Medway Test" });
    expect(await one("SELECT public.notification_type('member_joined') v")).toBe("review");
    // Other branches' managers, the director and the National Coordinator are not told.
    for (const other of [ids.bm2, ids.rd, ids.nc])
      expect((await noticesOf(other)).filter((x) => x.entity_id === amy)).toEqual([]);
  });

  it("the Branch Manager sees their branch's followers (profile and role), nobody else's", async () => {
    const ben = await signUp("Ben Follower", ids.b1);
    const lee = await signUp("Lee Leeds", ids.b2);
    await as(ids.bm1);
    const seen = (await q<{ id: string }>("SELECT id FROM profiles")).map((r) => r.id);
    expect(seen).toContain(ben);
    expect(seen).not.toContain(lee);
    expect(await q("SELECT role FROM user_roles WHERE user_id=$1", [ben])).toEqual([
      { role: "follower" },
    ]);
    await as(ids.bm2);
    expect(await q("SELECT id FROM profiles WHERE id=$1", [ben])).toEqual([]);
    await as(ids.vol1);
    expect(await q("SELECT id FROM profiles WHERE id=$1", [ben])).toEqual([]);
    // Directors and the National Coordinator: unchanged (followers stay counts only).
    for (const who of [ids.rd, ids.nc]) {
      await as(who);
      expect(await q("SELECT id FROM profiles WHERE id=$1", [ben])).toEqual([]);
    }
  });

  it("Follower → Volunteer → Trustee → Follower by the Branch Manager, audited and notified", async () => {
    const cem = await signUp("Cem Candidate", ids.b1);
    await as(cem);
    const app = await one<string>("SELECT public.submit_volunteer_application($1::jsonb) v", [
      JSON.stringify({ branch_id: ids.b1 }),
    ]);
    await as(ids.bm1);
    await setRole(cem, "volunteer");
    await as(null);
    expect(await roleOf(cem)).toBe("volunteer");
    expect(await one("SELECT branch_id v FROM profiles WHERE id=$1", [cem])).toBe(ids.b1);
    expect(await one("SELECT status v FROM volunteer_applications WHERE id=$1", [app])).toBe(
      "approved",
    );
    await as(ids.bm1);
    await setRole(cem, "trustee");
    await setRole(cem, "follower");
    await as(null);
    expect(await roleOf(cem)).toBe("follower");
    expect(await one("SELECT branch_id v FROM profiles WHERE id=$1", [cem])).toBeNull();
    expect(
      await one("SELECT branch_id v FROM user_followed_branches WHERE user_id=$1", [cem]),
    ).toBe(ids.b1);
    expect(
      await q(
        "SELECT action::text, old_value, new_value FROM user_audit_log WHERE target_id=$1 ORDER BY created_at, action",
        [cem],
      ),
    ).toEqual([
      { action: "branch_change", old_value: null, new_value: ids.b1 },
      { action: "role_change", old_value: "follower", new_value: "volunteer" },
      { action: "role_change", old_value: "volunteer", new_value: "trustee" },
      { action: "branch_change", old_value: ids.b1, new_value: null },
      { action: "role_change", old_value: "trustee", new_value: "follower" },
    ]);
    const notices = (await noticesOf(cem)).filter((x) => x.kind === "role_changed");
    expect(notices.map((x) => x.payload["role"])).toEqual(["volunteer", "trustee", "follower"]);
    expect(notices[0]!.payload).toMatchObject({ previous: "follower", branch: "Medway Test" });
    expect(await one("SELECT public.notification_type('role_changed') v")).toBe("request_decided");
    // Seen again as a follower of the branch.
    await as(ids.bm1);
    expect(await q("SELECT id FROM profiles WHERE id=$1", [cem])).toEqual([{ id: cem }]);
  });

  it("what a Branch Manager cannot do", async () => {
    const dan = await signUp("Dan Leeds", ids.b2);
    const eve = await signUp("Eve Medway", ids.b1);
    await as(ids.bm1);
    await fails("SELECT public.set_user_role($1,'volunteer')", [dan], /cannot manage this user/);
    await fails(
      "SELECT public.set_user_role($1,'branch_manager')",
      [eve],
      /Follower, Volunteer or Trustee/,
    );
    await fails("SELECT public.set_user_role($1,'volunteer')", [ids.bm1], /your own role/);
    await fails(
      "SELECT public.set_user_role($1,'follower')",
      [ids.bm2],
      /Follower, Volunteer or Trustee|cannot manage/,
    );
    // Directors keep their choices; Follower stays a Branch Manager choice.
    await as(ids.rd);
    await fails("SELECT public.set_user_role($1,'follower')", [ids.vol1], /cannot be assigned/);
    await as(null);
    expect(await roleOf(dan)).toBe("follower");
    expect(await roleOf(eve)).toBe("follower");
  });

  it("I'd like to volunteer: an optional note, at most 500 characters; earlier app versions still work", async () => {
    const fay = await signUp("Fay Note", ids.b1);
    await as(fay);
    await fails(
      "SELECT public.submit_volunteer_application($1::jsonb)",
      [JSON.stringify({ branch_id: ids.b1, note: "x".repeat(501) })],
      /at most 500/,
    );
    const appId = await one<string>("SELECT public.submit_volunteer_application($1::jsonb) v", [
      JSON.stringify({ branch_id: ids.b1, note: "  I can help with events  " }),
    ]);
    expect(
      await q("SELECT motivation, time_commitment FROM volunteer_applications WHERE id=$1", [
        appId,
      ]),
    ).toEqual([{ motivation: "I can help with events", time_commitment: null }]);
    await db.query("SELECT public.withdraw_volunteer_application($1)", [appId]);
    // Earlier app versions send the three questions: checked as before.
    await fails(
      "SELECT public.submit_volunteer_application($1::jsonb)",
      [
        JSON.stringify({
          branch_id: ids.b1,
          motivation: "short",
          time_commitment: "more",
          commitment: true,
        }),
      ],
      /30 to 500/,
    );
    const old = await one<string>("SELECT public.submit_volunteer_application($1::jsonb) v", [
      JSON.stringify({
        branch_id: ids.b1,
        motivation: "I would like to help at events and with the newsletter.",
        time_commitment: "more",
        commitment: true,
      }),
    ]);
    expect(old).toBeTruthy();
    // No note: an empty request, shown to the reviewers without a motivation.
    await db.query("SELECT public.withdraw_volunteer_application($1)", [old]);
    const bare = await one<string>("SELECT public.submit_volunteer_application($1::jsonb) v", [
      JSON.stringify({ branch_id: ids.b1 }),
    ]);
    await as(ids.bm1);
    const open = await one<{ id: string; motivation: string | null }[]>(
      "SELECT public.list_volunteer_applications('open') v",
    );
    expect(open.find((a) => a.id === bare)).toMatchObject({ motivation: null });
  });

  it("grants: the follower check is for signed-in people only", async () => {
    await as(null);
    expect(
      await one(
        "SELECT has_function_privilege('anon','public.can_see_branch_follower(uuid,uuid)','EXECUTE') v",
      ),
    ).toBe(false);
    expect(
      await one(
        "SELECT has_function_privilege('authenticated','public.can_see_branch_follower(uuid,uuid)','EXECUTE') v",
      ),
    ).toBe(true);
    // It answers only for the caller.
    await as(ids.bm2);
    const ben = await one<string>("SELECT id v FROM profiles WHERE full_name='Ben Follower'");
    expect(ben).toBeUndefined();
    expect(await one("SELECT public.can_see_branch_follower($1, $2) v", [ids.bm1, id(102)])).toBe(
      false,
    );
  });
});
