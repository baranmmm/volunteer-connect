import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase } from "./recycle-db-fixture";

// Volunteers never get the daily summary email (20261229090000_volunteer_no_digest.sql): what is about them is emailed
// at once, the rest has no email; other roles are unchanged. Every migration in PGlite; each test is rolled back.
const db = new PGlite();
const id = (n: number) => {
  const h = n.toString(16).padStart(2, "0");
  return `${h.repeat(4)}-${h.repeat(2)}-4${h}${h[0]}-8${h}${h[0]}-${h.repeat(6)}`;
};
const ids = {
  region: id(1),
  b1: id(2),
  rd: id(10),
  bm1: id(11),
  vol1: id(12),
  vol1b: id(13),
  tr1: id(14),
};
type Row = Record<string, unknown>;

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
  const row = (await db.query<{ v: T }>(sql, params)).rows[0];
  return row?.v as T;
}
async function tx(action: () => Promise<void>) {
  await db.exec("BEGIN");
  try {
    await action();
  } finally {
    await db.exec("ROLLBACK");
  }
}
/** A notice for this person, created by the internal notify() (no actor). */
const notifyAs = async (user: string, kind: string) => {
  await as(null);
  return one<string>(
    "SELECT public.notify($1, $2, 'task', gen_random_uuid(), 'Title', '/tasks') v",
    [user, kind],
  );
};
const notice = async (nid: string) => {
  await as(null);
  return (
    await q<{ email_digest: boolean }>("SELECT email_digest FROM notifications WHERE id=$1", [nid])
  )[0];
};
const noticeEmails = async (nid: string) => {
  await as(null);
  return one<number>(
    "SELECT count(*)::int v FROM email_outbox WHERE notification_id=$1 AND template='notice'",
    [nid],
  );
};
const summaries = async (user: string) => {
  await as(null);
  return one<number>(
    "SELECT count(*)::int v FROM email_outbox WHERE user_id=$1 AND template='daily_digest'",
    [user],
  );
};

// What a volunteer is emailed at once (task reminders have their own email, run_task_reminders).
const VOLUNTEER_AT_ONCE = [
  "task_assigned",
  "task_group_created",
  "task_note_mention",
  // 20261230090000: someone took or joined their task; a note on their task.
  "task_joined",
  "task_note_added",
  "meeting_invited",
  "meeting_changed",
  "meeting_cancelled",
  "task_request_accepted",
  "task_request_declined",
  "meeting_request_approved",
  "meeting_request_declined",
  "media_upload_approved",
  "media_download_declined",
  "role_changed",
  "core_team_changed",
];
// What used to wait for the daily summary and now has no email for a volunteer.
const VOLUNTEER_NO_EMAIL = ["task_status_changed", "media_photo_nudge", "message_received"];

beforeAll(async () => {
  await initializeRecycleDatabase(db);
  const members = [ids.rd, ids.bm1, ids.vol1, ids.vol1b, ids.tr1];
  await db.exec(`INSERT INTO regions(id,name) VALUES ('${ids.region}','Region');
    INSERT INTO branches(id,name,region_id) VALUES ('${ids.b1}','Riverside','${ids.region}');
    INSERT INTO auth.users(id, raw_user_meta_data) SELECT x, jsonb_build_object('full_name','Person '||left(x::text,2),'privacy_notice_version',public.privacy_notice_version())
      FROM unnest(ARRAY['${members.join("','")}']::uuid[]) x;
    UPDATE profiles SET status='active';
    UPDATE profiles SET branch_id='${ids.b1}' WHERE id IN ('${ids.bm1}','${ids.vol1}','${ids.vol1b}','${ids.tr1}');
    UPDATE profiles SET branch_id=NULL WHERE id = '${ids.rd}';
    UPDATE user_roles SET role='branch_manager' WHERE user_id='${ids.bm1}';
    UPDATE user_roles SET role='trustee' WHERE user_id='${ids.tr1}';
    UPDATE user_roles SET role='regional_director', region_id='${ids.region}' WHERE user_id='${ids.rd}';`);
}, 60000);
afterAll(async () => db.close());

describe("volunteers: no daily summary", () => {
  it("only a plain volunteer goes without the summary; trustees, BMs and RDs keep it", () =>
    tx(async () => {
      await as(null);
      const gets = (u: string) => one<boolean>("SELECT public.gets_daily_summary($1) v", [u]);
      expect(await gets(ids.vol1)).toBe(false);
      expect(await gets(ids.tr1)).toBe(true);
      expect(await gets(ids.bm1)).toBe(true);
      expect(await gets(ids.rd)).toBe(true);
    }));

  it("what is about a volunteer is emailed at once; the summary-only kinds have no email; never marked for a summary", () =>
    tx(async () => {
      for (const kind of VOLUNTEER_AT_ONCE) {
        const nid = await notifyAs(ids.vol1, kind);
        expect(nid, kind).toBeTruthy();
        expect(await notice(nid), kind).toMatchObject({ email_digest: false });
        expect(await noticeEmails(nid), kind).toBe(1);
      }
      for (const kind of VOLUNTEER_NO_EMAIL) {
        const nid = await notifyAs(ids.vol1, kind);
        expect(nid, kind).toBeTruthy();
        expect(await notice(nid), kind).toMatchObject({ email_digest: false });
        expect(await noticeEmails(nid), kind).toBe(0);
      }
      await as(null);
      expect(await one("SELECT public.run_notification_digest('2027-01-15 08:05+00') v")).toBe(0);
      expect(await summaries(ids.vol1)).toBe(0);
    }));

  it("other roles are unchanged: changes, decisions and messages wait for the summary", () =>
    tx(async () => {
      for (const user of [ids.bm1, ids.tr1]) {
        for (const kind of [
          "meeting_changed",
          "task_request_accepted",
          "message_received",
          "task_status_changed",
        ]) {
          const nid = await notifyAs(user, kind);
          expect(await notice(nid), kind).toMatchObject({ email_digest: true });
          expect(await noticeEmails(nid), kind).toBe(0);
        }
        // Invitations are still at once.
        expect(await noticeEmails(await notifyAs(user, "meeting_invited"))).toBe(1);
      }
      await as(null);
      expect(await one("SELECT public.run_notification_digest('2027-01-15 08:05+00') v")).toBe(2);
      expect(await summaries(ids.bm1)).toBe(1);
      expect(await summaries(ids.tr1)).toBe(1);
    }));

  it("a decision on a volunteer's own request is emailed at once (the real flow); the per-type switch still applies", () =>
    tx(async () => {
      await as(ids.vol1);
      const r1 = await one<string>("SELECT public.submit_task_request($1::jsonb) v", [
        JSON.stringify({ target_id: ids.bm1, title: "Hall" }),
      ]);
      await as(ids.bm1);
      await one("SELECT public.accept_task_request($1) v", [r1]);
      await as(null);
      const decided = await q<{ id: string }>(
        "SELECT id FROM notifications WHERE user_id=$1 AND kind='task_request_accepted'",
        [ids.vol1],
      );
      expect(decided).toHaveLength(1);
      expect(await noticeEmails(decided[0]!.id)).toBe(1);
      // Turned off: in the app, no email.
      await as(ids.vol1);
      await one("SELECT public.set_notification_email('request_decided', false) v");
      const nid = await notifyAs(ids.vol1, "task_request_declined");
      expect(await noticeEmails(nid)).toBe(0);
    }));

  it("someone who becomes a volunteer: marked notices are settled without a summary, a waiting summary is skipped", () =>
    tx(async () => {
      const marked = await notifyAs(ids.bm1, "task_status_changed");
      expect(await notice(marked)).toMatchObject({ email_digest: true });
      // A summary already queued for them (yesterday's run), not yet sent.
      await as(null);
      const mail = await one<string>(
        "INSERT INTO email_outbox (user_id, template, payload, dedupe_key) VALUES ($1, 'daily_digest', '{\"count\":1}', 'daily_digest:test') RETURNING id v",
        [ids.bm1],
      );
      expect(await one("SELECT public.notice_email_context($1)->'applies' v", [mail])).toBe(true);
      await db.query("UPDATE user_roles SET role='volunteer' WHERE user_id=$1", [ids.bm1]);
      expect(await one("SELECT public.notice_email_context($1)->'applies' v", [mail])).toBe(false);
      expect(await one("SELECT public.run_notification_digest('2027-01-15 08:05+00') v")).toBe(0);
      expect(await summaries(ids.bm1)).toBe(1);
      expect(
        await one("SELECT email_digested_at IS NOT NULL v FROM notifications WHERE id=$1", [
          marked,
        ]),
      ).toBe(true);
      expect(
        await one("SELECT count(*)::int v FROM notification_digest_log WHERE user_id=$1", [
          ids.bm1,
        ]),
      ).toBe(0);
    }));

  it("Profile > Notifications: a volunteer sees no summary and 'none' for the types never emailed to them", () =>
    tx(async () => {
      type S = { digest: boolean; types: { type: string; email_timing: string }[] };
      const timings = (s: S) => Object.fromEntries(s.types.map((t) => [t.type, t.email_timing]));
      await as(ids.vol1);
      const vol = await one<S>("SELECT public.get_notification_settings() v");
      expect(vol.digest).toBe(false);
      expect(timings(vol)).toEqual({
        task_assigned: "immediate",
        mention: "immediate",
        review: "immediate",
        task_status: "none",
        task_note: "immediate",
        task_reminder: "immediate",
        meeting: "immediate",
        request_decided: "immediate",
        media: "none",
        message: "none",
      });
      await as(ids.bm1);
      const bm = await one<S>("SELECT public.get_notification_settings() v");
      expect(bm.digest).toBe(true);
      expect(timings(bm)).toMatchObject({
        meeting: "mixed",
        request_decided: "digest",
        message: "digest",
      });
      // The helpers are internal.
      await as(ids.vol1);
      await db.exec("SAVEPOINT sp");
      await expect(db.query("SELECT public.gets_daily_summary($1)", [ids.vol1])).rejects.toThrow(
        "permission denied",
      );
      await db.exec("ROLLBACK TO SAVEPOINT sp");
    }));

  it("every note on a volunteer's task is emailed at once, also while the notes notice is unread; one waiting email covers several", () =>
    tx(async () => {
      await as(ids.bm1);
      const t = await one<string>("SELECT public.create_task($1::jsonb) v", [
        JSON.stringify({
          scope: "branch",
          branch_id: ids.b1,
          title: "Posters",
          assignee_ids: [ids.vol1],
        }),
      ]);
      const note = (body: string) => one("SELECT public.add_task_note($1, $2) v", [t, body]);
      const noteEmails = async () => {
        await as(null);
        return q<{ id: string; status: string }>(
          "SELECT o.id, o.status FROM email_outbox o JOIN notifications n ON n.id = o.notification_id WHERE o.user_id=$1 AND n.kind='task_note_added' ORDER BY o.created_at, o.id",
          [ids.vol1],
        );
      };
      await as(ids.bm1);
      await note("First");
      expect(await noteEmails()).toHaveLength(1);
      // A second note while that email is still waiting: the same email (sent with the current count).
      await as(ids.bm1);
      await note("Second");
      expect(await noteEmails()).toHaveLength(1);
      // Once it is sent, the next note (the notice still unread) queues another one.
      await db.query("UPDATE email_outbox SET status='sent' WHERE user_id=$1", [ids.vol1]);
      await as(ids.bm1);
      await note("Third");
      expect((await noteEmails()).map((m) => m.status).sort()).toEqual(["pending", "sent"]);
      expect(
        await one(
          "SELECT (payload->>'count')::int v FROM notifications WHERE user_id=$1 AND kind='task_note_added'",
          [ids.vol1],
        ),
      ).toBe(3);
      // Turned off: no more note emails.
      await as(ids.vol1);
      await one("SELECT public.set_notification_email('task_note', false) v");
      await as(null);
      await db.query("UPDATE email_outbox SET status='sent' WHERE user_id=$1", [ids.vol1]);
      await as(ids.bm1);
      await note("Fourth");
      expect(await noteEmails()).toHaveLength(2);
      // A manager still gets notes only in the daily summary.
      await as(ids.vol1);
      await note("For the manager");
      await as(null);
      expect(
        await one(
          "SELECT count(*)::int v FROM email_outbox WHERE user_id=$1 AND template='notice'",
          [ids.bm1],
        ),
      ).toBe(0);
    }));

  it("status changes: pushed by default to volunteers (a saved choice is kept); managers unchanged", () =>
    tx(async () => {
      type S = { types: { type: string; push: boolean }[] };
      const push = async (u: string) => {
        await as(u);
        const s = await one<S>("SELECT public.get_notification_settings() v");
        return s.types.find((x) => x.type === "task_status")!.push;
      };
      expect(await push(ids.vol1)).toBe(true);
      expect(await push(ids.bm1)).toBe(false);
      expect(await push(ids.tr1)).toBe(false);
      await as(ids.vol1);
      await one("SELECT public.set_notification_push('task_status', false) v");
      expect(await push(ids.vol1)).toBe(false);
    }));
});
