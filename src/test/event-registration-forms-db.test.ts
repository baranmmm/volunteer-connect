import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase } from "./recycle-db-fixture";

// Event registration forms (20261231090000_event_registration_forms.sql): questions, answers, who sees registrations
// (organisers only; counts for everyone else), sharing the attendee list with volunteers and trustees, check-in.
// Every migration in PGlite; each test is rolled back.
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
const setQuestions = async (event: string, questions: unknown[], by = ids.bm) => {
  await as(by);
  return one<Q[]>("SELECT public.set_event_questions($1, $2::jsonb) v", [event, json(questions)]);
};
const DIET = {
  type: "single_choice",
  label: "Dietary requirements",
  required: true,
  options: ["None", "Vegetarian", "Vegan"],
  allow_other: true,
};
const register = async (user: string, event: string, answers: Row | null = null) => {
  await as(user);
  return one<{ registration_id: string; status: string }>(
    "SELECT public.register_for_event($1, true, $2::jsonb) v",
    [event, answers ? json(answers) : null],
  );
};
const list = async (user: string, event: string, aal = "aal1") => {
  await as(user, aal);
  return one<{
    access: string;
    can_share: boolean;
    questions: (Q & { archived: boolean })[];
    attendees: { full_name: string; answers: Row; status: string }[];
  }>("SELECT public.get_event_attendee_list($1) v", [event]);
};
const canList = async (user: string, event: string, aal = "aal1") => {
  await as(user, aal);
  await db.exec("SAVEPOINT sp");
  try {
    await db.query("SELECT public.get_event_attendee_list($1)", [event]);
    return true;
  } catch {
    return false;
  } finally {
    await db.exec("ROLLBACK TO SAVEPOINT sp");
  }
};
const directRows = async (user: string, event: string, aal = "aal1") => {
  await as(user, aal);
  return one<number>("SELECT count(*)::int v FROM event_registrations WHERE event_id=$1", [event]);
};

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
    UPDATE user_roles SET role='national_coordinator' WHERE user_id='${ids.nc}';
    UPDATE user_roles SET role='regional_director', region_id='${ids.region}' WHERE user_id='${ids.rd}';`);
}, 60000);
afterAll(async () => db.close());

describe("questions", () => {
  it("the organiser saves, reorders, edits and removes questions; archived when answered; type fixed once answered", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      let qs = await setQuestions(e, [
        DIET,
        { type: "short_text", label: "  Company  ", help: "Optional" },
        { type: "checkbox", label: "Photos OK?", required: true },
      ]);
      expect(qs.map((x) => [x.type, x.label, x.required])).toEqual([
        ["single_choice", "Dietary requirements", true],
        ["short_text", "Company", false],
        ["checkbox", "Photos OK?", true],
      ]);
      // Reorder and edit by id; a removed question without answers is deleted.
      qs = await setQuestions(e, [
        { ...qs[2], label: "May we take photos?" },
        { ...qs[0], options: ["None", "Vegetarian", "Vegan", "Halal"] },
      ]);
      expect(qs.map((x) => x.label)).toEqual(["May we take photos?", "Dietary requirements"]);
      await as(null);
      expect(await one("SELECT count(*)::int v FROM event_questions WHERE event_id=$1", [e])).toBe(
        2,
      );
      // Answered: cannot change type; removed -> archived (still listed for the organisers).
      await register(ids.member, e, { [qs[0]!.id]: true, [qs[1]!.id]: "Halal" });
      await as(ids.bm);
      await fails(
        "SELECT public.set_event_questions($1, $2::jsonb)",
        [e, json([{ ...qs[0], type: "short_text" }, qs[1]])],
        "A question with answers cannot change type",
      );
      qs = await setQuestions(e, [qs[0]]);
      expect(qs).toHaveLength(1);
      const l = await list(ids.bm, e);
      expect(l.questions.map((x) => [x.label, x.archived])).toEqual([
        ["May we take photos?", false],
        ["Dietary requirements", true],
      ]);
      expect(l.attendees[0]!.answers).toMatchObject({ [l.questions[1]!.id]: "Halal" });
    }));

  it("refuses bad questions and people who cannot manage the event", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      for (const bad of [
        [{ type: "colour", label: "X" }],
        [{ type: "short_text", label: "" }],
        [{ type: "single_choice", label: "X", options: [] }],
        [{ type: "single_choice", label: "X", options: ["A", "a"] }],
        [{ type: "short_text", label: "X", help: "h".repeat(501) }],
        Array.from({ length: 31 }, () => ({ type: "short_text", label: "X" })),
      ]) {
        await as(ids.bm);
        await fails(
          "SELECT public.set_event_questions($1, $2::jsonb)",
          [e, json(bad)],
          "Invalid questions",
        );
      }
      for (const who of [ids.vol, ids.tr, ids.bm2]) {
        await as(who);
        await fails("SELECT public.set_event_questions($1, '[]'::jsonb)", [e], "Not allowed");
      }
      // Members who can see the event read the questions; the public single-event read carries them for public events.
      await setQuestions(e, [DIET]);
      await as(ids.vol);
      expect(await one<Q[]>("SELECT public.get_event_questions($1) v", [e])).toHaveLength(1);
      await makePublic(e);
      await db.exec("SET LOCAL ROLE anon");
      expect(
        (await one<{ questions: Q[] }>("SELECT public.get_public_event($1) v", [e])).questions.map(
          (x) => x.label,
        ),
      ).toEqual(["Dietary requirements"]);
      await db.exec("RESET ROLE");
      // Copy from a previous event: the organiser's events with questions.
      await as(ids.bm);
      const sources = await one<{ id: string; count: number }[]>(
        "SELECT public.list_question_source_events() v",
      );
      expect(sources).toEqual([expect.objectContaining({ id: e, count: 1 })]);
      await as(ids.bm2);
      expect(await one("SELECT public.list_question_source_events() v")).toEqual([]);
    }));
});

describe("recurring events", () => {
  it("occurrences created after the series' questions are set ask them too", () =>
    tx(async () => {
      await as(ids.bm);
      const startAt = await one<string>(
        "SELECT (((now() AT TIME ZONE 'Europe/London')::date + 7 + time '18:00') AT TIME ZONE 'Europe/London')::text v",
      );
      const data = (title: string, hour = "18") =>
        json({
          title,
          description: "",
          location: "Hall",
          location_type: "in_person",
          online_url: null,
          organizer: "DS",
          category: "dialogue",
          all_day: false,
          start_date: null,
          end_date: null,
          start_at: startAt.replace(/ 18:00:00/, ` ${hour}:00:00`),
          end_at: startAt.replace(/ 18:00:00/, ` ${Number(hour) + 1}:00:00`),
          capacity: null,
          scope: "branch",
          branch_id: ids.b1,
          status: "published",
        });
      const s = await one<{ series_id: string }>(
        "SELECT public.create_series($1::jsonb, 'FREQ=WEEKLY;COUNT=3') v",
        [data("Weekly")],
      );
      await as(null);
      const template = await one<string>("SELECT media_event_id v FROM event_series WHERE id=$1", [
        s.series_id,
      ]);
      const first = await one<string>(
        "SELECT id v FROM events WHERE series_id=$1 AND deleted_at IS NULL AND NOT series_template ORDER BY recurrence_key LIMIT 1",
        [s.series_id],
      );
      await setQuestions(template, [DIET]);
      // A new time regenerates the occurrences: the new ones carry the series' questions.
      await as(ids.bm);
      await db.query("SELECT public.update_series_event($1,'all',$2::jsonb)", [
        first,
        data("Weekly talk", "19"),
      ]);
      await as(null);
      const counts = await q<{ n: number }>(
        "SELECT (SELECT count(*) FROM event_questions q WHERE q.event_id = e.id)::int n FROM events e WHERE e.series_id=$1 AND e.deleted_at IS NULL AND NOT e.series_template",
        [s.series_id],
      );
      expect(counts.length).toBe(3);
      expect(counts.every((c) => c.n === 1)).toBe(true);
    }));
});

describe("answers", () => {
  it("are checked per type, required ones enforced, normalised and saved with the registration", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      const qs = await setQuestions(e, [
        DIET,
        {
          type: "multiple_choice",
          label: "Sessions",
          options: ["Morning", "Evening"],
          allow_other: true,
        },
        { type: "number", label: "Age" },
        { type: "date", label: "Arrival" },
        { type: "email", label: "Work email" },
        { type: "phone", label: "Mobile" },
        { type: "long_text", label: "Notes" },
        { type: "checkbox", label: "Agree", required: true },
      ]);
      const [diet, sessions, age, date, email, phone, notes, agree] = qs.map((x) => x.id);
      const ok = {
        [diet!]: { other: " Kosher " },
        [sessions!]: { choices: ["Evening", "Morning"], other: "" },
        [age!]: 34,
        [date!]: "2027-02-01",
        [email!]: " Me@Example.org ",
        [phone!]: "+44 7700 900123",
        [notes!]: "",
        [agree!]: true,
      };
      const bad: [Row, string][] = [
        [{ ...ok, [diet!]: undefined }, "Please answer every required question"],
        [{ ...ok, [agree!]: false }, "Please answer every required question"],
        [{ ...ok, [diet!]: "Pescatarian" }, "Invalid answer"],
        [{ ...ok, [age!]: "34" }, "Invalid answer"],
        [{ ...ok, [date!]: "2027-02-30" }, "Invalid answer"],
        [{ ...ok, [email!]: "nope" }, "Invalid answer"],
        [{ ...ok, [phone!]: "call me" }, "Invalid answer"],
        [{ ...ok, [sessions!]: { choices: ["Lunch"] } }, "Invalid answer"],
        [{ ...ok, [id(99)]: "x" }, "Invalid answer"],
      ];
      for (const [answers, message] of bad) {
        await as(ids.member);
        await fails(
          "SELECT public.register_for_event($1, true, $2::jsonb)",
          [e, json(answers)],
          message,
        );
      }
      await as(null);
      expect(
        await one("SELECT count(*)::int v FROM event_registrations WHERE event_id=$1", [e]),
      ).toBe(0);
      await register(ids.member, e, ok);
      await as(ids.member);
      const mine = await one<{ answers: Row }>("SELECT public.get_my_registration_answers($1) v", [
        e,
      ]);
      expect(mine.answers).toEqual({
        [diet!]: { other: "Kosher" },
        [sessions!]: { choices: ["Morning", "Evening"], other: null },
        [age!]: 34,
        [date!]: "2027-02-01",
        [email!]: "me@example.org",
        [phone!]: "+44 7700 900123",
        [agree!]: true,
      });
      // Changed until the event starts.
      await one("SELECT public.set_my_registration_answers($1, $2::jsonb) v", [
        e,
        json({ ...ok, [diet!]: "Vegan", [age!]: null }),
      ]);
      const changed = await one<{ answers: Row }>(
        "SELECT public.get_my_registration_answers($1) v",
        [e],
      );
      expect(changed.answers[diet!]).toBe("Vegan");
      expect(changed.answers[age!]).toBeUndefined();
      await moveEvent(e, 1);
      await as(ids.member);
      await fails(
        "SELECT public.set_my_registration_answers($1, $2::jsonb)",
        [e, json(ok)],
        "Event has started",
      );
    }));

  it("a guest's answers are saved with the pending registration (server only) and deleted with it", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      const [diet] = (await setQuestions(e, [DIET])).map((x) => x.id);
      await makePublic(e);
      await as(null);
      await db.exec("SET LOCAL ROLE service_role");
      await fails(
        "SELECT public.guest_register($1,'Ann','ann@example.org',NULL,1,false,$2::jsonb)",
        [e, json({})],
        "Please answer every required question",
      );
      const r = await one<{ registration_id: string }>(
        "SELECT public.guest_register($1,'Ann','ann@example.org',NULL,1,false,$2::jsonb) v",
        [e, json({ [diet!]: "Vegan" })],
      );
      await db.exec("RESET ROLE");
      expect(
        await one("SELECT value v FROM registration_answers WHERE registration_id=$1", [
          r.registration_id,
        ]),
      ).toBe("Vegan");
      await db.query("DELETE FROM event_registrations WHERE id=$1", [r.registration_id]);
      expect(await one("SELECT count(*)::int v FROM registration_answers")).toBe(0);
      // Clients cannot call it, nor read the tables.
      await as(ids.member);
      await fails(
        "SELECT public.guest_register($1,'Ann','ann@example.org',NULL,1,false,NULL)",
        [e],
        "permission denied",
      );
      for (const table of ["event_questions", "registration_answers", "event_attendee_shares"]) {
        await fails(`SELECT * FROM public.${table}`, [], "permission denied");
      }
    }));
});

describe("who sees registrations", () => {
  it("branch event: its Branch Managers only; RD, NC, volunteers, trustees and other BMs get counts", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      await register(ids.member, e);
      await register(ids.vol2, e);
      expect(await list(ids.bm, e)).toMatchObject({ access: "organiser", can_share: true });
      expect((await list(ids.bm, e)).attendees).toHaveLength(2);
      expect(await directRows(ids.bm, e)).toBe(2);
      for (const [who, aal] of [
        [ids.rd, "aal1"],
        [ids.nc, "aal2"],
        [ids.vol, "aal1"],
        [ids.tr, "aal1"],
        [ids.bm2, "aal1"],
      ] as const) {
        expect(await canList(who, e, aal), who).toBe(false);
        // Direct reads: only their own row.
        expect(await directRows(who, e, aal), who).toBe(who === ids.vol2 ? 1 : 0);
        // Counts, for those who can see the event (a branch members event is not visible to another branch or NCs).
        if (who === ids.nc || who === ids.bm2) continue;
        await as(who, aal);
        expect(
          (
            await one<{ registered_count: number }>(
              "SELECT public.get_event_registration_summary($1) v",
              [e],
            )
          ).registered_count,
          who,
        ).toBe(2);
      }
      // Each person sees their own row; the older list reads follow the same rule.
      expect(await directRows(ids.vol2, e)).toBe(1);
      await as(ids.rd);
      await fails("SELECT * FROM public.get_event_registrations($1)", [e], "Not allowed");
      await fails("SELECT * FROM public.get_event_attendees($1)", [e], "Not allowed");
    }));

  it("region event: the region's Regional Directors; national event: National Coordinators with MFA", () =>
    tx(async () => {
      const region = await createEvent(ids.rd, { scope: "region", branch_id: null });
      await register(ids.member, region);
      expect(await list(ids.rd, region)).toMatchObject({ access: "organiser", can_share: false });
      for (const who of [ids.bm, ids.vol]) expect(await canList(who, region), who).toBe(false);
      expect(await canList(ids.nc, region, "aal2")).toBe(false);

      const national = await createEvent(ids.nc, { scope: "national", branch_id: null }, "aal2");
      await register(ids.member, national);
      expect((await list(ids.nc, national, "aal2")).attendees).toHaveLength(1);
      expect(await canList(ids.nc, national, "aal1")).toBe(false);
      for (const who of [ids.rd, ids.bm]) expect(await canList(who, national), who).toBe(false);
    }));
});

describe("sharing the attendee list", () => {
  it("the BM shares with a volunteer and a trustee of the branch: list, answers, check-in; not CSV-only data, not others", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      const [diet] = (await setQuestions(e, [DIET])).map((x) => x.id);
      const reg = await register(ids.member, e, { [diet!]: "Vegan" });
      await as(ids.bm);
      const candidates = await one<{ id: string; role: string }[]>(
        "SELECT public.list_attendee_share_candidates($1) v",
        [e],
      );
      expect(candidates.map((c) => c.id).sort()).toEqual(
        [ids.member, ids.tr, ids.vol, ids.vol2].sort(),
      );
      expect(candidates.find((c) => c.id === ids.tr)?.role).toBe("trustee");
      await one("SELECT public.share_attendee_list($1,$2) v", [e, ids.vol]);
      const shares = await one<{ user_id: string }[]>(
        "SELECT public.share_attendee_list($1,$2) v",
        [e, ids.tr],
      );
      expect(shares.map((s) => s.user_id).sort()).toEqual([ids.vol, ids.tr].sort());

      for (const who of [ids.vol, ids.tr]) {
        const l = await list(who, e);
        expect(l).toMatchObject({ access: "shared", can_share: false });
        expect(l.attendees[0]!.answers).toEqual({ [diet!]: "Vegan" });
        // Never a direct read of the table, and no sharing for them.
        expect(await directRows(who, e)).toBe(0);
        await as(who);
        await fails("SELECT public.share_attendee_list($1,$2)", [e, ids.vol2], "Not allowed");
        await fails("SELECT public.list_attendee_shares($1)", [e], "Not allowed");
      }
      // Not shared: the other volunteer, another branch's volunteer, the RD.
      for (const who of [ids.vol2, ids.volB2, ids.rd])
        expect(await canList(who, e), who).toBe(false);
      // Only volunteers and trustees of the branch can be chosen.
      await as(ids.bm);
      for (const who of [ids.volB2, ids.rd, ids.bm2, ids.bm]) {
        await fails("SELECT public.share_attendee_list($1,$2)", [e, who], "Not allowed");
      }
      // The person is told in the app (never by email or push).
      await as(null);
      expect(
        await q(
          "SELECT kind, entity_type, link, email_digest FROM notifications WHERE user_id=$1 AND kind='attendee_list_shared'",
          [ids.vol],
        ),
      ).toEqual([
        {
          kind: "attendee_list_shared",
          entity_type: "event",
          link: `/events/${e}/attendees`,
          email_digest: false,
        },
      ]);
      expect(
        await one("SELECT count(*)::int v FROM email_outbox WHERE user_id=$1", [ids.vol]),
      ).toBe(0);

      // Check-in once the event has started, for the organiser and shared people.
      await as(ids.vol);
      await fails(
        "SELECT public.mark_attendance($1,'attended')",
        [reg.registration_id],
        "Event has not started",
      );
      // Check-in opens 2 hours before the start (door staff); a no-show waits for the start.
      await moveEvent(e, -3);
      await as(ids.vol);
      await fails(
        "SELECT public.mark_attendance($1,'attended')",
        [reg.registration_id],
        "Event has not started",
      );
      await moveEvent(e, -1);
      expect(await list(ids.vol, e)).toMatchObject({ check_in_open: true, event_started: false });
      await as(ids.vol);
      await db.query("SELECT public.mark_attendance($1,'attended')", [reg.registration_id]);
      await db.query("SELECT public.mark_attendance($1,'registered')", [reg.registration_id]);
      await fails(
        "SELECT public.mark_attendance($1,'no_show')",
        [reg.registration_id],
        "Event has not started",
      );
      await moveEvent(e, 1);
      expect(await list(ids.vol, e)).toMatchObject({ check_in_open: true, event_started: true });
      await as(ids.vol);
      await db.query("SELECT public.mark_attendance($1,'attended')", [reg.registration_id]);
      await as(ids.vol2);
      await fails(
        "SELECT public.mark_attendance($1,'registered')",
        [reg.registration_id],
        "Not allowed",
      );
      await as(ids.rd);
      await fails(
        "SELECT public.mark_attendance($1,'registered')",
        [reg.registration_id],
        "Not allowed",
      );
      expect((await list(ids.bm, e)).attendees[0]).toMatchObject({ status: "attended" });
    }));

  it("removal, the 7-day end, leaving the branch or role end access; every share and removal is in the history", () =>
    tx(async () => {
      const e = await createEvent(ids.bm);
      await as(ids.bm);
      await one("SELECT public.share_attendee_list($1,$2) v", [e, ids.vol]);
      await one("SELECT public.share_attendee_list($1,$2) v", [e, ids.vol2]);
      await one("SELECT public.share_attendee_list($1,$2) v", [e, ids.tr]);
      // Removed: no access, and the unread notice goes too.
      expect(
        await one("SELECT jsonb_array_length(public.unshare_attendee_list($1,$2)) v", [
          e,
          ids.vol2,
        ]),
      ).toBe(2);
      expect(await canList(ids.vol2, e)).toBe(false);
      await as(null);
      expect(
        await one(
          "SELECT count(*)::int v FROM notifications WHERE user_id=$1 AND kind='attendee_list_shared'",
          [ids.vol2],
        ),
      ).toBe(0);
      // Moved to another branch / made a follower: no access.
      await db.query("UPDATE profiles SET branch_id=$2 WHERE id=$1", [ids.tr, ids.b2]);
      expect(await canList(ids.tr, e)).toBe(false);
      // Within 7 days after the end: still on; after: off, and no new shares.
      await moveEvent(e, 24 * 6);
      expect(await canList(ids.vol, e)).toBe(true);
      await moveEvent(e, 24 * 8);
      expect(await canList(ids.vol, e)).toBe(false);
      expect(await canList(ids.bm, e)).toBe(true);
      await as(ids.bm);
      await fails(
        "SELECT public.share_attendee_list($1,$2)",
        [e, ids.vol2],
        "Sharing has ended for this event",
      );
      const history = await one<
        { name: string; revoked_at: string | null; granted_by_name: string }[]
      >("SELECT public.list_attendee_share_history($1) v", [e]);
      expect(history).toHaveLength(3);
      expect(history.filter((h) => h.revoked_at)).toHaveLength(1);
      expect(history.every((h) => h.granted_by_name === "Person 0b")).toBe(true);
      // History: organisers only.
      await as(ids.vol);
      await fails("SELECT public.list_attendee_share_history($1)", [e], "Not allowed");
    }));

  it("region and national events cannot be shared", () =>
    tx(async () => {
      const region = await createEvent(ids.rd, { scope: "region", branch_id: null });
      await as(ids.rd);
      await fails("SELECT public.share_attendee_list($1,$2)", [region, ids.vol], "Not allowed");
      await fails("SELECT public.list_attendee_share_candidates($1)", [region], "Not allowed");
    }));
});
