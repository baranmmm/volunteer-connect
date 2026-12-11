import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase } from "./recycle-db-fixture";

// Walk-ins (20270108090000_walk_ins.sql): added at the door once check-in is open, checked in at once, tickets, "Keep me
// informed", removal. Every migration in PGlite; each test is rolled back.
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
  bm2: id(12),
  vol: id(13),
  vol2: id(14),
  tr: id(15),
  volB2: id(16),
  nc: id(17),
  member: id(18),
};
type Row = Record<string, unknown>;
type Q = { id: string; type: string; label: string; required: boolean; options: string[] };

async function as(user: string | null, aal = "aal1") {
  await db.exec("RESET ROLE");
  await db.query(
    "SELECT set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.aal',$2,true)",
    [user ?? "", aal],
  );
  if (user) await db.exec("SET LOCAL ROLE authenticated");
}
const asNc = () => as(ids.nc, "aal2");
async function one<T = unknown>(sql: string, params: unknown[] = []) {
  const row = (await db.query<{ v: T }>(sql, params)).rows[0];
  return row?.v as T;
}
async function q<T = Row>(sql: string, params: unknown[] = []) {
  return (await db.query<T>(sql, params)).rows;
}
async function fails(sql: string, params: unknown[], message: string) {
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

async function createEvent(by: string, extra: Row = {}, aal = "aal1") {
  await as(by, aal);
  const startAt = await one<string>(
    "SELECT (((now() AT TIME ZONE 'Europe/London')::date + 5 + time '18:00') AT TIME ZONE 'Europe/London')::text v",
  );
  const endAt = await one<string>("SELECT ($1::timestamptz + interval '2 hours')::text v", [
    startAt,
  ]);
  return one<string>("SELECT public.create_event($1::jsonb) v", [
    json({
      title: "Iftar",
      description: "",
      location: "Hall",
      location_type: "in_person",
      online_url: null,
      organizer: "DS",
      category: "dialogue",
      all_day: false,
      start_date: null,
      end_date: null,
      start_at: startAt,
      end_at: endAt,
      capacity: null,
      scope: "branch",
      branch_id: ids.b1,
      status: "published",
      ...extra,
    }),
  ]);
}
/** Moves an event so it started `startedHoursAgo` hours ago and lasts 2 hours. */
async function moveEvent(event: string, startedHoursAgo: number) {
  await as(null);
  // Past and public events are guarded by triggers (cover image, no past end): bypassed for the test setup only.
  await db.exec("SET LOCAL session_replication_role = replica");
  await db.query(
    "UPDATE events SET start_at = now() - make_interval(hours => $2), end_at = now() - make_interval(hours => $2) + interval '2 hours' WHERE id = $1",
    [event, startedHoursAgo],
  );
  await db.exec("SET LOCAL session_replication_role = origin");
}
async function makePublic(event: string) {
  await as(null);
  await db.exec("SET LOCAL session_replication_role = replica");
  await db.query("UPDATE events SET audience='public' WHERE id=$1", [event]);
  await db.exec("SET LOCAL session_replication_role = origin");
}

type TT = {
  id: string;
  name: string;
  booked: number;
  capacity: number | null;
  spots_left: number | null;
  archived: boolean;
};
const settings = async (event: string, collect: boolean, types: unknown[], by = ids.bm) => {
  await as(by);
  return one<{ collect_names: boolean; types: TT[] }>(
    "SELECT public.set_event_ticket_settings($1, $2, $3::jsonb) v",
    [event, collect, json(types)],
  );
};
const book = async (
  user: string,
  event: string,
  tickets: Row | null,
  people: unknown[] | null = null,
) => {
  await as(user);
  return one<{ registration_id: string; status: string }>(
    "SELECT public.register_for_event($1, true, NULL, $2::jsonb, $3::jsonb) v",
    [event, tickets ? json(tickets) : null, people ? json(people) : null],
  );
};
async function guest(event: string, email: string, tickets: Row | null, places = 1) {
  await as(null);
  const r = await one<{ registration_id: string }>(
    "SELECT public.guest_register($1, 'Gita Guest', $2, NULL, $3, false, NULL, NULL, $4::jsonb) v",
    [event, email, places, tickets ? json(tickets) : null],
  );
  await db.query("SELECT public.guest_confirm($1)", [r.registration_id]);
  return r.registration_id;
}
const statusOf = async (reg: string) => {
  await as(null);
  return one<string>("SELECT status v FROM event_registrations WHERE id=$1", [reg]);
};
const maxPlaces = async (event: string, n: number) => {
  await as(null);
  await db.query("UPDATE events SET max_places=$2 WHERE id=$1", [event, n]);
};

const list = async (user: string, event: string) => {
  await as(user);
  return one<{ attendees: Row[] }>("SELECT public.get_event_attendee_list($1) v", [event]);
};

const walkIn = async (by: string, event: string, extra: Row = {}) => {
  await as(by);
  const a = {
    name: "Walter Walk",
    email: null,
    phone: null,
    places: 1,
    tickets: null,
    keep: false,
    branch: null,
    ...extra,
  };
  return one<{ registration_id: string; places: number }>(
    "SELECT public.add_walk_in($1, $2, $3, $4, $5, $6::jsonb, $7, $8) v",
    [
      event,
      a.name,
      a.email,
      a.phone,
      a.places,
      a.tickets ? json(a.tickets) : null,
      a.keep,
      a.branch,
    ],
  );
};
const walkInFails = async (by: string, event: string, extra: Row, message: string) => {
  await as(by);
  const a = { name: "Walter Walk", email: null, places: 1, tickets: null, keep: false, ...extra };
  await fails(
    "SELECT public.add_walk_in($1, $2, $3, NULL, $4, $5::jsonb, $6)",
    [event, a.name, a.email, a.places, a.tickets ? json(a.tickets) : null, a.keep],
    message,
  );
};

describe("walk-ins", () => {
  it("are added once check-in opens, by those who check people in, and are checked in at once", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      await walkInFails(ids.bm, e, {}, "Event has not started");
      await moveEvent(e, 1);
      await walkInFails(ids.vol, e, {}, "Not allowed");
      await walkInFails(ids.bm, e, { name: " " }, "Invalid guest details");
      await walkInFails(ids.bm, e, { email: "nope" }, "Invalid guest details");
      await walkInFails(ids.bm, e, { places: 11 }, "Invalid number of places");
      const w = await walkIn(ids.bm, e, { places: 3, phone: "07000 000000" });
      expect(w.places).toBe(3);
      await as(null);
      expect(
        (
          await q(
            "SELECT status, walk_in, guest, arrived_places, attendance_marked_by FROM event_registrations WHERE id=$1",
            [w.registration_id],
          )
        )[0],
      ).toEqual({
        status: "attended",
        walk_in: true,
        guest: true,
        arrived_places: 3,
        attendance_marked_by: ids.bm,
      });
      expect(
        await one("SELECT email v FROM event_guests WHERE registration_id=$1", [w.registration_id]),
      ).toBeNull();
      // Nothing is emailed; the list marks it; no undo to registered or no-show.
      expect(
        await one<number>("SELECT count(*)::int v FROM email_outbox WHERE registration_id=$1", [
          w.registration_id,
        ]),
      ).toBe(0);
      const row = (await list(ids.bm, e)).attendees.find(
        (a) => a["registration_id"] === w.registration_id,
      );
      expect(row).toMatchObject({
        kind: "guest",
        walk_in: true,
        full_name: "Walter Walk",
        status: "attended",
      });
      await as(ids.bm);
      await fails(
        "SELECT public.mark_attendance($1, 'no_show')",
        [w.registration_id],
        "event_registrations_walk_in_check",
      );
    }));

  it("with ticket types the tickets give the places (members-only too, sales window and capacity not checked)", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      const s = await settings(e, false, [
        { name: "Adult", capacity: 1 },
        {
          name: "Staff",
          members_only: true,
          sales_end: new Date(Date.now() + 3600000).toISOString(),
        },
      ]);
      const [adult, staff] = s.types.map((t) => t.id) as [string, string];
      await book(ids.vol, e, { [adult]: 1 });
      await moveEvent(e, 1);
      await walkInFails(ids.bm, e, {}, "Please choose your tickets");
      await walkInFails(ids.bm, e, { tickets: { [ids.b1]: 1 } }, "Invalid tickets");
      const w = await walkIn(ids.bm, e, { tickets: { [adult]: 2, [staff]: 1 } });
      expect(w.places).toBe(3);
      await as(null);
      expect(
        await q(
          "SELECT ticket_type_id, quantity FROM registration_tickets WHERE registration_id=$1 ORDER BY quantity",
          [w.registration_id],
        ),
      ).toEqual([
        { ticket_type_id: staff, quantity: 1 },
        { ticket_type_id: adult, quantity: 2 },
      ]);
    }));

  it("keep me informed needs an email and sends the subscriber confirmation; an email already booked is refused", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      await makePublic(e);
      await guest(e, "gita@example.com", null);
      await moveEvent(e, 1);
      await walkInFails(ids.bm, e, { keep: true }, "An email is needed to keep them informed");
      await walkInFails(
        ids.bm,
        e,
        { email: "Gita@Example.com" },
        "Already registered for this event",
      );
      await walkIn(ids.bm, e, { email: " Walt@Example.com ", keep: true });
      await as(null);
      const sub = (
        await q<{ id: string; confirmed_at: string | null; source: string }>(
          "SELECT id, confirmed_at, source FROM subscribers WHERE email='walt@example.com'",
        )
      )[0]!;
      expect(sub).toMatchObject({ confirmed_at: null, source: "event_registration" });
      expect(
        await one<string[]>(
          "SELECT array_agg(branch_id::text) v FROM subscriber_branches WHERE subscriber_id=$1",
          [sub.id],
        ),
      ).toEqual([ids.b1]);
      expect(
        await one<number>(
          "SELECT count(*)::int v FROM email_outbox WHERE subscriber_id=$1 AND template='subscriber_confirm'",
          [sub.id],
        ),
      ).toBe(1);
    }));

  it("a confirmed subscriber's history gets the event; removing the walk-in takes it out again", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      await makePublic(e);
      await moveEvent(e, 1);
      await as(null);
      const sub = await one<string>(
        "INSERT INTO subscribers (email, source, confirmed_at) VALUES ('walt@example.com', 'landing', now()) RETURNING id v",
      );
      const w = await walkIn(ids.bm, e, { email: "walt@example.com" });
      await as(null);
      expect(
        await one(
          "SELECT attended v FROM subscriber_events WHERE subscriber_id=$1 AND event_id=$2",
          [sub, e],
        ),
      ).toBe(true);
      const member = await book(ids.vol, (await createEvent(ids.bm)) as string, null);
      await as(ids.bm);
      await fails("SELECT public.remove_walk_in($1)", [member.registration_id], "Not allowed");
      await as(ids.vol);
      await fails("SELECT public.remove_walk_in($1)", [w.registration_id], "Not allowed");
      await as(ids.bm);
      await db.query("SELECT public.remove_walk_in($1)", [w.registration_id]);
      await as(null);
      expect(
        await one<number>("SELECT count(*)::int v FROM event_registrations WHERE id=$1", [
          w.registration_id,
        ]),
      ).toBe(0);
      expect(
        await one<number>("SELECT count(*)::int v FROM subscriber_events WHERE subscriber_id=$1", [
          sub,
        ]),
      ).toBe(0);
    }));
});

beforeAll(async () => {
  await initializeRecycleDatabase(db);
  const people = [
    ids.rd,
    ids.bm,
    ids.bm2,
    ids.vol,
    ids.vol2,
    ids.tr,
    ids.volB2,
    ids.nc,
    ids.member,
  ];
  await db.exec(`INSERT INTO regions(id,name) VALUES ('${ids.region}','Region');
    INSERT INTO branches(id,name,region_id) VALUES ('${ids.b1}','Riverside','${ids.region}'),('${ids.b2}','Hillside','${ids.region}');
    INSERT INTO auth.users(id, raw_user_meta_data) SELECT x, jsonb_build_object('full_name','Person '||left(x::text,2),'privacy_notice_version',public.privacy_notice_version())
      FROM unnest(ARRAY['${people.join("','")}']::uuid[]) x;
    UPDATE profiles SET status='active', branch_id='${ids.b1}';
    UPDATE profiles SET branch_id='${ids.b2}' WHERE id IN ('${ids.bm2}','${ids.volB2}');
    UPDATE profiles SET branch_id=NULL WHERE id IN ('${ids.rd}','${ids.nc}');
    UPDATE user_roles SET role='branch_manager' WHERE user_id IN ('${ids.bm}','${ids.bm2}');
    UPDATE user_roles SET role='trustee' WHERE user_id='${ids.tr}';
    UPDATE user_roles SET role='follower' WHERE user_id='${ids.member}';
    UPDATE user_roles SET role='national_coordinator' WHERE user_id='${ids.nc}';
    UPDATE user_roles SET role='regional_director', region_id='${ids.region}' WHERE user_id='${ids.rd}';`);
}, 60000);
afterAll(async () => db.close());
