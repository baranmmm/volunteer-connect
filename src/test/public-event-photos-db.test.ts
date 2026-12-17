import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase } from "./recycle-db-fixture";

// get_public_event_photos (20270112090000_public_event_photos.sql): what a signed-out visitor gets of an event's
// photos. Against every migration in PGlite.
const db = new PGlite();
const id = (n: number) =>
  `${String(n).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const region = id(1),
  branch = id(11);
type Photo = {
  id: string;
  w640: string;
  w1280: string;
  width: number | null;
  height: number | null;
  cover: boolean;
};

async function photos(event: string, role: "anon" | "authenticated" = "anon") {
  await db.exec(`SET ROLE ${role}`);
  try {
    const { rows } = await db.query<{ p: Photo[] }>("SELECT public.get_public_event_photos($1) p", [
      event,
    ]);
    return rows[0]!.p;
  } finally {
    await db.exec("RESET ROLE");
  }
}
/** A published public event in five days, with three ticked photos that have copies (the first is the cover). */
async function newEvent() {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO events (title, organizer, category, scope, branch_id, region_id, status, start_at, end_at, location, audience)
     VALUES ('Photos', 'DS', 'dialogue', 'branch', $1, $2, 'draft', now() + interval '5 days', now() + interval '5 days 2 hours', 'Hall', 'public') RETURNING id`,
    [branch, region],
  );
  const event = rows[0]!.id;
  for (const n of [0, 1, 2]) await addMedia(event, `p${n}.jpg`, n);
  await db.query("UPDATE events SET status = 'published' WHERE id = $1", [event]);
  return event;
}
async function addMedia(event: string, name: string, position: number, kind = "image") {
  const image = kind === "image";
  await db.query(
    `INSERT INTO event_media (event_id, storage_path, kind, position, in_gallery, has_variants, width, height)
     VALUES ($1, $2, $3, $4, $5, $5, $6, $7)`,
    [event, `${event}/${name}`, kind, position, image, image ? 2000 : null, image ? 1500 : null],
  );
}
const set = (event: string, name: string, change: string) =>
  db.query(`UPDATE event_media SET ${change} WHERE storage_path = $1`, [`${event}/${name}`]);
const names = (list: Photo[]) => list.map((p) => p.w640.split("/").pop());

beforeAll(async () => {
  await initializeRecycleDatabase(db);
  await db.exec(`INSERT INTO regions(id, name) VALUES ('${region}', 'Photo Region');
    INSERT INTO branches(id, name, region_id) VALUES ('${branch}', 'Photo Branch', '${region}');`);
}, 60000);
afterAll(async () => db.close());

describe("get_public_event_photos", () => {
  it("gives signed-out visitors the ticked photos in order: the two copies and the size, never the original", async () => {
    const event = await newEvent();
    const list = await photos(event);
    expect(list[0]).toEqual({
      id: expect.any(String),
      w640: `${event}/p0.w640.webp`,
      w1280: `${event}/p0.w1280.webp`,
      width: 2000,
      height: 1500,
      cover: true,
    });
    expect(list.map((p) => p.cover)).toEqual([true, false, false]);
    expect(JSON.stringify(list)).not.toContain(".jpg");
    expect(await photos(event, "authenticated")).toEqual(list);
    await set(event, "p1.jpg", "position = 9");
    expect(names(await photos(event))).toEqual(["p0.w640.webp", "p2.w640.webp", "p1.w640.webp"]);
  });
  it("leaves out photos that are not ticked or have no copies, and files that are not images", async () => {
    const event = await newEvent();
    await set(event, "p0.jpg", "in_gallery = false");
    await set(event, "p1.jpg", "has_variants = false");
    await addMedia(event, "plan.pdf", 3, "pdf");
    expect(names(await photos(event))).toEqual(["p2.w640.webp"]);
    await set(event, "p2.jpg", "in_gallery = false");
    expect(await photos(event)).toEqual([]);
  });
  it("gives nothing for members-only, draft, cancelled or deleted events, meetings and unknown ids", async () => {
    for (const change of [
      "audience = 'members'",
      "status = 'draft'",
      "status = 'cancelled'",
      "deleted_at = now()",
      "category = 'meeting', audience = 'members'",
      "series_template = true",
    ]) {
      const event = await newEvent();
      expect(await photos(event)).toHaveLength(3);
      // Only the function's own rule is under test, so the triggers stay out of the way.
      await db.exec("SET session_replication_role = replica");
      await db.query(`UPDATE events SET ${change} WHERE id = $1`, [event]);
      await db.exec("SET session_replication_role = origin");
      expect(await photos(event), change).toEqual([]);
    }
    expect(await photos(id(999))).toEqual([]);
  });
  it("never gives Media-only photos of the event", async () => {
    const event = await newEvent();
    await db.query(
      "INSERT INTO media_photos (id, branch_id, event_id, storage_path, ready) VALUES ($1, $2, $3, $4, true)",
      [id(500), branch, event, `${branch}/${id(500)}.webp`],
    );
    const list = await photos(event);
    expect(list).toHaveLength(3);
    expect(JSON.stringify(list)).not.toContain(id(500));
  });
  it("gives an occurrence the photos of its series", async () => {
    const holder = await newEvent(),
      occurrence = await newEvent();
    await db.exec("SET session_replication_role = replica");
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO event_series (media_event_id, rule, dtstart_local, title, organizer, category, scope, branch_id, region_id)
       VALUES ($1, 'FREQ=WEEKLY;COUNT=2', now()::timestamp, 'Photos', 'DS', 'dialogue', 'branch', $2, $3) RETURNING id`,
      [holder, branch, region],
    );
    await db.query("DELETE FROM event_media WHERE event_id = $1", [occurrence]);
    await db.query("UPDATE events SET series_id = $1 WHERE id = $2", [rows[0]!.id, occurrence]);
    await db.exec("SET session_replication_role = origin");
    expect((await photos(occurrence)).map((p) => p.w640.split("/")[0])).toEqual([
      holder,
      holder,
      holder,
    ]);
  });
  it("is the only new way in: signed-out visitors still cannot read event_media", async () => {
    await db.exec("SET ROLE anon");
    try {
      await expect(db.query("SELECT 1 FROM event_media")).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec("RESET ROLE");
    }
  });
});
