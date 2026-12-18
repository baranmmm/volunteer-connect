import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase } from "./recycle-db-fixture";

// Post-event emails (20270109090000_post_event_emails.sql): thank-you to those checked in (walk-ins with an email too),
// "Sorry we missed you" to no-shows, timing, per-event switches, the send-time checks, branch donate links and the
// email context. Every migration in PGlite; each test is rolled back.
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

async function walkIn(event: string, email: string | null) {
  await as(ids.bm);
  return one<{ registration_id: string }>("SELECT public.add_walk_in($1, 'Walter Walk', $2) v", [
    event,
    email,
  ]);
}
async function setStatus(reg: string, status: string) {
  await as(null);
  await db.query("UPDATE event_registrations SET status=$2 WHERE id=$1", [reg, status]);
}
const queued = async (event: string) => {
  await as(null);
  return q<{ template: string; registration_id: string }>(
    "SELECT template, registration_id FROM email_outbox WHERE event_id=$1 AND template IN ('event_thank_you','event_no_show') ORDER BY template, registration_id",
    [event],
  );
};
const enqueue = async (flag = true) => {
  await as(null);
  await db.query("UPDATE app_flags SET enabled=$1 WHERE key='post_event_emails'", [flag]);
  return one<number>("SELECT public.enqueue_post_event_emails() v");
};
/** A public event with a checked-in member, a no-show guest, an unmarked member and two walk-ins (with / without email). */
async function eventWithPeople() {
  const e = await createEvent(ids.bm);
  await makePublic(e);
  const attended = await book(ids.vol, e, null);
  const unmarked = await book(ids.vol2, e, null);
  const noShow = await guest(e, "gita@example.com", null);
  await moveEvent(e, 1);
  const withEmail = await walkIn(e, "walt@example.com");
  const withoutEmail = await walkIn(e, null);
  await setStatus(attended.registration_id, "attended");
  await setStatus(noShow, "no_show");
  return {
    e,
    attended: attended.registration_id,
    unmarked: unmarked.registration_id,
    noShow,
    withEmail,
    withoutEmail,
  };
}

describe("post-event emails", () => {
  it("the post_event_emails flag is on after every migration (20270110090000), and no client can read it", () =>
    tx(async () => {
      await as(null);
      expect(
        await one<boolean>("SELECT enabled v FROM app_flags WHERE key='post_event_emails'"),
      ).toBe(true);
      await as(ids.bm);
      await expect(db.query("SELECT * FROM app_flags")).rejects.toThrow();
    }));

  it("6 hours after the end: thank-you to those checked in (walk-ins with an email), no-show email to no-shows, once", () =>
    tx(async () => {
      const p = await eventWithPeople();
      // Still on (ended 1 hour ago is not yet 6 hours).
      await moveEvent(p.e, 3);
      expect(await enqueue()).toBe(0);
      await moveEvent(p.e, 9);
      // Nothing while the flag is off (the app that renders them is not live yet).
      expect(await enqueue(false)).toBe(0);
      expect(await enqueue()).toBe(3);
      expect(await enqueue()).toBe(0);
      expect(await queued(p.e)).toEqual(
        [
          { template: "event_no_show", registration_id: p.noShow },
          { template: "event_thank_you", registration_id: p.attended },
          { template: "event_thank_you", registration_id: p.withEmail.registration_id },
        ].sort(
          (a, b) =>
            a.template.localeCompare(b.template) ||
            a.registration_id.localeCompare(b.registration_id),
        ),
      );
      // The walk-in without an email and the unmarked booking get nothing.
      const ids2 = (await queued(p.e)).map((x) => x.registration_id);
      expect(ids2).not.toContain(p.withoutEmail.registration_id);
      expect(ids2).not.toContain(p.unmarked);
      // The reminders job runs it too; priority is the reminders tier.
      expect(
        await one<number[]>(
          "SELECT array_agg(DISTINCT priority::int) v FROM email_outbox WHERE event_id=$1 AND template LIKE 'event_%'",
          [p.e],
        ),
      ).toEqual([3]);
    }));

  it("nothing for events that ended more than 3 days ago, members-only events or switched-off emails", () =>
    tx(async () => {
      const p = await eventWithPeople();
      await moveEvent(p.e, 100);
      expect(await enqueue()).toBe(0);
      await moveEvent(p.e, 9);
      await as(ids.vol);
      await fails(
        "SELECT public.set_event_email_settings($1, '{\"thank_you_email_enabled\": false}')",
        [p.e],
        "Not allowed",
      );
      await as(ids.bm);
      expect(
        await one("SELECT public.set_event_email_settings($1, $2::jsonb) v", [
          p.e,
          json({ thank_you_email_enabled: false, no_show_email_enabled: false }),
        ]),
      ).toEqual({
        reminders_enabled: true,
        thank_you_email_enabled: false,
        no_show_email_enabled: false,
      });
      expect(await enqueue()).toBe(0);
      await as(ids.bm);
      await db.query("SELECT public.set_event_email_settings($1, $2::jsonb)", [
        p.e,
        json({ no_show_email_enabled: true }),
      ]);
      expect(await enqueue()).toBe(1);
      expect((await queued(p.e)).map((x) => x.template)).toEqual(["event_no_show"]);
    }));

  it("the sender skips a changed status, a switched-off email or a missing email", () =>
    tx(async () => {
      const p = await eventWithPeople();
      await moveEvent(p.e, 9);
      await enqueue();
      // Undone check-in, then the no-show email switched off before sending.
      await setStatus(p.attended, "registered");
      await as(null);
      await db.query("UPDATE profiles SET email='vol@example.com' WHERE id=$1", [ids.vol]);
      await db.query("UPDATE events SET no_show_email_enabled=false WHERE id=$1", [p.e]);
      // A walk-in without an email: even a forced row is skipped.
      await db.query(
        "SELECT public.enqueue_email('event_thank_you', $1, NULL, $2, '{}'::jsonb, 'forced')",
        [p.withoutEmail.registration_id, p.e],
      );
      const claimed = await q<{
        registration_id: string;
        to_email: string | null;
        skip_reason: string | null;
      }>(
        "SELECT registration_id, to_email, skip_reason FROM public.claim_email_batch(50, 3) WHERE template IN ('event_thank_you','event_no_show')",
      );
      const by = (id: string) => claimed.find((c) => c.registration_id === id);
      expect(by(p.attended)?.skip_reason).toBe("not_due");
      expect(by(p.noShow)?.skip_reason).toBe("not_due");
      expect(by(p.withoutEmail.registration_id)).toMatchObject({
        to_email: null,
        skip_reason: "no_recipient",
      });
      expect(by(p.withEmail.registration_id)).toMatchObject({
        to_email: "walt@example.com",
        skip_reason: null,
      });
    }));

  it("a walk-in without an email: no history, no mailing match, not reachable", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      await makePublic(e);
      await moveEvent(e, 1);
      const w = await walkIn(e, null);
      await as(null);
      expect(
        await one<boolean>(
          "SELECT public.registration_reachable(r) v FROM event_registrations r WHERE id=$1",
          [w.registration_id],
        ),
      ).toBe(false);
      expect(
        await one("SELECT public.registration_email(r) v FROM event_registrations r WHERE id=$1", [
          w.registration_id,
        ]),
      ).toBeNull();
      expect(
        await one<number>(
          "SELECT count(*)::int v FROM public.mailing_contact_ticket_types('walt@example.com')",
        ),
      ).toBe(0);
      expect(
        await one<number>(
          "SELECT count(*)::int v FROM public.mailing_contact_answers('walt@example.com')",
        ),
      ).toBe(0);
      // Attendee reads keep the row with an empty email.
      const row = (await list(ids.bm, e)).attendees.find(
        (a) => a["registration_id"] === w.registration_id,
      );
      expect(row?.["email"]).toBeNull();
    }));

  it("branch donate link: the branch's managers set an https link; the email context has it with photos and next events", () =>
    tx(async () => {
      await as(ids.vol);
      await fails(
        "SELECT public.set_branch_donate_url($1, 'https://x.example')",
        [ids.b1],
        "Not allowed",
      );
      await as(ids.bm2);
      await fails(
        "SELECT public.set_branch_donate_url($1, 'https://x.example')",
        [ids.b1],
        "Not allowed",
      );
      await as(ids.bm);
      await fails(
        "SELECT public.set_branch_donate_url($1, 'http://x.example')",
        [ids.b1],
        "Invalid donate link",
      );
      expect(
        await one("SELECT public.set_branch_donate_url($1, ' https://give.example/riverside ') v", [
          ids.b1,
        ]),
      ).toMatchObject({
        branch_id: ids.b1,
        name: "Riverside",
        donate_url: "https://give.example/riverside",
      });
      await as(ids.rd);
      expect(
        await one<{ donate_url: string }>("SELECT public.get_branch_settings($1) v", [ids.b1]),
      ).toMatchObject({
        donate_url: "https://give.example/riverside",
      });
      const p = await eventWithPeople();
      const next = await createEvent(ids.bm, { title: "Next talk" });
      await makePublic(next);
      await createEvent(ids.bm, { title: "Members only" });
      await as(null);
      const ctx = await one<{
        donate_url: string;
        has_photos: boolean;
        next_events: { id: string; title: string }[];
      }>("SELECT public.email_post_event_context($1) v", [p.attended]);
      expect(ctx.donate_url).toBe("https://give.example/riverside");
      expect(ctx.has_photos).toBe(false);
      expect(ctx.next_events.map((x) => x.title)).toEqual(["Next talk"]);
      await as(ids.bm);
      await db.query("SELECT public.set_branch_donate_url($1, '')", [ids.b1]);
      await as(null);
      expect(await one("SELECT donate_url v FROM branches WHERE id=$1", [ids.b1])).toBeNull();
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
