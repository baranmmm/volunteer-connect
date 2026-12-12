import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase } from "./recycle-db-fixture";

// Event feedback (20270111090000_event_feedback.sql): checked-in people answer from the end of the event for 14 days
// (members in the app, everyone through the signed link's service-role functions); the organisers' extra questions;
// names only when shared; results for the organisers only. Every migration in PGlite; each test is rolled back.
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

type Form = {
  state: string;
  closes_at: string | null;
  questions: { id: string; label: string }[];
  response: Row | null;
};
const myForm = async (user: string, event: string) => {
  await as(user);
  return one<Form>("SELECT public.get_my_event_feedback($1) v", [event]);
};
const submit = (event: string, feedback: unknown) =>
  db.query("SELECT public.submit_my_event_feedback($1, $2::jsonb) v", [event, json(feedback)]);
const results = async (user: string, event: string, aal = "aal1") => {
  await as(user, aal);
  return one<{
    count: number;
    average: number | null;
    ratings: Record<string, number>;
    questions: { id: string; archived: boolean }[];
    responses: Row[];
  }>("SELECT public.get_event_feedback($1) v", [event]);
};

/** An event that ended `endedHoursAgo` hours ago with vol checked in, vol2 a no-show and a checked-in guest. */
async function endedEvent(endedHoursAgo = 3) {
  const e = await createEvent(ids.bm);
  await makePublic(e);
  const attended = await book(ids.vol, e, null);
  const noShow = await book(ids.vol2, e, null);
  const g = await guest(e, "gita@example.com", null);
  await moveEvent(e, endedHoursAgo + 2);
  await setStatus(attended.registration_id, "attended");
  await setStatus(noShow.registration_id, "no_show");
  await setStatus(g, "attended");
  return { e, attended: attended.registration_id, noShow: noShow.registration_id, guest: g };
}

describe("event feedback", () => {
  it("checked-in members answer from the end for 14 days, change their answer, and nobody else can", () =>
    tx(async () => {
      const p = await endedEvent();
      expect((await myForm(ids.vol, p.e)).state).toBe("open");
      expect((await myForm(ids.vol2, p.e)).state).toBe("not_eligible");
      expect((await myForm(ids.bm, p.e)).state).toBe("not_eligible");
      await as(ids.vol);
      await fails(
        "SELECT public.submit_my_event_feedback($1, $2::jsonb)",
        [p.e, json({ rating: 6 })],
        "Please give a rating from 1 to 5",
      );
      await fails(
        "SELECT public.submit_my_event_feedback($1, $2::jsonb)",
        [p.e, json({ enjoyed: "x" })],
        "Invalid answer",
      );
      await fails(
        "SELECT public.submit_my_event_feedback($1, $2::jsonb)",
        [p.e, json({ rating: 4, extra: 1 })],
        "Invalid answer",
      );
      await fails(
        "SELECT public.submit_my_event_feedback($1, $2::jsonb)",
        [p.e, json({ rating: 2.5 })],
        "Please give a rating from 1 to 5",
      );
      await submit(p.e, { rating: 4, enjoyed: "  The talk  ", improve: "" });
      let form = await myForm(ids.vol, p.e);
      expect(form.response).toMatchObject({
        rating: 4,
        enjoyed: "The talk",
        improve: null,
        share_name: false,
      });
      await as(ids.vol);
      await submit(p.e, { rating: 5, improve: "More chairs", share_name: true });
      form = await myForm(ids.vol, p.e);
      expect(form.response).toMatchObject({
        rating: 5,
        enjoyed: null,
        improve: "More chairs",
        share_name: true,
      });
      await as(null);
      expect(
        await one<number>(
          "SELECT count(*)::int v FROM (SELECT 1 FROM event_feedback WHERE event_id=$1) x",
          [p.e],
        ),
      ).toBe(1);
      await as(ids.vol2);
      await fails(
        "SELECT public.submit_my_event_feedback($1, $2::jsonb)",
        [p.e, json({ rating: 3 })],
        "Not allowed",
      );
      // Closed 14 days after the end; not yet before the end.
      await moveEvent(p.e, 14 * 24 + 3);
      expect((await myForm(ids.vol, p.e)).state).toBe("closed");
      await as(ids.vol);
      await fails(
        "SELECT public.submit_my_event_feedback($1, $2::jsonb)",
        [p.e, json({ rating: 3 })],
        "Feedback is closed",
      );
      await moveEvent(p.e, 1);
      expect((await myForm(ids.vol, p.e)).state).toBe("not_yet");
    }));

  it("the signed link's functions: guests answer; service role only; cancelled events close", () =>
    tx(async () => {
      const p = await endedEvent();
      await as(null);
      expect((await one<Form>("SELECT public.guest_feedback_form($1) v", [p.guest])).state).toBe(
        "open",
      );
      expect((await one<Form>("SELECT public.guest_feedback_form($1) v", [p.noShow])).state).toBe(
        "not_eligible",
      );
      await db.query("SELECT public.guest_feedback_submit($1, $2::jsonb)", [
        p.guest,
        json({ rating: 2, enjoyed: "Food" }),
      ]);
      await fails(
        "SELECT public.guest_feedback_submit($1, $2::jsonb)",
        [p.noShow, json({ rating: 2 })],
        "Not allowed",
      );
      for (const user of [ids.vol, ids.bm]) {
        await as(user);
        await fails("SELECT public.guest_feedback_form($1)", [p.guest], "permission denied");
        await fails(
          "SELECT public.guest_feedback_submit($1, '{}'::jsonb)",
          [p.guest],
          "permission denied",
        );
      }
      await as(null);
      await db.exec("SET LOCAL session_replication_role = replica");
      await db.query("UPDATE events SET status='cancelled' WHERE id=$1", [p.e]);
      await db.exec("SET LOCAL session_replication_role = origin");
      expect((await one<Form>("SELECT public.guest_feedback_form($1) v", [p.guest])).state).toBe(
        "closed",
      );
    }));

  it("the organisers' questions: managers edit them, answers are checked, answered questions are archived", () =>
    tx(async () => {
      const p = await endedEvent();
      await as(ids.vol);
      await fails(
        "SELECT public.set_event_feedback_questions($1, '[]'::jsonb)",
        [p.e],
        "Not allowed",
      );
      await as(ids.bm2);
      await fails(
        "SELECT public.set_event_feedback_questions($1, '[]'::jsonb)",
        [p.e],
        "Not allowed",
      );
      await as(ids.bm);
      const qs = await one<Q[]>("SELECT public.set_event_feedback_questions($1, $2::jsonb) v", [
        p.e,
        json([
          {
            type: "single_choice",
            label: "How did you hear about us?",
            required: true,
            options: ["Friend", "Web"],
          },
          { type: "short_text", label: "Anything else?" },
        ]),
      ]);
      expect(qs.map((x) => x.label)).toEqual(["How did you hear about us?", "Anything else?"]);
      expect((await myForm(ids.vol, p.e)).questions.map((x) => x.label)).toEqual([
        "How did you hear about us?",
        "Anything else?",
      ]);
      await as(ids.vol);
      await fails(
        "SELECT public.submit_my_event_feedback($1, $2::jsonb)",
        [p.e, json({ rating: 4 })],
        "Please answer every required question",
      );
      await fails(
        "SELECT public.submit_my_event_feedback($1, $2::jsonb)",
        [p.e, json({ rating: 4, answers: { [qs[0]!.id]: "TV" } })],
        "Invalid answer",
      );
      await submit(p.e, { rating: 4, answers: { [qs[0]!.id]: "Web" } });
      // The answered question is archived when removed (its answers stay in the results); the other is deleted.
      await as(ids.bm);
      await fails(
        "SELECT public.set_event_feedback_questions($1, $2::jsonb)",
        [p.e, json([{ ...qs[0], type: "short_text", options: [] }])],
        "A question with answers cannot change type",
      );
      await one("SELECT public.set_event_feedback_questions($1, '[]'::jsonb) v", [p.e]);
      await as(null);
      expect(
        await q(
          "SELECT label, archived_at IS NOT NULL AS archived FROM event_feedback_questions WHERE event_id=$1",
          [p.e],
        ),
      ).toEqual([{ label: "How did you hear about us?", archived: true }]);
      const r = await results(ids.bm, p.e);
      expect(r.questions).toEqual([expect.objectContaining({ id: qs[0]!.id, archived: true })]);
      expect(r.responses[0]!["answers"]).toEqual({ [qs[0]!.id]: "Web" });
      // A later change keeps the answer to the archived question.
      await as(ids.vol);
      await submit(p.e, { rating: 3 });
      expect((await results(ids.bm, p.e)).responses[0]!["answers"]).toEqual({ [qs[0]!.id]: "Web" });
    }));

  it("results: organisers only; average and counts; the name only when shared; never the registration", () =>
    tx(async () => {
      const p = await endedEvent();
      await as(ids.vol);
      await submit(p.e, { rating: 5, enjoyed: "Great", share_name: true });
      await as(null);
      await db.query("SELECT public.guest_feedback_submit($1, $2::jsonb)", [
        p.guest,
        json({ rating: 2, improve: "Too long" }),
      ]);
      for (const [user, aal] of [
        [ids.bm, "aal1"],
        [ids.rd, "aal1"],
        [ids.nc, "aal2"],
      ] as const) {
        if (user === ids.bm) {
          const r = await results(user, p.e, aal);
          expect(r.count).toBe(2);
          expect(Number(r.average)).toBe(3.5);
          expect(r.ratings).toEqual({ "1": 0, "2": 1, "3": 0, "4": 0, "5": 1 });
          const byRating = Object.fromEntries(r.responses.map((x) => [x["rating"], x]));
          expect(byRating[5]).toMatchObject({ name: "Person 0d", enjoyed: "Great" });
          expect(byRating[2]).toMatchObject({ name: null, improve: "Too long" });
          expect(JSON.stringify(r)).not.toContain(p.attended);
          expect(JSON.stringify(r)).not.toContain(p.guest);
          expect(JSON.stringify(r)).not.toContain(ids.vol);
        } else {
          // Branch events: the branch's Branch Managers only (is_event_organiser).
          await as(user, aal);
          await fails("SELECT public.get_event_feedback($1)", [p.e], "Not allowed");
        }
      }
      for (const user of [ids.vol, ids.bm2, ids.tr]) {
        await as(user);
        await fails("SELECT public.get_event_feedback($1)", [p.e], "Not allowed");
      }
      // No client reads the tables.
      await as(ids.bm);
      await fails("SELECT * FROM event_feedback", [], "permission denied");
      await fails("SELECT * FROM event_feedback_questions", [], "permission denied");
      // Deleted with the registration.
      await as(null);
      await db.query("DELETE FROM event_registrations WHERE id=$1", [p.guest]);
      expect((await results(ids.bm, p.e)).count).toBe(1);
    }));

  it("meetings and past-event records have no feedback", () =>
    tx(async () => {
      const p = await endedEvent();
      await as(null);
      await db.exec("SET LOCAL session_replication_role = replica");
      await db.query("UPDATE events SET category='meeting' WHERE id=$1", [p.e]);
      await db.exec("SET LOCAL session_replication_role = origin");
      expect((await myForm(ids.vol, p.e)).state).toBe("not_eligible");
      await as(ids.bm);
      await fails(
        "SELECT public.set_event_feedback_questions($1, '[]'::jsonb)",
        [p.e],
        "Not allowed",
      );
    }));
});
