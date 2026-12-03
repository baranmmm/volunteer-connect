import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase, PRIVACY_VERSION } from "./recycle-db-fixture";

// Optional meeting place (20261227090000_meeting_place_optional.sql), against every migration in PGlite: "Where" stays
// required, the location (in person) and the link (online) may be empty, a given link must be https, the calendar
// entry follows, other events keep their rules, and the "meeting updated" notice says when a place was added.
// Each test is rolled back.
const db = new PGlite();
const id = (n: number) => {
  const h = n.toString(16).padStart(2, "0");
  return `${h.repeat(4)}-${h.repeat(2)}-4${h}${h[0]}-8${h}${h[0]}-${h.repeat(6)}`;
};
const ids = { region: id(1), b1: id(2), bm: id(10), v1: id(11) };
type Row = Record<string, unknown>;

async function as(user: string | null) {
  await db.exec("RESET ROLE");
  await db.query(
    "SELECT set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.aal','aal1',true)",
    [user ?? ""],
  );
  if (user) await db.exec("SET LOCAL ROLE authenticated");
}
async function one<T = unknown>(sql: string, params: unknown[] = []) {
  return (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T;
}
async function q<T = Row>(sql: string, params: unknown[] = []) {
  return (await db.query<T>(sql, params)).rows;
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
const meeting = (p: Row = {}) =>
  json({
    scope: "branch",
    branch_id: ids.b1,
    title: "Committee",
    starts_at: new Date(Date.now() + 3 * day).toISOString(),
    ends_at: new Date(Date.now() + 3 * day + 3600000).toISOString(),
    audience: "all",
    invitee_ids: [ids.v1],
    ...p,
  });
const create = (p: Row = {}) =>
  one<string>("SELECT public.create_meeting($1::jsonb) v", [meeting(p)]);
const update = (m: string, p: Row) =>
  db.query("SELECT public.update_meeting($1, $2::jsonb)", [m, json(p)]);
const row = (m: string) =>
  q<{
    location_type: string;
    location: string | null;
    online_url: string | null;
    event_id: string;
  }>("SELECT location_type, location, online_url, event_id FROM meetings WHERE id=$1", [m]).then(
    (r) => r[0]!,
  );
/** The invitee's "meeting updated" notices since the last call (what was added, or null), then clears them. */
async function changes(asUser: string | null) {
  await as(null);
  const rows = await q<{ payload: { change?: string } }>(
    "DELETE FROM notifications WHERE user_id=$1 AND kind='meeting_changed' RETURNING payload",
    [ids.v1],
  );
  await as(asUser);
  return rows.map((r) => r.payload.change ?? null);
}

beforeAll(async () => {
  await initializeRecycleDatabase(db);
  await db.exec(`INSERT INTO regions(id,name) VALUES ('${ids.region}','Region');
    INSERT INTO branches(id,name,region_id) VALUES ('${ids.b1}','One','${ids.region}');
    INSERT INTO auth.users(id, raw_user_meta_data) VALUES
      ('${ids.bm}', jsonb_build_object('full_name','Manager','privacy_notice_version','${PRIVACY_VERSION}')),
      ('${ids.v1}', jsonb_build_object('full_name','Volunteer','privacy_notice_version','${PRIVACY_VERSION}'));
    UPDATE profiles SET status='active', branch_id='${ids.b1}';
    UPDATE user_roles SET role='branch_manager' WHERE user_id='${ids.bm}';
    UPDATE user_roles SET role='volunteer' WHERE user_id='${ids.v1}';`);
}, 60000);
afterAll(() => db.close());

describe("optional meeting place", () => {
  it("saves in-person meetings without a location and online meetings without a link; the calendar entry follows", () =>
    tx(async () => {
      await as(ids.bm);
      const inPerson = await create({ location_type: "in_person" });
      const blank = await create({ location_type: "in_person", location: "   " });
      const online = await create({ location_type: "online", online_url: "" });
      expect(await row(inPerson)).toMatchObject({
        location_type: "in_person",
        location: null,
        online_url: null,
      });
      expect(await row(blank)).toMatchObject({ location: null });
      expect(await row(online)).toMatchObject({
        location_type: "online",
        location: null,
        online_url: null,
      });
      await as(null);
      const entries = await q(
        "SELECT location, location_type, online_url, status FROM events WHERE id IN ($1,$2) ORDER BY location_type",
        [(await row(inPerson)).event_id, (await row(online)).event_id],
      );
      expect(entries).toEqual([
        { location: "", location_type: "in_person", online_url: null, status: "published" },
        { location: "", location_type: "online", online_url: null, status: "published" },
      ]);
    }));

  it("still requires Where, and a given link must be https; in-person meetings keep no link", () =>
    tx(async () => {
      await as(ids.bm);
      await fails(
        "SELECT public.create_meeting($1::jsonb)",
        [meeting({ location_type: "elsewhere" })],
        "Not allowed",
      );
      await fails(
        "SELECT public.create_meeting($1::jsonb)",
        [meeting({ location_type: "online", online_url: "http://example.org/x" })],
        "Online link must start with https://",
      );
      const m = await create({
        location_type: "in_person",
        online_url: "https://example.org/ignored",
      });
      expect((await row(m)).online_url).toBeNull();
      await as(null);
      // The table rule agrees with the functions.
      await fails(
        "UPDATE meetings SET location_type='online', online_url='ftp://x' WHERE id=$1",
        [m],
        "meetings_place",
      );
      await fails(
        "UPDATE meetings SET online_url='https://x.org' WHERE id=$1",
        [m],
        "meetings_place",
      );
      await db.query(
        "UPDATE meetings SET location_type='online', location=NULL, online_url=NULL WHERE id=$1",
        [m],
      );
    }));

  it("tells invitees when a link or location is added to an empty place, not when an existing one changes", () =>
    tx(async () => {
      await as(ids.bm);
      const online = await create({ location_type: "online" });
      await update(online, { online_url: "https://meet.example.org/a" });
      expect(await changes(ids.bm)).toEqual(["link_added"]);
      await update(online, { online_url: "https://meet.example.org/b" });
      expect(await changes(ids.bm)).toEqual([null]);
      const room = await create({ location_type: "in_person" });
      await update(room, { location: "Hall" });
      expect(await changes(ids.bm)).toEqual(["location_added"]);
      await update(room, { location: "Room 2" });
      expect(await changes(ids.bm)).toEqual([null]);
      await update(room, { location_type: "online", online_url: "https://meet.example.org/c" });
      expect(await changes(ids.bm)).toEqual(["link_added"]);
    }));

  it("a place added on the meeting's calendar entry reaches the meeting, with the same notice", () =>
    tx(async () => {
      await as(ids.bm);
      const m = await create({ location_type: "in_person" });
      const event = (await row(m)).event_id;
      await as(null);
      await db.query("UPDATE events SET location='Community Hall' WHERE id=$1", [event]);
      expect((await row(m)).location).toBe("Community Hall");
      expect(await changes(null)).toEqual(["location_added"]);
    }));

  it("other events keep requiring a place to publish", () =>
    tx(async () => {
      await as(ids.bm);
      const start = new Date(Date.now() + 5 * day).toISOString();
      const end = new Date(Date.now() + 5 * day + 3600000).toISOString();
      const base = {
        title: "Dialogue evening",
        start_at: start,
        end_at: end,
        all_day: false,
        category: "dialogue",
        scope: "branch",
        branch_id: ids.b1,
        audience: "members",
        status: "published",
        organizer: "Branch",
      };
      await fails(
        "SELECT public.create_event($1::jsonb)",
        [json({ ...base, location_type: "in_person", location: "" })],
        "Required publish fields missing",
      );
      await fails(
        "SELECT public.create_event($1::jsonb)",
        [json({ ...base, location_type: "online", online_url: "" })],
        "Required publish fields missing",
      );
    }));
});
