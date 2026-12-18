import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase, PRIVACY_VERSION } from "./recycle-db-fixture";

// Meetings without a required audience, "Only me (private)" meetings and guests from outside
// (20270115090000_meetings_private_and_guests.sql), against every migration in PGlite: volunteers create meetings with
// or without invitees and without choosing an audience; a private meeting and its tasks reach only the creator, the
// invitees and the tasks' assignees (never managers, trustees or the branch), in lists, the calendar, the Recycle Bin
// and carry-over; guests are saved with the meeting, their emails shown only to editors, and their invitation,
// "Updated" and "Cancelled" emails queued only when due. Each test is rolled back.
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
  vol: id(12),
  vol2: id(13),
  vol3: id(14),
  tr: id(15),
  other: id(16),
};
type Row = Record<string, unknown>;
type Guest = {
  id: string;
  name: string;
  organisation: string | null;
  email: string | null;
  invited: boolean;
};

async function as(user: string | null) {
  await db.exec("RESET ROLE");
  await db.query(
    "SELECT set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.aal','aal1',true)",
    [user ?? ""],
  );
  if (user) await db.exec("SET LOCAL ROLE authenticated");
}
async function q<T = Row>(sql: string, params: unknown[] = []) {
  return (await db.query<T>(sql, params)).rows;
}
async function one<T = unknown>(sql: string, params: unknown[] = []) {
  return (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T;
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
const meetingIn = (p: Row = {}) => {
  const m: Row = {
    scope: "branch",
    branch_id: ids.b1,
    title: "Committee",
    starts_at: new Date(Date.now() + 7 * day).toISOString(),
    ends_at: new Date(Date.now() + 7 * day + 3600000).toISOString(),
    location_type: "in_person",
    location: "Hall",
    ...p,
  };
  return json(m);
};
const createMeeting = (p: Row = {}) =>
  one<string>("SELECT public.create_meeting($1::jsonb) v", [meetingIn(p)]);
const updateMeeting = (m: string, p: Row) =>
  db.query("SELECT public.update_meeting($1, $2::jsonb)", [m, json(p)]);
const getMeeting = (m: string) => one<Row | null>("SELECT public.get_meeting($1) v", [m]);
const listed = async () =>
  (await one<{ id: string }[]>("SELECT public.list_meetings() v")).map((m) => m.id);
const item = (m: string, title = "Iftar") =>
  one<string>("SELECT public.add_agenda_item($1,$2) v", [m, title]);
const decision = (i: string, text = "Book a caterer") =>
  one<string>("SELECT public.add_meeting_decision($1,$2) v", [i, text]);
const createTask = (p: Row) =>
  one<string>("SELECT public.create_task($1::jsonb) v", [
    json({ scope: "branch", branch_id: ids.b1, ...p }),
  ]);
const taskIds = async () =>
  (await one<{ id: string }[]>("SELECT public.list_tasks() v")).map((t) => t.id);
const canView = (fn: string, x: string) => one<boolean>(`SELECT public.${fn}($1) v`, [x]);
type Mail = { template: string; to_email: string; payload: Row; status: string };
const guestMail = () =>
  q<Mail>(
    `SELECT template, to_email, payload, status FROM email_outbox
     WHERE template IN ('meeting_guest_invite','meeting_guest_cancelled') ORDER BY to_email, template, payload->>'updated'`,
  );
/** The guest emails queued since the last markSent (rows made in one transaction share created_at). */
const pendingMail = async () => (await guestMail()).filter((e) => e.status === "pending");
const markSent = () =>
  db.query(
    "UPDATE email_outbox SET status='sent', sent_at=now() WHERE template LIKE 'meeting_guest_%' AND status='pending'",
  );
const binIds = async () =>
  (await q<{ id: string }>("SELECT id FROM public.list_recycle_bin('all','',0)")).map((r) => r.id);

/** As the volunteer: a private meeting (vol2 invited) with an item, a decision and a task for the volunteer. */
async function privateFixture() {
  await as(ids.vol);
  const meeting = await createMeeting({ audience: "private", invitee_ids: [ids.vol2] });
  const d = await decision(await item(meeting));
  const task = await createTask({ title: "Caterer quotes", decision_id: d });
  return { meeting, d, task };
}

beforeAll(async () => {
  await initializeRecycleDatabase(db);
  const people = Object.entries(ids).filter(([k]) => !["region", "b1", "b2"].includes(k));
  await db.exec(`INSERT INTO regions(id,name) VALUES ('${ids.region}','Region');
    INSERT INTO branches(id,name,region_id) VALUES ('${ids.b1}','One','${ids.region}'),('${ids.b2}','Two','${ids.region}');
    INSERT INTO auth.users(id, raw_user_meta_data) VALUES ${people
      .map(
        ([k, v]) =>
          `('${v}', jsonb_build_object('full_name','Person ${k}','privacy_notice_version','${PRIVACY_VERSION}'))`,
      )
      .join(",")};
    UPDATE profiles SET status='active';
    UPDATE profiles SET branch_id='${ids.b1}' WHERE id IN ('${ids.bm}','${ids.vol}','${ids.vol2}','${ids.vol3}','${ids.tr}');
    UPDATE profiles SET branch_id='${ids.b2}' WHERE id='${ids.other}';
    UPDATE profiles SET branch_id=NULL WHERE id='${ids.rd}';
    UPDATE user_roles SET role='volunteer' WHERE user_id IN ('${ids.vol}','${ids.vol2}','${ids.vol3}','${ids.other}');
    UPDATE user_roles SET role='branch_manager' WHERE user_id='${ids.bm}';
    UPDATE user_roles SET role='trustee' WHERE user_id='${ids.tr}';
    UPDATE user_roles SET role='regional_director', region_id='${ids.region}' WHERE user_id='${ids.rd}';`);
}, 60000);
afterAll(() => db.close());

describe("creating meetings", () => {
  it("a volunteer creates one without choosing an audience and with no invitees", () =>
    tx(async () => {
      await as(ids.vol);
      const m = await createMeeting();
      expect(await getMeeting(m)).toMatchObject({
        audience: "all",
        can_edit: true,
        invitees: [],
        guests: [],
      });
      // All volunteers: the rest of the branch sees it through its invitees only, managers always.
      await as(ids.bm);
      expect(await getMeeting(m)).toMatchObject({ can_edit: true });
    }));

  it("a volunteer invites people; a manager creates one with nobody invited", () =>
    tx(async () => {
      await as(ids.vol);
      const m = await createMeeting({ invitee_ids: [ids.vol2, ids.bm] });
      expect(
        ((await getMeeting(m))!["invitees"] as { id: string }[]).map((i) => i.id).sort(),
      ).toEqual([ids.bm, ids.vol2].sort());
      await as(ids.vol2);
      expect(await getMeeting(m)).toMatchObject({ can_edit: false });
      await as(ids.bm);
      const own = await createMeeting({ audience: "core" });
      expect(await getMeeting(own)).toMatchObject({ audience: "core", invitees: [] });
    }));

  it("volunteers edit and cancel only their own meetings; managers keep their rights on others", () =>
    tx(async () => {
      await as(ids.vol);
      const m = await createMeeting({ invitee_ids: [ids.vol2] });
      await as(ids.vol2);
      await fails("SELECT public.set_meeting_status($1,'cancelled')", [m], "Not allowed");
      await as(ids.bm);
      await updateMeeting(m, { title: "Renamed by the manager" });
      // A manager cannot make someone else's meeting private.
      await fails(
        "SELECT public.update_meeting($1, $2::jsonb)",
        [m, json({ audience: "private" })],
        "Only the person who created this meeting can make it private",
      );
      await as(ids.vol);
      await db.query("SELECT public.set_meeting_status($1,'cancelled')", [m]);
    }));
});

describe("Only me (private)", () => {
  it("is seen only by its creator and invitees: not the Branch Manager, the RD, other volunteers or the trustee", () =>
    tx(async () => {
      const { meeting } = await privateFixture();
      const event = await one<string>("SELECT event_id v FROM meetings WHERE id=$1", [meeting]);
      expect(await getMeeting(meeting)).toMatchObject({ audience: "private", can_edit: true });
      await as(ids.vol2);
      expect(await getMeeting(meeting)).toMatchObject({ can_edit: false });
      expect(await canView("can_view_event", event)).toBe(true);
      for (const who of [ids.bm, ids.rd, ids.vol3, ids.tr, ids.other]) {
        await as(who);
        expect(await getMeeting(meeting), who).toBeNull();
        expect(await listed(), who).not.toContain(meeting);
        expect(await canView("can_view_event", event), who).toBe(false);
        expect(await canView("can_edit_meeting", meeting), who).toBe(false);
        expect(await q("SELECT id FROM meetings WHERE id=$1", [meeting]), who).toEqual([]);
      }
      // Managers cannot change it through the meeting or the calendar entry either.
      await as(ids.bm);
      await fails("SELECT public.set_meeting_status($1,'cancelled')", [meeting], "Not allowed");
      await fails("SELECT public.delete_meeting($1)", [meeting], "Not allowed");
      expect(await canView("can_manage_event", event)).toBe(false);
    }));

  it("in any scope: a Regional Director's private region meeting", () =>
    tx(async () => {
      await as(ids.rd);
      const m = await createMeeting({
        scope: "region",
        branch_id: null,
        region_id: ids.region,
        audience: "private",
      });
      expect(await getMeeting(m)).toMatchObject({ audience: "private", scope: "region" });
      await as(ids.bm);
      expect(await getMeeting(m)).toBeNull();
    }));

  it("its tasks reach only the creator and assignees; the branch board, managers and the trustee never see them", () =>
    tx(async () => {
      const { d, task } = await privateFixture();
      // A volunteer's task without assignees goes to its creator.
      expect(
        await one("SELECT array_agg(user_id) v FROM task_assignees WHERE task_id=$1", [task]),
      ).toEqual([ids.vol]);
      const forVol3 = await createTask({
        title: "Hall keys",
        decision_id: d,
        assignee_ids: [ids.vol3],
      });
      for (const who of [ids.bm, ids.rd, ids.tr, ids.vol2]) {
        await as(who);
        expect(await taskIds(), who).not.toContain(task);
        expect(await canView("can_view_task", task), who).toBe(false);
        expect(await canView("can_edit_task", task), who).toBe(false);
      }
      // The assignee (not invited) sees the task, without the meeting or decision.
      await as(ids.vol3);
      expect(await taskIds()).toContain(forVol3);
      expect(await taskIds()).not.toContain(task);
      expect(await one("SELECT public.get_task($1) v", [forVol3])).toMatchObject({
        team_meeting: true,
        meeting_id: null,
        decision_id: null,
      });
      expect(await canView("can_edit_task", forVol3)).toBe(false);
      // The creator sees and edits both.
      await as(ids.vol);
      expect((await taskIds()).sort()).toEqual([task, forVol3].sort());
      expect(await canView("can_edit_task", forVol3)).toBe(true);
      // No "@all" group from its decisions.
      await fails(
        "SELECT public.create_task_group($1::jsonb)",
        [json({ branch_id: ids.b1, title: "Everyone", decision_id: d })],
        "Tasks from a private meeting cannot be assigned to a group",
      );
    }));

  it("stays private in recurring copies and carry-over", () =>
    tx(async () => {
      await as(ids.vol);
      const first = await createMeeting({
        audience: "private",
        recurrence: { freq: "weekly", interval: 1, count: 3 },
      });
      await as(null);
      expect(
        await q(
          "SELECT DISTINCT audience FROM meetings WHERE series_id=(SELECT series_id FROM meetings WHERE id=$1)",
          [first],
        ),
      ).toEqual([{ audience: "private" }]);
      // Carry-over: only into another private meeting.
      await as(ids.vol);
      const src = await item(first, "Budget");
      const open = await createMeeting({ title: "Open meeting" });
      expect(await one("SELECT public.list_meeting_carry_in($1) v", [open])).toEqual([]);
      await fails(
        "SELECT public.carry_over_agenda($1, $2::jsonb)",
        [open, json([{ item_id: src }])],
        "This agenda item cannot be carried over",
      );
      const next = await createMeeting({ title: "Next private", audience: "private" });
      expect(
        (
          await one<{ meeting_id: string; private: boolean }[]>(
            "SELECT public.list_meeting_carry_in($1) v",
            [next],
          )
        ).map((m) => [m.meeting_id, m.private]),
      ).toContainEqual([first, true]);
      expect(
        await one("SELECT public.carry_over_agenda($1, $2::jsonb) v", [
          next,
          json([{ item_id: src }]),
        ]),
      ).toBe(1);
    }));

  it("is left out of managers' Recycle Bin; a manager's own private meeting is not", () =>
    tx(async () => {
      const { meeting, task } = await privateFixture();
      await db.query("SELECT public.delete_task($1)", [task]);
      await db.query("SELECT public.delete_meeting($1)", [meeting]);
      await as(ids.bm);
      expect(await binIds()).not.toContain(meeting);
      expect(await binIds()).not.toContain(task);
      await fails("SELECT public.restore_item('meeting', $1)", [meeting], "cannot be restored");
      await fails(
        "SELECT public.permanent_delete_item('meeting', $1, 'DELETE')",
        [meeting],
        "Not allowed",
      );
      await fails("SELECT public.restore_item('task', $1)", [task], "cannot be restored");
      const own = await createMeeting({ audience: "private", title: "Mine" });
      await db.query("SELECT public.delete_meeting($1)", [own]);
      expect(await binIds()).toContain(own);
      await db.query("SELECT public.restore_item('meeting', $1)", [own]);
      expect(await getMeeting(own)).toMatchObject({ audience: "private" });
    }));
});

describe("guests from outside", () => {
  const guests = [
    {
      name: "Ayşe Demir",
      organisation: "Interfaith Forum",
      email: "Ayse@Example.org ",
      send_invite: true,
    },
    { name: "Tom Hill", email: "tom@example.org" },
    { name: "No Email Guest", organisation: "Council" },
  ];

  it("are saved with the meeting; everyone who sees it sees names, only editors see emails", () =>
    tx(async () => {
      await as(ids.vol);
      const m = await createMeeting({ invitee_ids: [ids.vol2], guests });
      const mine = (await getMeeting(m))!["guests"] as Guest[];
      expect(mine.map((g) => [g.name, g.organisation, g.email, g.invited])).toEqual([
        ["Ayşe Demir", "Interfaith Forum", "ayse@example.org", true],
        ["Tom Hill", null, "tom@example.org", false],
        ["No Email Guest", "Council", null, false],
      ]);
      await as(ids.vol2);
      const seen = (await getMeeting(m))!["guests"] as Guest[];
      expect(seen.map((g) => [g.name, g.organisation, g.email])).toEqual([
        ["Ayşe Demir", "Interfaith Forum", null],
        ["Tom Hill", null, null],
        ["No Email Guest", "Council", null],
      ]);
      // No direct access to the table.
      await fails("SELECT * FROM meeting_guests", [], /permission denied/);
      await fails(
        "INSERT INTO meeting_guests(meeting_id, name) VALUES ($1, 'x')",
        [m],
        /permission denied/,
      );
      // Removing one and editing another.
      await as(ids.vol);
      await updateMeeting(m, {
        guests: [
          { id: mine[0]!.id, name: "Ayşe Demir", organisation: "Forum", email: "ayse@example.org" },
          { id: mine[2]!.id, name: "No Email Guest" },
        ],
      });
      expect(
        ((await getMeeting(m))!["guests"] as Guest[]).map((g) => [g.id, g.organisation]),
      ).toEqual([
        [mine[0]!.id, "Forum"],
        [mine[2]!.id, null],
      ]);
    }));

  it("are validated: a name is required, an email must look like one, at most 100", () =>
    tx(async () => {
      await as(ids.vol);
      await fails(
        "SELECT public.create_meeting($1::jsonb)",
        [meetingIn({ guests: [{ name: "  " }] })],
        "Guest name is required",
      );
      await fails(
        "SELECT public.create_meeting($1::jsonb)",
        [meetingIn({ guests: [{ name: "A", email: "not-an-email" }] })],
        "Guest email is not valid",
      );
      await fails(
        "SELECT public.create_meeting($1::jsonb)",
        [meetingIn({ guests: Array.from({ length: 101 }, (_, i) => ({ name: `G${i}` })) })],
        "Too many guests",
      );
    }));

  it("get an invitation only when ticked, an update only after a date, time or place change, and a cancellation", () =>
    tx(async () => {
      await as(ids.vol);
      const m = await createMeeting({ guests });
      await as(null);
      expect(
        (await pendingMail()).map((e) => [e.template, e.to_email, e.payload["updated"]]),
      ).toEqual([["meeting_guest_invite", "ayse@example.org", false]]);
      await markSent();
      // A title change: nothing. A new time: "Updated" to the invited guest only.
      await as(ids.vol);
      await updateMeeting(m, { title: "New title" });
      await as(null);
      expect(await pendingMail()).toEqual([]);
      await as(ids.vol);
      const later = Date.now() + 8 * day;
      await updateMeeting(m, {
        starts_at: new Date(later).toISOString(),
        ends_at: new Date(later + 3600000).toISOString(),
      });
      await as(null);
      expect(
        (await pendingMail()).map((e) => [e.template, e.to_email, e.payload["updated"]]),
      ).toEqual([["meeting_guest_invite", "ayse@example.org", true]]);
      await markSent();
      // Ticking Tom later: his first invitation; a second change before it went keeps it a first invitation.
      await as(ids.vol);
      const list = (await getMeeting(m))!["guests"] as Guest[];
      await updateMeeting(m, {
        guests: list.map((g) => ({ ...g, send_invite: g.name === "Tom Hill" })),
      });
      await updateMeeting(m, { location: "Library" });
      await as(null);
      expect(
        (await pendingMail()).map((e) => [e.template, e.to_email, e.payload["updated"]]),
      ).toEqual([
        ["meeting_guest_invite", "ayse@example.org", true],
        ["meeting_guest_invite", "tom@example.org", false],
      ]);
      await db.query(
        "UPDATE email_outbox SET status='sent', sent_at=now() WHERE status='pending' AND to_email='ayse@example.org'",
      );
      // Cancelling: "Cancelled" to Ayşe, with the calendar sequence moved on; Tom's unsent invitation is withdrawn
      // instead. Reopening invites nobody.
      await as(ids.vol);
      await db.query("SELECT public.set_meeting_status($1,'cancelled')", [m]);
      await db.query("SELECT public.set_meeting_status($1,'scheduled')", [m]);
      await as(null);
      const pending = await pendingMail();
      expect(pending.map((e) => [e.template, e.to_email])).toEqual([
        ["meeting_guest_cancelled", "ayse@example.org"],
      ]);
      expect(pending[0]!.payload).toMatchObject({ title: "New title", branch: "One", sequence: 3 });
      expect(
        await q(
          "SELECT name, invited_at FROM meeting_guests WHERE meeting_id=$1 AND email IS NOT NULL ORDER BY position",
          [m],
        ),
      ).toEqual([
        { name: "Ayşe Demir", invited_at: null },
        { name: "Tom Hill", invited_at: null },
      ]);
    }));

  it("moving to the Recycle Bin cancels; restoring does not invite again; permanent delete removes them", () =>
    tx(async () => {
      await as(ids.bm);
      const m = await createMeeting({ audience: "core", guests: [guests[0]] });
      await as(null);
      await markSent();
      await as(ids.bm);
      await db.query("SELECT public.delete_meeting($1)", [m]);
      await db.query("SELECT public.restore_item('meeting', $1)", [m]);
      await as(null);
      expect((await guestMail()).map((e) => e.template)).toEqual([
        "meeting_guest_cancelled",
        "meeting_guest_invite",
      ]);
      await as(ids.bm);
      await db.query("SELECT public.delete_meeting($1)", [m]);
      await db.query("SELECT public.permanent_delete_item('meeting', $1, 'DELETE')", [m]);
      await as(null);
      expect(await one("SELECT count(*)::int v FROM meeting_guests WHERE meeting_id=$1", [m])).toBe(
        0,
      );
      // The cancellation already queued is kept (it carries its own copy of the details).
      expect((await guestMail()).map((e) => e.template)).toEqual([
        "meeting_guest_cancelled",
        "meeting_guest_invite",
      ]);
    }));

  it("work with Only me, and recurring copies get the guests without invitations", () =>
    tx(async () => {
      await as(ids.vol);
      const first = await createMeeting({
        audience: "private",
        guests: [guests[0]],
        recurrence: { freq: "weekly", interval: 1, count: 3 },
      });
      await as(null);
      expect(
        await q(
          `SELECT g.name, g.email, g.invited_at IS NOT NULL invited FROM meeting_guests g JOIN meetings m ON m.id = g.meeting_id
           WHERE m.series_id=(SELECT series_id FROM meetings WHERE id=$1) ORDER BY m.series_position`,
          [first],
        ),
      ).toEqual([
        { name: "Ayşe Demir", email: "ayse@example.org", invited: true },
        { name: "Ayşe Demir", email: "ayse@example.org", invited: false },
        { name: "Ayşe Demir", email: "ayse@example.org", invited: false },
      ]);
      expect(await guestMail()).toHaveLength(1);
    }));
});

describe("grants and security attributes", () => {
  const INTERNAL = [
    "work_private(uuid,uuid)",
    "work_private_owner(uuid,uuid,uuid)",
    "work_private_other(uuid,uuid,uuid)",
    "meeting_guest_enqueue(meeting_guests,text)",
    "meeting_guests_sync(uuid)",
    "meeting_guests_cancel(uuid)",
    "meeting_set_guests(meetings,jsonb)",
  ];
  it("helpers: nobody but the definer; SECURITY DEFINER with search_path=public; RLS on meeting_guests", async () => {
    await db.exec("RESET ROLE");
    for (const fn of INTERNAL) {
      const row = (
        await q<{ secdef: boolean; config: string[] | null }>(
          `SELECT p.prosecdef secdef, p.proconfig config FROM pg_proc p WHERE p.oid = 'public.${fn}'::regprocedure`,
        )
      )[0]!;
      expect(row.secdef, fn).toBe(true);
      expect(row.config, fn).toContain("search_path=public");
      for (const role of ["anon", "authenticated"]) {
        expect(
          await one(`SELECT has_function_privilege('${role}','public.${fn}','EXECUTE') v`),
          `${role} ${fn}`,
        ).toBe(false);
      }
    }
    expect(
      await one(
        "SELECT relrowsecurity v FROM pg_class WHERE oid='public.meeting_guests'::regclass",
      ),
    ).toBe(true);
    for (const role of ["anon", "authenticated"]) {
      for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
        expect(
          await one(`SELECT has_table_privilege('${role}','public.meeting_guests','${priv}') v`),
          `${role} ${priv}`,
        ).toBe(false);
      }
    }
  });
});
