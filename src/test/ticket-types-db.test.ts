import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase } from "./recycle-db-fixture";

// Ticket types (20270106090000_ticket_types.sql): organiser settings, booking with tickets and people, capacity per
// type and for the event (counting types only), the waitlist, General admission for earlier bookings, guests, group
// check-in and mailing segments. Every migration in PGlite; each test is rolled back.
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

describe("ticket types", () => {
  it("organisers save types; members-only and sales window apply; a capacity cannot go below the places booked", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      await makePublic(e);
      await maxPlaces(e, 6);
      await as(ids.vol);
      await fails(
        "SELECT public.set_event_ticket_settings($1, false, '[]'::jsonb)",
        [e],
        "Not allowed",
      );
      let s = await settings(e, false, [
        { name: " Adult ", price_pence: 1000, capacity: 3 },
        { name: "Child", max_per_booking: 2 },
        { name: "Staff", members_only: true },
        { name: "Later", sales_start: new Date(Date.now() + 86400000).toISOString() },
      ]);
      expect(s.types.map((t) => [t.name, t.capacity])).toEqual([
        ["Adult", 3],
        ["Child", null],
        ["Staff", null],
        ["Later", null],
      ]);
      const [adult, child, staff, later] = s.types.map((t) => t.id) as [
        string,
        string,
        string,
        string,
      ];
      // A follower may not book members-only types; nobody books before the sales window.
      await as(ids.member);
      await fails(
        "SELECT public.register_for_event($1, true, NULL, $2::jsonb)",
        [e, json({ [staff]: 1 })],
        "Invalid tickets",
      );
      await fails(
        "SELECT public.register_for_event($1, true, NULL, $2::jsonb)",
        [e, json({ [later]: 1 })],
        "Ticket sales are closed",
      );
      await fails(
        "SELECT public.register_for_event($1, true, NULL, $2::jsonb)",
        [e, json({ [child]: 3 })],
        "Too many tickets of one type",
      );
      await fails(
        "SELECT public.register_for_event($1, true, NULL, NULL)",
        [e],
        "Please choose your tickets",
      );
      const r = await book(ids.vol, e, { [adult]: 2, [staff]: 1 });
      expect(r.status).toBe("registered");
      await as(null);
      expect(
        await one("SELECT places v FROM event_registrations WHERE id=$1", [r.registration_id]),
      ).toBe(3);
      // Capacity below the booked places is refused; equal is fine.
      await as(ids.bm);
      await fails(
        "SELECT public.set_event_ticket_settings($1, false, $2::jsonb)",
        [
          e,
          json([
            { id: adult, name: "Adult", capacity: 1 },
            { id: child, name: "Child" },
            { id: staff, name: "Staff" },
          ]),
        ],
        "Ticket capacity is below the places booked",
      );
      s = await settings(e, false, [{ id: adult, name: "Adult", capacity: 2 }]);
      // Booked types left out are archived (still listed); the unbooked ones are deleted.
      expect(s.types.map((t) => [t.name, t.archived, t.booked])).toEqual([
        ["Adult", false, 2],
        ["Staff", true, 1],
      ]);
    }));

  it("bookings need room in their type and (counting types only) in the event; the waitlist moves in when both have room", () =>
    tx(async () => {
      const e = await createEvent(ids.bm, { capacity: 3 });
      await maxPlaces(e, 4);
      const s = await settings(e, false, [
        { name: "Adult", capacity: 2 },
        { name: "Infant", counts_toward_capacity: false, capacity: 2 },
      ]);
      const [adult, infant] = s.types.map((t) => t.id) as [string, string];
      const a = await book(ids.vol, e, { [adult]: 2, [infant]: 2 });
      expect(a.status).toBe("registered");
      // Adult is full (2 of 2) though the event has a place left: waitlisted.
      const b = await book(ids.vol2, e, { [adult]: 1 });
      expect(b.status).toBe("waitlisted");
      // Infants never use the event's places, but their own capacity is full.
      const c = await book(ids.tr, e, { [infant]: 1 });
      expect(c.status).toBe("waitlisted");
      await as(ids.vol);
      expect(
        await one<{ spots_left: number }>("SELECT public.get_event_registration_summary($1) v", [
          e,
        ]),
      ).toMatchObject({
        registered_count: 2,
        spots_left: 1,
        my_places: 4,
      });
      // The first booking cancels: the waitlist moves in, first come first served.
      await db.query("SELECT public.cancel_registration($1)", [e]);
      expect(await statusOf(b.registration_id)).toBe("registered");
      expect(await statusOf(c.registration_id)).toBe("registered");
    }));

  it("the first types on an event with bookings make those bookings General admission", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      const r = await book(ids.vol, e, null);
      const s = await settings(e, false, [{ name: "Adult" }]);
      expect(s.types.map((t) => [t.name, t.booked])).toEqual([
        ["Adult", 0],
        ["General admission", 1],
      ]);
      const l = await list(ids.bm, e);
      const row = (l.attendees as unknown as { registration_id: string; tickets: Row[] }[]).find(
        (a) => a.registration_id === r.registration_id,
      );
      expect(row?.tickets).toMatchObject([{ name: "General admission", quantity: 1 }]);
    }));

  it("guests: tickets give the places; members-only types are refused", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      await makePublic(e);
      await maxPlaces(e, 5);
      const s = await settings(e, false, [
        { name: "Adult" },
        { name: "Staff", members_only: true },
      ]);
      const [adult, staff] = s.types.map((t) => t.id) as [string, string];
      const g = await guest(e, "gita@example.test", { [adult]: 3 });
      await as(null);
      expect(await one("SELECT places v FROM event_registrations WHERE id=$1", [g])).toBe(3);
      expect(
        await one("SELECT (public.email_event_context($1)->'registration'->'tickets') v", [g]),
      ).toMatchObject([{ name: "Adult", quantity: 3 }]);
      await fails(
        "SELECT public.guest_register($1, 'Gil', 'gil@example.test', NULL, 1, false, NULL, NULL, $2::jsonb)",
        [e, json({ [staff]: 1 })],
        "Invalid tickets",
      );
      expect(
        await one("SELECT public.guest_event_ticket_options($1)->'types' v", [e]),
      ).toHaveLength(1);
    }));

  it("collect names: a name per place, ticket types adding up, per-person questions only then", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      await maxPlaces(e, 3);
      await as(ids.bm);
      const qs = await one<Q[]>("SELECT public.set_event_questions($1, $2::jsonb) v", [
        e,
        json([
          { type: "short_text", label: "Company" },
          {
            type: "single_choice",
            label: "Meal",
            options: ["Meat", "Veg"],
            required: true,
            per_person: true,
          },
        ]),
      ]);
      const meal = qs[1]!.id;
      const s = await settings(e, true, [{ name: "Adult" }, { name: "Child" }]);
      const [adult, child] = s.types.map((t) => t.id) as [string, string];
      await as(ids.vol);
      await fails(
        "SELECT public.register_for_event($1, true, NULL, $2::jsonb)",
        [e, json({ [adult]: 1, [child]: 1 })],
        "Please name every person",
      );
      await fails(
        "SELECT public.register_for_event($1, true, NULL, $2::jsonb, $3::jsonb)",
        [
          e,
          json({ [adult]: 1, [child]: 1 }),
          json([
            { name: "Ann", ticket_type_id: adult, answers: { [meal]: "Meat" } },
            { name: "Bo", ticket_type_id: adult, answers: { [meal]: "Veg" } },
          ]),
        ],
        "Invalid people",
      );
      await fails(
        "SELECT public.register_for_event($1, true, NULL, $2::jsonb, $3::jsonb)",
        [e, json({ [adult]: 1 }), json([{ name: "Ann", ticket_type_id: adult }])],
        "Please answer every required question",
      );
      const r = await book(ids.vol, e, { [adult]: 1, [child]: 1 }, [
        { name: "Ann", ticket_type_id: adult, answers: { [meal]: "Meat" } },
        { name: " Bo ", ticket_type_id: child, answers: { [meal]: "Veg" } },
      ]);
      const l = await list(ids.bm, e);
      const row = (l.attendees as unknown as { registration_id: string; people: Row[] }[]).find(
        (a) => a.registration_id === r.registration_id,
      );
      expect(row?.people.map((p) => [p["full_name"], p["ticket_type_id"], p["answers"]])).toEqual([
        ["Ann", adult, { [meal]: "Meat" }],
        ["Bo", child, { [meal]: "Veg" }],
      ]);
      // A per-person question is not a booking question.
      await as(ids.vol2);
      await fails(
        "SELECT public.register_for_event($1, true, $2::jsonb, $3::jsonb, $4::jsonb)",
        [
          e,
          json({ [meal]: "Meat" }),
          json({ [adult]: 1 }),
          json([{ name: "Cy", ticket_type_id: adult, answers: { [meal]: "Veg" } }]),
        ],
        "Invalid answer",
      );
      // Settings off: no names, no per-person questions.
      await settings(e, false, [
        { id: adult, name: "Adult" },
        { id: child, name: "Child" },
      ]);
      expect((await book(ids.vol2, e, { [adult]: 1 })).status).toBe("registered");
    }));

  it("group check-in: some places now, the rest later; named people ticked; whole-booking check-in marks all", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      await maxPlaces(e, 4);
      const s = await settings(e, false, [{ name: "Adult" }]);
      const adult = s.types[0]!.id;
      const r = await book(ids.vol, e, { [adult]: 4 });
      await moveEvent(e, -1);
      await as(ids.bm);
      let c = await one<Row>("SELECT public.check_in_places($1, 3) v", [r.registration_id]);
      expect(c).toMatchObject({ status: "attended", places: 4, arrived_places: 3 });
      c = await one<Row>("SELECT public.check_in_places($1, 4) v", [r.registration_id]);
      expect(c).toMatchObject({ arrived_places: 4 });
      await fails(
        "SELECT public.check_in_places($1, 5)",
        [r.registration_id],
        "Invalid number of places",
      );
      c = await one<Row>("SELECT public.check_in_places($1, 0) v", [r.registration_id]);
      expect(c).toMatchObject({ status: "registered", arrived_places: null });
      await db.query("SELECT public.mark_attendance($1, 'attended')", [r.registration_id]);
      expect((await list(ids.bm, e)).attendees[0]).toMatchObject({
        status: "attended",
        arrived_places: 4,
      });
      // A volunteer without access cannot check in.
      await as(ids.vol2);
      await fails("SELECT public.check_in_places($1, 1)", [r.registration_id], "Not allowed");
    }));

  it("group check-in by name", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      await maxPlaces(e, 2);
      const s = await settings(e, true, [{ name: "Adult" }]);
      const adult = s.types[0]!.id;
      const r = await book(ids.vol, e, { [adult]: 2 }, [
        { name: "Ann", ticket_type_id: adult },
        { name: "Bo", ticket_type_id: adult },
      ]);
      await moveEvent(e, -1);
      await as(ids.bm);
      const people = await one<{ id: string; full_name: string }[]>(
        "SELECT public.get_event_attendee_list($1)->'attendees'->0->'people' v",
        [e],
      );
      const c = await one<{
        arrived_places: number;
        people: { full_name: string; arrived_at: string | null }[];
      }>("SELECT public.check_in_places($1, NULL, $2::uuid[]) v", [
        r.registration_id,
        [people[1]!.id],
      ]);
      expect(c.arrived_places).toBe(1);
      expect(c.people.map((p) => [p.full_name, p.arrived_at !== null])).toEqual([
        ["Ann", false],
        ["Bo", true],
      ]);
    }));

  it("mailing list segments filter by ticket type booked", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      await makePublic(e);
      const s = await settings(e, false, [{ name: "Adult" }, { name: "Child" }]);
      const [adult, child] = s.types.map((t) => t.id) as [string, string];
      await as(null);
      expect(
        await one("SELECT public.mailing_filter_clean($1, $2::jsonb) v", [
          ids.b1,
          json({ ticket_types: [child, adult] }),
        ]),
      ).toEqual({
        ticket_types: [adult, child].sort(),
      });
      await fails(
        "SELECT public.mailing_filter_clean($1, $2::jsonb)",
        [ids.b1, json({ ticket_types: [ids.b1] })],
        "Invalid segment",
      );
    }));

  it("segment chips: the mailing list's managers read the event and type names of public events", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      await makePublic(e);
      const s = await settings(e, false, [{ name: "Adult" }, { name: "Child" }]);
      const [adult] = s.types.map((t) => t.id) as [string, string];
      const members = await createEvent(ids.bm);
      const m = await settings(members, false, [{ name: "Staff" }]);
      await as(ids.bm);
      expect(
        await one("SELECT public.get_ticket_type_labels($1::uuid[]) v", [[adult, m.types[0]!.id]]),
      ).toEqual([{ id: adult, name: "Adult", event_id: e, event_title: "Iftar" }]);
      // A type removed after it was booked keeps its label.
      await book(ids.vol, e, { [adult]: 1 });
      await settings(e, false, [{ id: s.types[1]!.id, name: "Child" }]);
      await as(ids.bm);
      expect(
        await one<Row[]>("SELECT public.get_ticket_type_labels($1::uuid[]) v", [[adult]]),
      ).toHaveLength(1);
      await as(ids.vol);
      await fails("SELECT public.get_ticket_type_labels($1::uuid[])", [[adult]], "Not allowed");
    }));
});

describe("recurring series", () => {
  const seriesData = (startAt: string) =>
    json({
      title: "Weekly",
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
      end_at: startAt.replace(/ 18:00:00/, " 19:00:00"),
      capacity: null,
      scope: "branch",
      branch_id: ids.b1,
      status: "published",
    });

  it("the template holds ticket types (no sales window) and new occurrences get a copy", () =>
    tx(async () => {
      await as(ids.bm);
      const startAt = await one<string>(
        "SELECT (((now() AT TIME ZONE 'Europe/London')::date + 7 + time '18:00') AT TIME ZONE 'Europe/London')::text v",
      );
      const s = await one<{ series_id: string; event_id: string }>(
        "SELECT public.create_series($1::jsonb, 'FREQ=WEEKLY;COUNT=3') v",
        [seriesData(startAt)],
      );
      await as(null);
      const template = await one<string>("SELECT media_event_id v FROM event_series WHERE id=$1", [
        s.series_id,
      ]);
      await as(ids.bm);
      await fails(
        "SELECT public.set_event_ticket_settings($1, true, $2::jsonb)",
        [
          template,
          json([{ name: "Early", sales_end: new Date(Date.now() + 86400000).toISOString() }]),
        ],
        "Invalid ticket types",
      );
      const t = await settings(template, true, [
        { name: "Adult", price_pence: 500, capacity: 20 },
        { name: "Old" },
      ]);
      expect(t.collect_names).toBe(true);
      await settings(template, true, [
        { id: t.types[0]!.id, name: "Adult", price_pence: 500, capacity: 20 },
      ]);
      await as(null);
      await db.query(
        "INSERT INTO event_questions (event_id, position, type, label, required, per_person) VALUES ($1, 0, 'short_text', 'Diet', false, true)",
        [template],
      );
      // A new time regenerates the occurrences: they copy the live types, the setting and per-person questions.
      await as(ids.bm);
      await db.query("SELECT public.update_series_event($1,'all',$2::jsonb)", [
        s.event_id,
        seriesData(startAt)
          .replace(/ 18:00:00/g, " 17:00:00")
          .replace(/ 19:00:00/g, " 18:00:00"),
      ]);
      await as(null);
      const rows = await q<{ collect: boolean; types: string[]; per: boolean[] }>(
        `SELECT e.collect_names collect,
           ARRAY(SELECT name || ':' || price_pence || ':' || capacity FROM event_ticket_types t WHERE t.event_id = e.id) types,
           ARRAY(SELECT per_person FROM event_questions x WHERE x.event_id = e.id) per
         FROM events e WHERE e.series_id=$1 AND e.deleted_at IS NULL AND NOT e.series_template`,
        [s.series_id],
      );
      expect(rows).toHaveLength(3);
      for (const r of rows) {
        expect(r).toEqual({ collect: true, types: ["Adult:500:20"], per: [true] });
      }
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
