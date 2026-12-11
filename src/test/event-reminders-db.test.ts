import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRIVACY_VERSION, initializeRecycleDatabase } from "./recycle-db-fixture";

// Event reminders (2 days before and on the morning, per-event switch) and the "Can't make it?" cancel link for
// members as well as guests. Against every migration in PGlite, rolled back per test.
const db = new PGlite();
const id = (n: number) =>
  `${String(n).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ids = {
  r1: id(1),
  r2: id(2),
  b1: id(11),
  b2: id(12),
  b3: id(13),
  rd: id(21),
  bm1: id(22),
  vol1: id(23),
  bm3: id(24),
  nc: id(26),
};
type Who = "rd" | "bm1" | "vol1" | "bm3" | "nc" | null;

async function as(user: Who, aal: "aal1" | "aal2" = "aal1") {
  await db.exec("RESET ROLE");
  await db.query(
    "SELECT set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.aal',$2,true)",
    [user ? ids[user] : "", aal],
  );
  if (user) await db.exec("SET LOCAL ROLE authenticated");
}
async function fails(sql: string, params: unknown[], message: string | RegExp) {
  await db.exec("SAVEPOINT sp");
  try {
    await expect(db.query(sql, params)).rejects.toThrow(message);
  } finally {
    await db.exec("ROLLBACK TO SAVEPOINT sp");
  }
}
const tx = (action: () => Promise<void>) => async () => {
  await db.exec("BEGIN");
  try {
    await action();
  } finally {
    await db.exec("ROLLBACK");
  }
};
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows[0]!;
const val = async <T = unknown>(sql: string, params: unknown[] = []) =>
  Object.values(await one<Record<string, T>>(sql, params))[0] as T;
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows;

const START = new Date(Math.floor(Date.now() / 3600000) * 3600000 + 5 * 86400000);
function payload(extra: Record<string, unknown> = {}) {
  return {
    title: "Open evening",
    description: "",
    location: "Hall",
    location_type: "in_person",
    organizer: "Dialogue Society",
    category: "dialogue",
    all_day: false,
    start_at: START.toISOString(),
    end_at: new Date(START.getTime() + 7200000).toISOString(),
    audience: "public",
    scope: "branch",
    branch_id: ids.b1,
    status: "draft",
    registration_enabled: true,
    ...extra,
  };
}
/** A published public branch-1 event created by the branch manager the app's way: draft → image → publish. */
async function publicEvent(extra: Record<string, unknown> = {}): Promise<string> {
  await as("bm1");
  const e = await val<string>("SELECT public.create_event($1::jsonb)", [
    JSON.stringify(payload(extra)),
  ]);
  await val("SELECT public.add_event_media($1, 'image', 'webp', 'cover.webp')", [e]);
  await db.query("SELECT public.update_event($1, $2::jsonb)", [
    e,
    JSON.stringify(payload({ ...extra, status: "published" })),
  ]);
  await as(null);
  return e;
}
/** Service role (server code): RESET ROLE runs as the superuser, which can call the service-only functions. */
const service = () => as(null);
const outbox = (where = "true", params: unknown[] = []) =>
  rows<{
    template: string;
    status: string;
    registration_id: string | null;
    subscriber_id: string | null;
    priority: number;
    payload: Record<string, unknown>;
  }>(
    `SELECT template, status, registration_id, subscriber_id, priority, payload FROM public.email_outbox WHERE ${where} ORDER BY created_at, id`,
    params,
  );
async function guest(event: string, email: string, places = 1, keep = false) {
  await service();
  const r = await val<{ registration_id: string }>(
    "SELECT public.guest_register($1, 'Gita Guest', $2, NULL, $3, $4)",
    [event, email, places, keep],
  );
  return r.registration_id;
}

beforeAll(async () => {
  await initializeRecycleDatabase(db);
  await db.exec(`INSERT INTO regions(id,name) VALUES ('${ids.r1}','Region One'),('${ids.r2}','Region Two');
    INSERT INTO branches(id,name,region_id) VALUES ('${ids.b1}','Branch One','${ids.r1}'),('${ids.b2}','Branch Two','${ids.r1}'),('${ids.b3}','Branch Three','${ids.r2}');`);
  for (const [key, name] of [
    ["rd", "Rita Director"],
    ["bm1", "Ben Manager"],
    ["vol1", "Vera Volunteer"],
    ["bm3", "Bo Manager"],
    ["nc", "Nina Coordinator"],
  ] as const) {
    await db.query(
      "INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES ($1, $2, jsonb_build_object('full_name', $3::text, 'privacy_notice_version', $4::text))",
      [ids[key], `${key}@example.test`, name, PRIVACY_VERSION],
    );
  }
  await db.exec(`UPDATE profiles SET status='active';
    UPDATE profiles SET branch_id='${ids.b1}' WHERE id IN ('${ids.bm1}','${ids.vol1}');
    UPDATE profiles SET branch_id='${ids.b3}' WHERE id='${ids.bm3}';
    UPDATE user_roles SET role='regional_director', region_id='${ids.r1}' WHERE user_id='${ids.rd}';
    UPDATE user_roles SET role='branch_manager' WHERE user_id IN ('${ids.bm1}','${ids.bm3}');
    UPDATE user_roles SET role='national_coordinator' WHERE user_id='${ids.nc}';`);
}, 60000);
afterAll(async () => db.close());

const atLondon = (days: number, time: string) =>
  val<string>(
    `SELECT ((((now() AT TIME ZONE 'Europe/London')::date + ${days}) + time '${time}') AT TIME ZONE 'Europe/London')::text`,
  );
async function eventAt(start: string, extra: Record<string, unknown> = {}) {
  return publicEvent({
    start_at: start,
    end_at: new Date(new Date(start).getTime() + 3600000).toISOString(),
    ...extra,
  });
}
async function register(user: Who, event: string) {
  await as(user);
  await db.query("SELECT public.register_for_event($1)", [event]);
  await service();
  return val<string>("SELECT id FROM public.event_registrations WHERE event_id=$1 AND user_id=$2", [
    event,
    ids[user!],
  ]);
}

describe("event reminders", () => {
  it(
    "two days before (when two_days) and on the morning (when today, only for people registered before that day)",
    tx(async () => {
      const two = await eventAt(await atLondon(2, "18:00"));
      await register("vol1", two);
      // The morning reminder: an event later today (a few minutes ahead, so the test never depends on the hour).
      const soon = await val<string>("SELECT (now() + interval '3 minutes')::text");
      const sameDay = await val<boolean>(
        "SELECT ($1::timestamptz AT TIME ZONE 'Europe/London')::date = (now() AT TIME ZONE 'Europe/London')::date",
        [soon],
      );
      const today = await eventAt(soon);
      const early = await register("vol1", today);
      await register("bm1", today); // registered today: no morning reminder
      await db.query(
        "UPDATE public.event_registrations SET registered_at = now() - interval '3 days' WHERE id=$1",
        [early],
      );
      expect(await val("SELECT public.enqueue_event_reminders()")).toBe(sameDay ? 2 : 1);
      expect(await val("SELECT public.enqueue_event_reminders()")).toBe(0);
      expect(await outbox("template='event_reminder' AND event_id=$1", [two])).toMatchObject([
        { priority: 3, payload: { when: "two_days" } },
      ]);
      if (sameDay)
        expect(await outbox("template='event_reminder' AND event_id=$1", [today])).toMatchObject([
          { registration_id: early, payload: { when: "today" } },
        ]);
    }),
  );

  it(
    "organisers turn reminders off per event: nothing is queued and waiting reminders are skipped",
    tx(async () => {
      const e = await eventAt(await atLondon(2, "18:00"));
      await register("vol1", e);
      expect(await val("SELECT public.enqueue_event_reminders()")).toBe(1);
      await as("vol1");
      await fails(
        "SELECT public.set_event_email_settings($1, '{\"reminders_enabled\": false}')",
        [e],
        "Not allowed",
      );
      await fails("SELECT public.get_event_email_settings($1)", [e], "Not allowed");
      await as("bm1");
      expect(await val("SELECT public.get_event_email_settings($1)", [e])).toEqual({
        reminders_enabled: true,
        thank_you_email_enabled: true,
        no_show_email_enabled: true,
      });
      await fails(
        "SELECT public.set_event_email_settings($1, '{\"other\": true}')",
        [e],
        "Invalid event values",
      );
      expect(
        await val("SELECT public.set_event_email_settings($1, '{\"reminders_enabled\": false}')", [
          e,
        ]),
      ).toEqual({
        reminders_enabled: false,
        thank_you_email_enabled: true,
        no_show_email_enabled: true,
      });
      await service();
      const claimed = await rows<{ template: string; skip_reason: string | null }>(
        "SELECT template, skip_reason FROM public.claim_email_batch(50, 5) WHERE event_id=$1",
        [e],
      );
      expect(claimed.filter((c) => c.template === "event_reminder")).toEqual([
        { template: "event_reminder", skip_reason: "not_due" },
      ]);
      await db.query("DELETE FROM public.email_outbox WHERE event_id=$1", [e]);
      expect(await val("SELECT public.enqueue_event_reminders()")).toBe(0);
    }),
  );
});

describe("the cancel link for members", () => {
  it(
    "a member cancels from the email link: the seat goes to the first on the waitlist, who is emailed",
    tx(async () => {
      const e = await eventAt(await atLondon(5, "18:00"), { capacity: 1 });
      const vera = await register("vol1", e);
      const ben = await register("bm1", e);
      expect(await val("SELECT status FROM public.event_registrations WHERE id=$1", [ben])).toBe(
        "waitlisted",
      );
      const view = await val<Record<string, unknown>>("SELECT public.guest_registration_view($1)", [
        vera,
      ]);
      expect(view).toMatchObject({ status: "registered", full_name: "Vera Volunteer", places: 1 });
      expect(await val("SELECT public.guest_cancel($1)->>'status'", [vera])).toBe("cancelled");
      expect(await val("SELECT public.guest_cancel($1)->>'status'", [vera])).toBe("cancelled"); // idempotent
      expect(
        await one(
          "SELECT status, cancelled_at IS NOT NULL AS at, notice FROM public.event_registrations WHERE id=$1",
          [vera],
        ),
      ).toEqual({ status: "cancelled", at: true, notice: null });
      expect(await val("SELECT status FROM public.event_registrations WHERE id=$1", [ben])).toBe(
        "registered",
      );
      expect(
        await outbox(
          "registration_id=$1 AND template='registration_confirmed' AND status='pending'",
          [ben],
        ),
      ).toMatchObject([{ payload: { status: "registered", promoted: true } }]);
      expect(
        await outbox("registration_id=$1 AND template='registration_cancelled'", [vera]),
      ).toHaveLength(1);
    }),
  );
});
