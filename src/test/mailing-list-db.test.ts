import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRIVACY_VERSION, initializeRecycleDatabase } from "./recycle-db-fixture";

// Mailing list (20270101090000_mailing_list.sql): subscribers follow branches (no "any branch"), attendance history,
// members' "Keep me informed", tags with a blocked-word list, segments, segment sends within the daily announcement
// limit with progress, and who may use it (the branch's Branch Managers; counts for Regional Directors and National
// Coordinators). Every migration in PGlite, each test rolled back; the upgrade is tested on the data before it.
const MIGRATION = "20270101090000_mailing_list.sql";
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
  bm2: id(24),
  member: id(25),
  nc: id(26),
};
type Who = "rd" | "bm1" | "vol1" | "bm2" | "member" | "nc" | null;
type Row = Record<string, unknown>;

async function as(user: Who, aal: "aal1" | "aal2" = "aal1") {
  await db.exec("RESET ROLE");
  await db.query(
    "SELECT set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.aal',$2,true)",
    [user ? ids[user] : "", aal],
  );
  if (user) await db.exec("SET LOCAL ROLE authenticated");
}
const service = () => as(null);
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
const val = async <T = unknown>(sql: string, params: unknown[] = []) =>
  Object.values((await db.query<Row>(sql, params)).rows[0]!)[0] as T;
const rows = async <T = Row>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows;
const json = (v: unknown) => JSON.stringify(v);

/** A published public event (validation triggers bypassed for the setup only). */
async function event(
  extra: { scope?: string; branch?: string | null; region?: string | null; days?: number } = {},
) {
  await service();
  await db.exec("SET LOCAL session_replication_role = replica");
  const scope = extra.scope ?? "branch";
  const e = await val<string>(
    `INSERT INTO public.events(title, organizer, category, scope, branch_id, region_id, status, audience, start_at, end_at, location, created_by, registration_enabled)
     VALUES ('Open evening', 'DS', 'dialogue', $1, $2, $3, 'published', 'public', now() + make_interval(days => $4),
       now() + make_interval(days => $4) + interval '2 hours', 'Hall', $5, true) RETURNING id`,
    [
      scope,
      scope === "branch" ? (extra.branch ?? ids.b1) : null,
      scope === "national" ? null : (extra.region ?? ids.r1),
      extra.days ?? 5,
      ids.bm1,
    ],
  );
  await db.exec("SET LOCAL session_replication_role = origin");
  return e;
}
/** A confirmed subscriber following the branches (the landing form, then the email link). */
async function subscriber(email: string, branches: string[] = [ids.b1]) {
  await service();
  const s = await val<{ subscriber_id: string }>(
    "SELECT public.subscriber_signup($1, 'Sam', $2::uuid[], 'landing')",
    [email, branches],
  );
  await db.query("SELECT public.subscriber_confirm($1)", [s.subscriber_id]);
  return s.subscriber_id;
}
/** A confirmed guest registration (optionally "Keep me informed"). */
async function guest(e: string, email: string, keep = false, branch: string | null = null) {
  await service();
  const r = await val<{ registration_id: string }>(
    "SELECT public.guest_register($1, 'Gita Guest', $2, NULL, 1, $3, NULL, $4::uuid)",
    [e, email, keep, branch],
  );
  await db.query("SELECT public.guest_confirm($1)", [r.registration_id]);
  return r.registration_id;
}
const branchesOf = async (email: string) => {
  await service();
  return rows<{ branch_id: string }>(
    "SELECT sb.branch_id FROM public.subscriber_branches sb JOIN public.subscribers s ON s.id = sb.subscriber_id WHERE s.email = $1 ORDER BY 1",
    [email],
  ).then((r) => r.map((x) => x.branch_id));
};
const history = (sub: string) =>
  rows<{ event_id: string; attended: boolean }>(
    "SELECT event_id, attended FROM public.subscriber_events WHERE subscriber_id = $1 ORDER BY event_id",
    [sub],
  );
const contacts = async (who: Who, filter: Row | null = null, search: string | null = null) => {
  await as(who);
  return val<{
    total: number;
    contacts: { id: string; email: string; attended: number; tags: { name: string }[] }[];
  }>("SELECT public.get_mailing_contacts($1, $2::jsonb)", [search, filter ? json(filter) : null]);
};
const tag = async (name: string, who: Who = "bm1") => {
  await as(who);
  return val<{ id: string }>("SELECT public.create_mailing_tag($1)", [name]).then((t) => t.id);
};

beforeAll(async () => {
  await initializeRecycleDatabase(db);
  await db.exec(`INSERT INTO regions(id,name) VALUES ('${ids.r1}','Region One'),('${ids.r2}','Region Two');
    INSERT INTO branches(id,name,region_id) VALUES ('${ids.b1}','Branch One','${ids.r1}'),('${ids.b2}','Branch Two','${ids.r1}'),
      ('${ids.b3}','Branch Three','${ids.r2}');`);
  for (const key of ["rd", "bm1", "vol1", "bm2", "member", "nc"] as const) {
    await db.query(
      "INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES ($1, $2, jsonb_build_object('full_name', $3::text, 'privacy_notice_version', $4::text))",
      [ids[key], `${key}@example.test`, `Person ${key}`, PRIVACY_VERSION],
    );
  }
  await db.exec(`UPDATE profiles SET status='active';
    UPDATE profiles SET branch_id='${ids.b1}' WHERE id IN ('${ids.bm1}','${ids.vol1}','${ids.member}');
    UPDATE profiles SET branch_id='${ids.b2}' WHERE id='${ids.bm2}';
    UPDATE user_roles SET role='regional_director', region_id='${ids.r1}' WHERE user_id='${ids.rd}';
    UPDATE user_roles SET role='branch_manager' WHERE user_id IN ('${ids.bm1}','${ids.bm2}');
    UPDATE user_roles SET role='national_coordinator' WHERE user_id='${ids.nc}';
    INSERT INTO user_followed_branches(user_id, branch_id) VALUES ('${ids.member}', '${ids.b1}');`);
}, 60000);
afterAll(async () => db.close());

describe("upgrade", () => {
  it('moves branches to subscriber_branches, backfills history and send progress; stops on an "any branch" subscriber', async () => {
    const old = new PGlite();
    try {
      await initializeRecycleDatabase(old, { until: MIGRATION });
      await old.exec(`INSERT INTO regions(id,name) VALUES ('${ids.r1}','Region One');
        INSERT INTO branches(id,name,region_id) VALUES ('${ids.b1}','Branch One','${ids.r1}');
        SET session_replication_role = replica;
        INSERT INTO events(id, title, organizer, category, scope, branch_id, region_id, status, audience, start_at, end_at, location)
        VALUES ('${ids.b3}', 'Past dinner', 'DS', 'dinner', 'branch', '${ids.b1}', '${ids.r1}', 'published', 'public',
          now() - interval '3 days', now() - interval '3 days' + interval '2 hours', 'Hall');
        INSERT INTO subscribers(id, email, branch_id, source, confirmed_at) VALUES ('${ids.r2}', 'kept@example.test', '${ids.b1}', 'landing', now());
        INSERT INTO subscribers(email, branch_id, source, unsubscribed_at) VALUES ('gone@example.test', NULL, 'landing', now());
        INSERT INTO event_registrations(id, event_id, status, show_name, places, guest) VALUES ('${ids.b2}', '${ids.b3}', 'attended', false, 1, true);
        INSERT INTO event_guests(registration_id, event_id, full_name, email) VALUES ('${ids.b2}', '${ids.b3}', 'Kept', 'kept@example.test');
        SET session_replication_role = origin;
        INSERT INTO event_announcements(event_id, target, branch_id, recipients) VALUES ('${ids.b3}', 'branch', '${ids.b1}', 1);
        INSERT INTO email_outbox(template, subscriber_id, event_id, status, sent_at)
        VALUES ('event_announcement', '${ids.r2}', '${ids.b3}', 'sent', now());`);
      const sql = readFileSync(`supabase/migrations/${MIGRATION}`, "utf8");

      await old.exec("BEGIN");
      await old.exec(
        "INSERT INTO subscribers(email, branch_id, source) VALUES ('any@example.test', NULL, 'landing')",
      );
      await expect(old.exec(sql)).rejects.toThrow('Stopped: 1 subscriber(s) chose "any branch"');
      await old.exec("ROLLBACK");

      await old.exec(sql);
      expect(
        (await old.query("SELECT subscriber_id, branch_id FROM subscriber_branches")).rows,
      ).toEqual([{ subscriber_id: ids.r2, branch_id: ids.b1 }]);
      expect((await old.query("SELECT event_id, attended FROM subscriber_events")).rows).toEqual([
        { event_id: ids.b3, attended: true },
      ]);
      expect(
        (await old.query("SELECT recipients, sent, skipped, failed FROM event_announcements")).rows,
      ).toEqual([{ recipients: 1, sent: 1, skipped: 0, failed: 0 }]);
    } finally {
      await old.close();
    }
  }, 60000);
});

describe("subscribing", () => {
  it(
    "every subscriber follows specific branches; unsubscribing removes branches, tags and history",
    tx(async () => {
      await service();
      await fails(
        "SELECT public.subscriber_signup('a@example.test', NULL, NULL::uuid, 'landing')",
        [],
        "Please choose a branch",
      );
      await fails(
        "SELECT public.subscriber_signup('a@example.test', NULL, '{}'::uuid[], 'landing')",
        [],
        "Please choose a branch",
      );
      await fails(
        "SELECT public.subscriber_signup('a@example.test', NULL, ARRAY[$1::uuid], 'landing')",
        [id(99)],
        "Branch not found",
      );
      const s = await subscriber("two@example.test", [ids.b1, ids.b2]);
      expect(await branchesOf("two@example.test")).toEqual([ids.b1, ids.b2]);
      const e = await event();
      await guest(e, "two@example.test");
      expect(await history(s)).toEqual([{ event_id: e, attended: false }]);
      const t = await tag("Volunteers");
      await db.query("SELECT public.set_mailing_contact_tag($1, $2, true)", [s, t]);
      await service();
      await db.query("SELECT public.subscriber_unsubscribe($1)", [s]);
      expect(await branchesOf("two@example.test")).toEqual([]);
      expect(await history(s)).toEqual([]);
      expect(
        await rows("SELECT 1 FROM public.subscriber_tags WHERE subscriber_id = $1", [s]),
      ).toEqual([]);
    }),
  );

  it(
    "a guest's \"Keep me informed\" follows the event's branch, its region's branches, or the branch chosen at a national event",
    tx(async () => {
      await guest(await event(), "branch@example.test", true);
      expect(await branchesOf("branch@example.test")).toEqual([ids.b1]);
      await guest(await event({ scope: "region" }), "region@example.test", true);
      expect(await branchesOf("region@example.test")).toEqual([ids.b1, ids.b2]);
      const national = await event({ scope: "national" });
      await service();
      await fails(
        "SELECT public.guest_register($1, 'G', 'n@example.test', NULL, 1, true)",
        [national],
        "Please choose a branch",
      );
      await guest(national, "national@example.test", true, ids.b3);
      expect(await branchesOf("national@example.test")).toEqual([ids.b3]);
      // Already subscribed: the new event's branch is added.
      await guest(await event({ branch: ids.b2 }), "branch@example.test", true);
      expect(await branchesOf("branch@example.test")).toEqual([ids.b1, ids.b2]);
    }),
  );

  it(
    "a member's tick confirms at once and links their registrations; the history follows attendance and cancellations",
    tx(async () => {
      const e = await event();
      await as("member");
      await db.query("SELECT public.register_for_event($1)", [e]);
      expect(await val("SELECT public.get_my_event_updates()")).toEqual({
        subscribed: false,
        branches: [],
      });
      expect(await val("SELECT public.keep_me_informed($1)", [e])).toEqual({
        subscribed: true,
        branches: 1,
      });
      expect(await val("SELECT public.get_my_event_updates()")).toEqual({
        subscribed: true,
        branches: [ids.b1],
      });
      await service();
      const s = await val<string>(
        "SELECT id FROM public.subscribers WHERE email = 'member@example.test' AND source = 'member_registration' AND confirmed_at IS NOT NULL",
      );
      expect(await history(s)).toEqual([{ event_id: e, attended: false }]);
      await db.query(
        "UPDATE public.event_registrations SET status = 'attended' WHERE event_id = $1",
        [e],
      );
      expect(await history(s)).toEqual([{ event_id: e, attended: true }]);
      await db.query(
        "UPDATE public.event_registrations SET status = 'cancelled' WHERE event_id = $1",
        [e],
      );
      expect(await history(s)).toEqual([]);
      // A national event: the member's own branch.
      const national = await event({ scope: "national" });
      await as("member");
      await db.query("SELECT public.keep_me_informed($1)", [national]);
      expect(await branchesOf("member@example.test")).toEqual([ids.b1]);
    }),
  );
});

describe("who sees the mailing list", () => {
  it(
    "Branch Managers see their branch's contacts with their whole history; others are refused; counts per branch for RDs and NCs",
    tx(async () => {
      const own = await event();
      const other = await event({ branch: ids.b2 });
      const both = await subscriber("both@example.test", [ids.b1, ids.b2]);
      await subscriber("b2only@example.test", [ids.b2]);
      await guest(own, "both@example.test");
      await guest(other, "both@example.test");
      await service();
      await db.query("UPDATE public.event_registrations SET status = 'attended'");

      const mine = await contacts("bm1");
      expect(mine.contacts.map((c) => [c.email, c.attended])).toEqual([["both@example.test", 2]]);
      await as("bm1");
      const detail = await val<{ events: { event_id: string }[] }>(
        "SELECT public.get_mailing_contact($1)",
        [both],
      );
      expect(detail.events.map((x) => x.event_id).sort()).toEqual([own, other].sort());
      expect((await contacts("bm2")).total).toBe(2);
      for (const who of ["vol1", "rd", "member"] as const) {
        await as(who);
        await fails("SELECT public.get_mailing_contacts()", [], "Not allowed");
        await fails("SELECT public.list_mailing_segments()", [], "Not allowed");
      }
      await as("nc", "aal2");
      await fails("SELECT public.get_mailing_contacts()", [], "Not allowed");
      const counts = await val<{ branch_id: string; contacts: number }[]>(
        "SELECT public.get_mailing_counts()",
      );
      expect(
        Object.fromEntries(
          counts
            .filter((c) => [ids.b1, ids.b2, ids.b3].includes(c.branch_id))
            .map((c) => [c.branch_id, c.contacts]),
        ),
      ).toEqual({ [ids.b1]: 1, [ids.b2]: 2, [ids.b3]: 0 });
      await as("rd");
      expect(
        (await val<{ branch: string }[]>("SELECT public.get_mailing_counts()")).map(
          (b) => b.branch,
        ),
      ).toEqual(["Branch One", "Branch Two"]);
      await as("vol1");
      await fails("SELECT public.get_mailing_counts()", [], "Not allowed");
      // Another branch's manager cannot tag this branch's contact with their own tag or read it.
      const t2 = await tag("Helpers", "bm2");
      await as("bm2");
      await db.query("SELECT public.set_mailing_contact_tag($1, $2, true)", [both, t2]);
      expect((await contacts("bm1")).contacts[0]!.tags).toEqual([]);
      await as("bm1");
      await fails(
        "SELECT public.set_mailing_contact_tag($1, $2, true)",
        [both, t2],
        "Tag not found",
      );
      await service();
      const b2only = await val<string>(
        "SELECT id FROM public.subscribers WHERE email = 'b2only@example.test'",
      );
      await as("bm1");
      await fails("SELECT public.get_mailing_contact($1)", [b2only], "Contact not found");
    }),
  );

  it(
    "no client reaches the new tables or the internal functions",
    tx(async () => {
      for (const who of ["anon", "authenticated"]) {
        await service();
        await db.exec(`SET LOCAL ROLE ${who}`);
        for (const table of [
          "subscriber_branches",
          "subscriber_events",
          "mailing_tags",
          "subscriber_tags",
          "mailing_segments",
        ])
          await fails(`SELECT 1 FROM public.${table}`, [], "permission denied");
        for (const sql of [
          "SELECT public.mailing_segment_ids(NULL, '{}'::jsonb)",
          "SELECT public.subscriber_history_backfill(NULL)",
          "SELECT public.announcement_send_days(1)",
          "SELECT public.subscriber_signup('a@example.test', NULL, NULL::uuid[], 'landing')",
        ])
          await fails(sql, [], "permission denied");
      }
      await service();
      await db.exec("SET LOCAL ROLE anon");
      await fails("SELECT public.get_mailing_contacts()", [], "permission denied");
      await fails("SELECT public.keep_me_informed(NULL)", [], "permission denied");
    }),
  );
});

describe("tags and segments", () => {
  it(
    "any tag name; names are unique per branch",
    tx(async () => {
      await as("bm1");
      await fails("SELECT public.create_mailing_tag('  ')", [], "Invalid tag name");
      for (const name of ["Muslim families", "Halal food", "Kürtler"]) await tag(name);
      await tag("Students");
      await fails(
        "SELECT public.create_mailing_tag('students')",
        [],
        "A tag with this name already exists",
      );
      await tag("Students", "bm2"); // another branch
      const t = await tag("Speakers");
      await as("bm1");
      expect(await val("SELECT public.rename_mailing_tag($1, 'Arab speakers')", [t])).toEqual({
        id: t,
        name: "Arab speakers",
      });
    }),
  );

  it(
    "segments filter by tags, source, join date and events; only valid filters are saved",
    tx(async () => {
      const e1 = await event();
      const e2 = await event();
      const ada = await subscriber("ada@example.test");
      await subscriber("bo@example.test");
      await guest(e1, "ada@example.test");
      await guest(e2, "ada@example.test");
      await guest(e1, "cy@example.test", true); // joins from the registration
      await service();
      await db.query("UPDATE public.event_registrations SET status = 'attended'");
      const t = await tag("Speakers");
      await as("bm1");
      await db.query("SELECT public.set_mailing_contact_tag($1, $2, true)", [ada, t]);

      const emails = async (filter: Row) =>
        (await contacts("bm1", filter)).contacts.map((c) => c.email).sort();
      expect(await emails({})).toEqual(["ada@example.test", "bo@example.test", "cy@example.test"]);
      expect(await emails({ tags_any: [t] })).toEqual(["ada@example.test"]);
      expect(await emails({ tags_none: [t] })).toEqual(["bo@example.test", "cy@example.test"]);
      expect(await emails({ sources: ["event_registration"] })).toEqual(["cy@example.test"]);
      expect(await emails({ min_attended: 2 })).toEqual(["ada@example.test"]);
      expect(await emails({ attended_events: [e1] })).toEqual([
        "ada@example.test",
        "cy@example.test",
      ]);
      expect(await emails({ registered_events: [e2], joined_after: "2000-01-01" })).toEqual([
        "ada@example.test",
      ]);
      expect(await emails({ joined_before: "2000-01-01" })).toEqual([]);
      expect((await contacts("bm1", null, "ADA@")).total).toBe(1);

      const other = await event({ branch: ids.b2 });
      expect(await emails({ attended_events: [other] })).toEqual([]); // any public event may be used
      const t2 = await tag("Other", "bm2");
      await as("bm1");
      for (const bad of [
        { religion: ["x"] },
        { tags_any: [t2] },
        { sources: ["imported"] },
        { min_attended: 0 },
        { joined_after: "2026-02-30" },
        { tags_any: "x" },
        { branches_any: [id(99)] },
        { answers: [{ question_id: id(99), value: "x" }] },
        { answers: [{ value: "x" }] },
      ])
        await fails(
          "SELECT public.save_mailing_segment(NULL, 'Bad', $1::jsonb)",
          [json(bad)],
          "Invalid segment",
        );
      const seg = await val<{ id: string; filter: Row; contacts: number }>(
        "SELECT public.save_mailing_segment(NULL, 'Speakers', $1::jsonb)",
        [json({ tags_any: [t], sources: [], min_attended: null })],
      );
      expect(seg).toMatchObject({ filter: { tags_any: [t] }, contacts: 1 });
      await fails(
        "SELECT public.save_mailing_segment(NULL, 'speakers', '{}'::jsonb)",
        [],
        "A segment with this name already exists",
      );
      await db.query("SELECT public.delete_mailing_tag($1)", [t]);
      await service();
      expect(
        await val("SELECT filter FROM public.mailing_segments WHERE id = $1", [seg.id]),
      ).toEqual({});
      await as("bm2");
      await fails("SELECT public.delete_mailing_segment($1)", [seg.id], "Segment not found");
    }),
  );

  it(
    "segments filter on answers to event questions (any event) and on other branches followed",
    tx(async () => {
      const e1 = await event();
      const e2 = await event({ branch: ids.b2 });
      await as("bm1");
      const [diet] = await val<{ id: string }[]>(
        "SELECT public.set_event_questions($1, $2::jsonb)",
        [
          e1,
          json([
            {
              type: "single_choice",
              label: "Diet",
              required: false,
              options: ["Vegetarian", "Halal"],
              allow_other: true,
            },
          ]),
        ],
      );
      await as("bm2");
      const [org] = await val<{ id: string }[]>(
        "SELECT public.set_event_questions($1, $2::jsonb)",
        [e2, json([{ type: "short_text", label: "Organisation", required: false }])],
      );
      await subscriber("ada@example.test", [ids.b1, ids.b2]);
      await subscriber("bo@example.test");
      await subscriber("cy@example.test");
      const reg = async (e: string, email: string, answers: Row) => {
        await service();
        const r = await val<{ registration_id: string }>(
          "SELECT public.guest_register($1, 'G', $2, NULL, 1, false, $3::jsonb)",
          [e, email, json(answers)],
        );
        await db.query("SELECT public.guest_confirm($1)", [r.registration_id]);
      };
      await reg(e1, "ada@example.test", { [diet!.id]: "Halal" });
      await reg(e1, "bo@example.test", { [diet!.id]: { other: "Kosher" } });
      await reg(e2, "ada@example.test", { [org!.id]: "Leeds Interfaith Forum" });

      const emails = async (filter: Row) =>
        (await contacts("bm1", filter)).contacts.map((c) => c.email).sort();
      expect(await emails({ answers: [{ question_id: diet!.id, value: "Halal" }] })).toEqual([
        "ada@example.test",
      ]);
      expect(await emails({ answers: [{ question_id: diet!.id, value: "__other__" }] })).toEqual([
        "bo@example.test",
      ]);
      expect(await emails({ answers: [{ question_id: diet!.id, contains: "kosh" }] })).toEqual([
        "bo@example.test",
      ]);
      expect(await emails({ answers: [{ question_id: diet!.id }] })).toEqual([
        "ada@example.test",
        "bo@example.test",
      ]);
      expect(
        await emails({
          answers: [
            { question_id: diet!.id, value: "Halal" },
            { question_id: org!.id, contains: "interfaith" },
          ],
        }),
      ).toEqual(["ada@example.test"]);
      expect(await emails({ branches_any: [ids.b2] })).toEqual(["ada@example.test"]);
      await as("bm1");
      const ada = await val<string>(
        "SELECT (public.get_mailing_contacts('ada@'))->'contacts'->0->>'id'",
      );
      const detail = await val<{ events: { answers: { label: string; value: unknown }[] }[] }>(
        "SELECT public.get_mailing_contact($1)",
        [ada],
      );
      expect(
        detail.events
          .flatMap((e) => e.answers)
          .map((a) => [a.label, a.value])
          .sort(),
      ).toEqual([
        ["Diet", "Halal"],
        ["Organisation", "Leeds Interfaith Forum"],
      ]);
    }),
  );

  it(
    "Branch Managers edit a contact's name and remove a contact from their list",
    tx(async () => {
      const ada = await subscriber("ada@example.test", [ids.b1, ids.b2]);
      const t = await tag("Speakers");
      await as("bm1");
      await db.query("SELECT public.set_mailing_contact_tag($1, $2, true)", [ada, t]);
      expect(
        await val("SELECT public.update_mailing_contact($1, '  Ada  Lovelace ')", [ada]),
      ).toMatchObject({
        full_name: "Ada Lovelace",
      });
      await db.query("SELECT public.remove_mailing_contact($1)", [ada]);
      expect((await contacts("bm1")).total).toBe(0);
      expect(await branchesOf("ada@example.test")).toEqual([ids.b2]);
      expect(
        await rows("SELECT 1 FROM public.subscriber_tags WHERE subscriber_id = $1", [ada]),
      ).toEqual([]);
      await as("bm1");
      await fails("SELECT public.update_mailing_contact($1, 'X')", [ada], "Contact not found");
      await as("vol1");
      await fails("SELECT public.remove_mailing_contact($1)", [ada], "Not allowed");
    }),
  );
});

describe("sending", () => {
  it(
    "a segment send: estimate, once per subscriber and event, progress in the send log",
    tx(async () => {
      const e = await event();
      const ada = await subscriber("ada@example.test");
      const bo = await subscriber("bo@example.test");
      await subscriber("b2@example.test", [ids.b2]);
      const t = await tag("Speakers");
      await as("bm1");
      await db.query("SELECT public.set_mailing_contact_tag($1, $2, true)", [ada, t]);
      const seg = await val<{ id: string }>(
        "SELECT public.save_mailing_segment(NULL, 'Speakers', $1::jsonb)",
        [json({ tags_any: [t] })],
      );
      expect(
        await val("SELECT public.announce_event_to_segment($1, $2, NULL, true)", [e, seg.id]),
      ).toMatchObject({
        recipients: 1,
        already: 0,
        days: 1,
        before_start: true,
      });
      expect(
        await val("SELECT public.announce_event_to_segment($1, $2)", [e, seg.id]),
      ).toMatchObject({ recipients: 1 });
      // The whole branch next: Ada already has this event's announcement.
      expect(
        await val("SELECT public.announce_event_to_segment($1, NULL, NULL, true)", [e]),
      ).toMatchObject({
        recipients: 1,
        already: 1,
      });
      await db.query("SELECT public.announce_event_to_segment($1)", [e]);
      await service();
      expect(
        await rows(
          "SELECT subscriber_id FROM public.email_outbox WHERE template = 'event_announcement' ORDER BY subscriber_id",
        ),
      ).toEqual([ada, bo].sort().map((subscriber_id) => ({ subscriber_id })));
      // Ada's email is sent; Bo unsubscribes before theirs goes (cancelled = skipped).
      await db.query(
        "UPDATE public.email_outbox SET status = 'sent', sent_at = now() WHERE template = 'event_announcement' AND subscriber_id = $1",
        [ada],
      );
      await db.query("SELECT public.subscriber_unsubscribe($1)", [bo]);
      await as("bm1");
      expect(
        await rows(
          "SELECT target, segment_name, recipients, sent, skipped, failed, waiting FROM public.get_event_announcements($1) ORDER BY segment_name NULLS LAST",
          [e],
        ),
      ).toEqual([
        {
          target: "segment",
          segment_name: "Speakers",
          recipients: 1,
          sent: 1,
          skipped: 0,
          failed: 0,
          waiting: 0,
        },
        {
          target: "segment",
          segment_name: null,
          recipients: 1,
          sent: 0,
          skipped: 1,
          failed: 0,
          waiting: 0,
        },
      ]);
      // Only the branch's Branch Managers send to segments; the other branch's segment is not reachable.
      await as("rd");
      await fails("SELECT public.announce_event_to_segment($1)", [e], "Not allowed");
      await as("bm2");
      await fails("SELECT public.announce_event_to_segment($1)", [e], "Not allowed");
      // The old targets no longer have "any branch": Branch Two's subscriber is not in a Branch One send.
      await as("bm1");
      expect(
        await val("SELECT public.announce_event($1, 'branch', $2, NULL, true)", [e, ids.b1]),
      ).toBe(0);
    }),
  );

  it(
    "at most 150 announcements a London day; other emails go first; the estimate counts the days",
    tx(async () => {
      const e = await event({ days: 2 });
      await service();
      await db.query(
        `INSERT INTO public.subscribers(email, source, confirmed_at) SELECT 'bulk' || g || '@example.test', 'landing', now() FROM generate_series(1, 160) g`,
      );
      await db.query(
        `INSERT INTO public.email_outbox(template, subscriber_id, event_id) SELECT 'event_announcement', id, $1 FROM public.subscribers WHERE email LIKE 'bulk%'`,
        [e],
      );
      await db.query(
        `INSERT INTO public.subscriber_branches(subscriber_id, branch_id) SELECT id, $1 FROM public.subscribers WHERE email LIKE 'bulk%'`,
        [ids.b1],
      );
      await db.query("INSERT INTO public.email_outbox(template, user_id) VALUES ('notice', $1)", [
        ids.vol1,
      ]);
      expect(await val("SELECT public.announcement_send_days(0)")).toBe(0);
      expect(await val("SELECT public.announcement_send_days(140)")).toBe(2); // 300: 150 today, 150 tomorrow
      expect(await val("SELECT public.announcement_send_days(141)")).toBe(3);
      const first = await rows<{ template: string }>(
        "SELECT template FROM public.claim_email_batch(100, 5)",
      );
      expect(first[0]!.template).toBe("notice");
      const second = await rows("SELECT 1 FROM public.claim_email_batch(100, 5)");
      const third = await rows("SELECT 1 FROM public.claim_email_batch(100, 5)");
      expect(first.length - 1 + second.length + third.length).toBe(150);
      expect(
        await val("SELECT count(*)::int FROM public.email_outbox WHERE status = 'pending'"),
      ).toBe(10);
      // 150 in flight today and 10 waiting, plus these 160 (no dedupe key in this setup): tomorrow and the day after,
      // which is the event's day.
      await as("bm1");
      expect(
        await val("SELECT public.announce_event_to_segment($1, NULL, NULL, true)", [e]),
      ).toMatchObject({
        recipients: 160,
        days: 3,
        before_start: false,
      });
    }),
  );

  it(
    "a test send goes to the sender only, at most 5 an hour",
    tx(async () => {
      const e = await event();
      await as("bm1");
      for (let i = 0; i < 5; i++) await db.query("SELECT public.queue_announcement_test($1)", [e]);
      await fails("SELECT public.queue_announcement_test($1)", [e], "Too many test emails");
      await service();
      expect(
        await rows(
          "SELECT DISTINCT user_id, priority FROM public.email_outbox WHERE template = 'event_announcement_test'",
        ),
      ).toEqual([{ user_id: ids.bm1, priority: 1 }]);
      await as("vol1");
      await fails("SELECT public.queue_announcement_test($1)", [e], "Not allowed");
    }),
  );
});

describe("members' email updates switch (20270102090000_mailing_list_members.sql)", () => {
  const consent = async (who: Who, updates: boolean) => {
    await as(who);
    await db.query("SELECT public.set_consent_preferences(false, $1)", [updates]);
  };
  const updates = async (who: Who) => {
    await as(who);
    return val<{ subscribed: boolean; branches: string[] }>("SELECT public.get_my_event_updates()");
  };

  it(
    "the profile switch subscribes and unsubscribes; following a branch adds it; the unsubscribe link turns it off",
    tx(async () => {
      await consent("member", true);
      expect(await updates("member")).toEqual({ subscribed: true, branches: [ids.b1] });
      await service();
      expect(
        await val(
          "SELECT source FROM public.subscribers WHERE email = 'member@example.test' AND confirmed_at IS NOT NULL",
        ),
      ).toBe("member_registration");
      await db.query(
        "INSERT INTO public.user_followed_branches(user_id, branch_id) VALUES ($1, $2)",
        [ids.member, ids.b2],
      );
      expect((await updates("member")).branches).toEqual([ids.b1, ids.b2]);
      await consent("member", false);
      expect(await updates("member")).toEqual({ subscribed: false, branches: [] });
      expect(await branchesOf("member@example.test")).toEqual([]);

      await consent("member", true);
      await service();
      const sub = await val<string>(
        "SELECT id FROM public.subscribers WHERE email = 'member@example.test'",
      );
      await db.query("SELECT public.subscriber_unsubscribe($1)", [sub]);
      expect(
        await val(
          "SELECT updates_email_consent FROM public.consent_preferences WHERE user_id = $1",
          [ids.member],
        ),
      ).toBe(false);
    }),
  );

  it(
    '"Keep me informed" at a registration turns the switch on without changing the event\'s branches',
    tx(async () => {
      const e = await event({ branch: ids.b2 });
      await as("member");
      await db.query("SELECT public.keep_me_informed($1)", [e]);
      await service();
      expect(
        await val(
          "SELECT updates_email_consent FROM public.consent_preferences WHERE user_id = $1",
          [ids.member],
        ),
      ).toBe(true);
      expect(await branchesOf("member@example.test")).toEqual([ids.b2]);
    }),
  );

  it("the privacy notice is now 1.9", async () => {
    await service();
    expect(await val("SELECT public.privacy_notice_version()")).toBe("1.9");
  });
});
