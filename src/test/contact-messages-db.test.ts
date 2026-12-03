import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase, PRIVACY_VERSION } from "./recycle-db-fixture";

// "Contact us" (20261227090100_contact_messages.sql), against every migration in PGlite: a follower writes to a branch
// they follow (members to their own branch); delivery to the branch's BMs, else the region's RDs, else the NCs; who
// sees a message (sender and the branch's managers, RLS and RPCs); the thread (replies both ways, Resolved, reopening);
// the daily limits; notices and emails; the Recycle Bin; grants. Each test is rolled back.
const db = new PGlite();
const id = (n: number) => {
  const h = n.toString(16).padStart(2, "0");
  return `${h.repeat(4)}-${h.repeat(2)}-4${h}${h[0]}-8${h}${h[0]}-${h.repeat(6)}`;
};
const ids = {
  region: id(1),
  region2: id(2),
  b1: id(3), // BM + RD
  b2: id(4), // RD only
  b3: id(5), // nobody: NCs
  bm: id(10),
  rd: id(11),
  nc: id(12),
  v1: id(13),
  f1: id(14),
  f2: id(15),
  bm2: id(16),
};
type Row = Record<string, unknown>;
type Item = Row & { id: string };
type Post = { body: string; from_team: boolean; author_name: string | null; mine: boolean };
type Message = Row & { posts?: Post[] };

async function as(user: string | null, aal: "aal1" | "aal2" = "aal1") {
  await db.exec("RESET ROLE");
  await db.query(
    "SELECT set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.aal',$2,true)",
    [user ?? "", aal],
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
const send = (branch: string, subject = "Volunteering", body = "How can I help at the iftar?") =>
  one<string>("SELECT public.submit_contact_message($1::jsonb) v", [
    json({ branch_id: branch, subject, body }),
  ]);
const reply = (m: string, body: string) =>
  one<string>("SELECT public.reply_contact_message($1,$2) v", [m, body]);
const get = (m: string) => one<Message | null>("SELECT public.get_contact_message($1) v", [m]);
const mine = () => one<Item[]>("SELECT public.list_my_contact_messages() v");
const review = (filter = "open") =>
  one<Item[]>("SELECT public.list_contact_messages_to_review($1) v", [filter]);
const rows = () => q<{ id: string }>("SELECT id FROM contact_messages");
const notices = (user: string, kind: string) =>
  q<{
    entity_id: string;
    payload: { reply?: boolean; branch?: string };
    title: string;
    link: string;
  }>(
    "SELECT entity_id, payload, title, link FROM notifications WHERE user_id=$1 AND kind=$2 ORDER BY created_at, id",
    [user, kind],
  );

beforeAll(async () => {
  await initializeRecycleDatabase(db);
  await db.exec(`INSERT INTO regions(id,name) VALUES ('${ids.region}','Region'),('${ids.region2}','Far');
    INSERT INTO branches(id,name,region_id) VALUES ('${ids.b1}','One','${ids.region}'),('${ids.b2}','Two','${ids.region}'),
      ('${ids.b3}','Three','${ids.region2}');
    INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES
      ${["bm", "rd", "nc", "v1", "bm2"]
        .map(
          (k) =>
            `('${ids[k as keyof typeof ids]}', '${k}@example.test', jsonb_build_object('full_name','Person ${k}','privacy_notice_version','${PRIVACY_VERSION}'))`,
        )
        .join(",")};
    UPDATE profiles SET status='active';
    UPDATE profiles SET branch_id='${ids.b1}' WHERE id IN ('${ids.bm}','${ids.v1}');
    UPDATE profiles SET branch_id='${ids.b2}' WHERE id='${ids.bm2}';
    UPDATE profiles SET branch_id=NULL WHERE id IN ('${ids.rd}','${ids.nc}');
    UPDATE user_roles SET role='branch_manager' WHERE user_id IN ('${ids.bm}','${ids.bm2}');
    UPDATE user_roles SET role='volunteer' WHERE user_id='${ids.v1}';
    UPDATE user_roles SET role='regional_director', region_id='${ids.region}' WHERE user_id='${ids.rd}';
    UPDATE user_roles SET role='national_coordinator' WHERE user_id='${ids.nc}';
    -- Branch Two has no active BM (its BM is inactive): messages go to the RD.
    UPDATE profiles SET status='inactive' WHERE id='${ids.bm2}';`);
  for (const [user, branches] of [
    [ids.f1, [ids.b1, ids.b2, ids.b3]],
    [ids.f2, [ids.b1]],
  ] as const) {
    await db.query(
      "INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES ($1, $2, jsonb_build_object('full_name',$3::text,'privacy_notice_version',$4::text,'branch_id',$5::text,'follower',true))",
      [
        user,
        `${user === ids.f1 ? "fay" : "fred"}@example.test`,
        user === ids.f1 ? "Fay Follower" : "Fred Follower",
        PRIVACY_VERSION,
        branches[0],
      ],
    );
    for (const b of branches.slice(1))
      await db.query("INSERT INTO user_followed_branches(user_id, branch_id) VALUES ($1,$2)", [
        user,
        b,
      ]);
  }
}, 60000);
afterAll(() => db.close());

describe("sending", () => {
  it("a follower writes to a branch they follow; the branch's BM is told (notice, email); only the team sees name and email", () =>
    tx(async () => {
      await as(ids.f1);
      const m = await send(ids.b1);
      const own = await get(m);
      expect(own).toMatchObject({
        subject: "Volunteering",
        status: "open",
        waiting_on: "team",
        branch: "One",
        mine: true,
        can_reply: true,
        can_resolve: false,
        sender_name: "Fay Follower",
        sender_email: null,
      });
      expect(own!.posts!.map((p) => [p.body, p.from_team])).toEqual([
        ["How can I help at the iftar?", false],
      ]);
      expect((await mine()).map((x) => x.id)).toEqual([m]);

      await as(null);
      const told = await notices(ids.bm, "contact_message_received");
      expect(told).toEqual([
        {
          entity_id: m,
          title: "Volunteering",
          link: `/requests?tab=review&message=${m}`,
          payload: { branch: "One", reply: false },
        },
      ]);
      expect(await notices(ids.rd, "contact_message_received")).toEqual([]);
      expect(await one("SELECT public.notification_type('contact_message_received') v")).toBe(
        "review",
      );
      expect(await one("SELECT public.notification_email_mode('contact_message_received') v")).toBe(
        "immediate",
      );
      expect(
        await one(
          "SELECT count(*)::int v FROM email_outbox o JOIN notifications n ON n.id=o.notification_id WHERE n.entity_id=$1",
          [m],
        ),
      ).toBe(1);

      await as(ids.bm);
      expect(await get(m)).toMatchObject({
        sender_name: "Fay Follower",
        sender_email: "fay@example.test",
        can_resolve: true,
        mine: false,
      });
      expect((await review()).map((x) => x.id)).toEqual([m]);
      expect(await one("SELECT public.get_contact_message_counts() v")).toEqual({
        review: 1,
        mine: 0,
      });
    }));

  it("members write to their own branch; nobody writes to a branch they neither follow nor belong to", () =>
    tx(async () => {
      await as(ids.v1);
      await send(ids.b1);
      await fails(
        "SELECT public.submit_contact_message($1::jsonb)",
        [json({ branch_id: ids.b2, subject: "x", body: "y" })],
        "Choose one of your branches",
      );
      await as(ids.f2);
      await fails(
        "SELECT public.submit_contact_message($1::jsonb)",
        [json({ branch_id: ids.b2, subject: "x", body: "y" })],
        "Choose one of your branches",
      );
      await fails(
        "SELECT public.submit_contact_message($1::jsonb)",
        [json({ branch_id: "nope", subject: "x", body: "y" })],
        "Choose one of your branches",
      );
      await fails(
        "SELECT public.submit_contact_message($1::jsonb)",
        [json({ branch_id: ids.b1, subject: " ", body: "y" })],
        "Subject is required",
      );
      await fails(
        "SELECT public.submit_contact_message($1::jsonb)",
        [json({ branch_id: ids.b1, subject: "x".repeat(121), body: "y" })],
        "Subject is required",
      );
      await fails(
        "SELECT public.submit_contact_message($1::jsonb)",
        [json({ branch_id: ids.b1, subject: "x", body: "" })],
        "Message is required",
      );
      await fails(
        "SELECT public.submit_contact_message($1::jsonb)",
        [json({ branch_id: ids.b1, subject: "x", body: "y".repeat(2001) })],
        "Message is required",
      );
      await send(ids.b1, "x".repeat(120), "y".repeat(2000));
    }));

  it("at most 5 new messages per person per day", () =>
    tx(async () => {
      await as(ids.f2);
      for (let i = 0; i < 5; i++) await send(ids.b1, `Question ${i}`);
      await fails(
        "SELECT public.submit_contact_message($1::jsonb)",
        [json({ branch_id: ids.b1, subject: "6", body: "y" })],
        "You can send up to 5 messages a day",
      );
      // Deleting one does not give a send back.
      const first = (await mine())[0]!.id as string;
      await db.query("SELECT public.delete_contact_message($1)", [first]);
      await fails(
        "SELECT public.submit_contact_message($1::jsonb)",
        [json({ branch_id: ids.b1, subject: "6", body: "y" })],
        "You can send up to 5 messages a day",
      );
      // Yesterday's messages do not count.
      await as(null);
      await db.query(
        "UPDATE contact_messages SET created_at = now() - interval '1 day' WHERE sender_id=$1",
        [ids.f2],
      );
      await as(ids.f2);
      await send(ids.b1, "Next day");
    }));

  it("no active BM: the region's RD is told; no BM and no RD: the NCs (aal2 only)", () =>
    tx(async () => {
      await as(ids.f1);
      const toRd = await send(ids.b2);
      const toNc = await send(ids.b3);
      await as(null);
      expect((await notices(ids.rd, "contact_message_received")).map((n) => n.entity_id)).toEqual([
        toRd,
      ]);
      expect(await notices(ids.bm2, "contact_message_received")).toEqual([]);
      expect((await notices(ids.nc, "contact_message_received")).map((n) => n.entity_id)).toEqual([
        toNc,
      ]);

      await as(ids.rd);
      expect((await review()).map((x) => x.id)).toEqual([toRd]);
      await as(ids.nc, "aal2");
      expect((await review()).map((x) => x.id)).toEqual([toNc]);
      expect(await get(toRd)).toBeNull();
      await as(ids.nc, "aal1");
      expect(await review()).toEqual([]);
      expect(await get(toNc)).toBeNull();
    }));
});

describe("who sees a message", () => {
  it("the sender and the branch's managers; never other followers, members, other branches' managers or NCs", () =>
    tx(async () => {
      await as(ids.f1);
      const m = await send(ids.b1);
      for (const [user, sees] of [
        [ids.f1, true],
        [ids.bm, true],
        [ids.rd, true],
        [ids.f2, false],
        [ids.v1, false],
        [ids.nc, false],
      ] as const) {
        await as(user, user === ids.nc ? "aal2" : "aal1");
        expect([user, (await get(m)) !== null]).toEqual([user, sees]);
        expect([user, (await rows()).length]).toEqual([user, sees ? 1 : 0]);
        expect([
          user,
          await one<number>("SELECT count(*)::int v FROM contact_message_posts"),
        ]).toEqual([user, sees ? 1 : 0]);
      }
      await as(null);
      await db.exec("SET LOCAL ROLE anon");
      await fails("SELECT * FROM contact_messages", [], "permission denied");
      await fails("SELECT public.list_my_contact_messages()", [], "permission denied");
    }));

  it("no direct writes; helpers are not callable by clients", () =>
    tx(async () => {
      await as(ids.f1);
      const m = await send(ids.b1);
      await fails(
        "INSERT INTO contact_messages(sender_id, branch_id, subject) VALUES ($1,$2,'x')",
        [ids.f1, ids.b1],
        "permission denied",
      );
      await fails(
        "INSERT INTO contact_message_posts(message_id, author_id, from_team, body) VALUES ($1,$2,true,'x')",
        [m, ids.f1],
        "permission denied",
      );
      await fails("UPDATE contact_messages SET status='resolved'", [], "permission denied");
      await fails("DELETE FROM contact_message_posts", [], "permission denied");
      for (const fn of [
        "public.contact_recipients($1::uuid)",
        "public.restore_contact_message($1::uuid)",
        "public.purge_contact_message_item($1::uuid)",
      ])
        await fails(`SELECT ${fn}`, [ids.b1], "permission denied");
      await fails("SELECT public.purge_expired_contact_messages()", [], "permission denied");
      await as(null);
      const security = await q<{ proname: string; prosecdef: boolean; search: boolean }>(
        `SELECT proname, prosecdef, coalesce(array_to_string(proconfig, ','), '') LIKE '%search_path%' search FROM pg_proc
         WHERE pronamespace = 'public'::regnamespace AND proname LIKE '%contact%' ORDER BY proname`,
      );
      expect(security.every((f) => f.prosecdef && f.search)).toBe(true);
      expect(security.length).toBeGreaterThanOrEqual(15);
    }));
});

describe("the thread", () => {
  it("replies go both ways with notices; Resolved by the team; a reply reopens; outsiders cannot reply or resolve", () =>
    tx(async () => {
      await as(ids.f1);
      const m = await send(ids.b1);
      await as(ids.bm);
      await reply(m, "Thanks! Come on Friday.");
      expect(await get(m)).toMatchObject({ waiting_on: "sender" });
      await as(ids.f1);
      expect(await one("SELECT public.get_contact_message_counts() v")).toEqual({
        review: 0,
        mine: 1,
      });
      const thread = (await get(m))!.posts!;
      expect(thread.map((p) => [p.from_team, p.author_name, p.mine])).toEqual([
        [false, "Fay Follower", true],
        [true, "Person bm", false],
      ]);
      await reply(m, "Great, see you then.");
      await as(null);
      expect(
        (await notices(ids.f1, "contact_message_reply")).map((n) => [n.link, n.payload]),
      ).toEqual([[`/requests?message=${m}`, { branch: "One" }]]);
      expect(
        (await notices(ids.bm, "contact_message_received")).map((n) => n.payload.reply).sort(),
      ).toEqual([false, true]);
      expect(await one("SELECT public.notification_type('contact_message_reply') v")).toBe(
        "request_decided",
      );

      await as(ids.f1);
      await fails("SELECT public.set_contact_message_status($1,'resolved')", [m], "Not allowed");
      await as(ids.f2);
      await fails("SELECT public.reply_contact_message($1,'hi')", [m], "Not allowed");
      await as(ids.v1);
      await fails("SELECT public.reply_contact_message($1,'hi')", [m], "Not allowed");
      await as(ids.bm);
      await fails("SELECT public.reply_contact_message($1,' ')", [m], "Message is required");
      await db.query("SELECT public.set_contact_message_status($1,'resolved')", [m]);
      expect((await review()).map((x) => x.id)).toEqual([]);
      expect((await review("resolved")).map((x) => x.id)).toEqual([m]);
      await as(ids.f1);
      expect(await get(m)).toMatchObject({ status: "resolved" });
      await reply(m, "One more question");
      expect(await get(m)).toMatchObject({ status: "open", waiting_on: "team", resolved_at: null });
    }));

  it("at most 30 replies per person per day", () =>
    tx(async () => {
      await as(ids.f1);
      const m = await send(ids.b1);
      for (let i = 0; i < 29; i++) await reply(m, `More ${i}`); // the first message counts as a post
      await fails(
        "SELECT public.reply_contact_message($1,'too many')",
        [m],
        "You can send up to 30 replies a day",
      );
    }));
});

describe("Recycle Bin", () => {
  it("the sender or a manager deletes; managers restore or delete permanently; the nightly purge removes old ones", () =>
    tx(async () => {
      await as(ids.f1);
      const a = await send(ids.b1, "A");
      const b = await send(ids.b1, "B");
      await as(ids.f2);
      await fails("SELECT public.delete_contact_message($1)", [a], "Not allowed");
      await as(ids.f1);
      await db.query("SELECT public.delete_contact_message($1)", [a]);
      expect((await mine()).map((x) => x.id)).toEqual([b]);
      expect(await get(a)).toBeNull();
      await as(null);
      expect(
        await notices(ids.bm, "contact_message_received").then((n) => n.map((x) => x.entity_id)),
      ).toEqual([b]);

      await as(ids.bm);
      expect((await review()).map((x) => x.id)).toEqual([b]);
      const bin = await q<{
        id: string;
        type: string;
        title: string;
        branch: string;
        can_restore: boolean;
      }>(
        "SELECT id, type, title, branch, can_restore FROM public.list_recycle_bin('contact_message', '', 0)",
      );
      expect(bin).toEqual([
        { id: a, type: "contact_message", title: "A", branch: "One", can_restore: true },
      ]);
      await db.query("SELECT public.restore_item('contact_message', $1)", [a]);
      expect((await review()).map((x) => x.id).sort()).toEqual([a, b].sort());
      await db.query("SELECT public.delete_contact_message($1)", [b]);
      await as(ids.bm2);
      await fails(
        "SELECT public.permanent_delete_item('contact_message', $1, 'DELETE')",
        [b],
        "Not allowed",
      );
      await as(ids.bm);
      await db.query("SELECT public.permanent_delete_item('contact_message', $1, 'DELETE')", [b]);
      await as(null);
      expect(await one("SELECT count(*)::int v FROM contact_messages WHERE id=$1", [b])).toBe(0);
      expect(
        await one("SELECT count(*)::int v FROM contact_message_posts WHERE message_id=$1", [b]),
      ).toBe(0);
      expect(
        await q(
          "SELECT item_type, action FROM recycle_bin_audit_log WHERE item_id IN ($1,$2) ORDER BY created_at, action",
          [a, b],
        ),
      ).toEqual(
        expect.arrayContaining([
          { item_type: "contact_message", action: "delete" },
          { item_type: "contact_message", action: "restore" },
          { item_type: "contact_message", action: "permanent_delete" },
        ]),
      );
      await db.query(
        "UPDATE contact_messages SET deleted_at = now() - interval '31 days' WHERE id=$1",
        [a],
      );
      expect(await one("SELECT public.purge_expired_contact_messages() v")).toBe(1);
    }));

  it("deleting the sender's account keeps the message for the team without their name or email", () =>
    tx(async () => {
      await as(ids.f1);
      const m = await send(ids.b1);
      await as(null);
      await db.query("UPDATE profiles SET deleted_at = now() WHERE id=$1", [ids.f1]);
      await as(ids.bm);
      expect(await get(m)).toMatchObject({ sender_name: null, sender_email: null });
    }));
});
