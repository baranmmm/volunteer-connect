import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase, PRIVACY_VERSION } from "./recycle-db-fixture";

// Messages (20261228090000_messages.sql), against every migration in PGlite: who may write to whom; only the people in
// a conversation read it (RLS and RPCs, managers included); groups, leaving, "Delete" for me, deleting a message;
// blocking; reports and who reviews them; limits; notices (one per conversation, not on the bell, muted, push sender
// name); Contact us threads in the same inbox; retention; grants. Each test is rolled back.
const db = new PGlite();
const id = (n: number) => {
  const h = n.toString(16).padStart(2, "0");
  return `${h.repeat(4)}-${h.repeat(2)}-4${h}${h[0]}-8${h}${h[0]}-${h.repeat(6)}`;
};
const ids = {
  region: id(1),
  region2: id(2),
  b1: id(3),
  b2: id(4),
  b3: id(5),
  bm: id(10), // BM of One
  bmb: id(11), // second BM of One
  v1: id(12), // volunteer, One
  v2: id(13), // volunteer, One
  tr: id(14), // trustee, One
  vb2: id(15), // volunteer, Two
  bm2: id(16), // BM of Two
  rd: id(17), // RD of Region
  rd2: id(18), // RD of Far
  nc: id(19),
  v3: id(20), // volunteer, Three (Far)
  off: id(21), // inactive volunteer, One
  f1: id(22), // follower of One
};
type Key = keyof typeof ids;
const names: Partial<Record<Key, string>> = {};
type Row = Record<string, unknown>;
type Member = { id: string; name: string | null; role: string; blocked: boolean };
type Last = { preview: string | null; deleted: boolean; mine: boolean; sender_name: string | null };
type Item = Row & {
  id: string;
  kind: "direct" | "contact";
  is_group: boolean;
  members: Member[];
  last: Last | null;
  unread: number;
  muted: boolean;
  can_add: boolean;
  side: string | null;
};
type Msg = {
  id: string;
  body: string | null;
  deleted: boolean;
  mine: boolean;
  sender_name: string | null;
  can_delete: boolean;
  can_report: boolean;
  from_team: boolean;
};
type Conversation = Item & { messages: Msg[] };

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
const START = "SELECT public.start_conversation($1::jsonb) v";
const start = (to: string[], body = "Hello there") =>
  one<string>(START, [json({ user_ids: to, body })]);
const SEND = "SELECT public.send_message($1,$2) v";
const send = (c: string, body: string) => one<string>(SEND, [c, body]);
const inbox = (search = "") => one<Item[]>("SELECT public.list_conversations($1) v", [search]);
const open = (c: string) => one<Conversation | null>("SELECT public.get_conversation($1) v", [c]);
const counts = () =>
  one<{ unread: number; reports: number }>("SELECT public.get_message_counts() v");
const people = (search = "") =>
  one<{ id: string; name: string; role: string }[]>("SELECT public.list_message_people($1) v", [
    search,
  ]);
const can = async (from: string, to: string) => {
  await as(null);
  return one<boolean>("SELECT public.can_message($1,$2) v", [from, to]);
};
/** Notices of any user (read past RLS; the caller's identity is restored afterwards). */
const notices = async (user: string, kind = "message_received") => {
  const [who] = await q<{ sub: string; role: string; aal: string }>(
    "SELECT current_setting('request.jwt.claim.sub', true) sub, current_user role, current_setting('request.jwt.claim.aal', true) aal",
  );
  await db.exec("RESET ROLE");
  const rows = await q<{
    entity_id: string;
    payload: { count?: number };
    read_at: string | null;
    link: string;
  }>(
    "SELECT entity_id, payload, read_at, link FROM notifications WHERE user_id=$1 AND kind=$2 ORDER BY created_at, id",
    [user, kind],
  );
  if (who?.role === "authenticated") await as(who.sub, who.aal === "aal2" ? "aal2" : "aal1");
  return rows;
};
const REPORT = "SELECT public.report_message($1::jsonb) v";
const report = (message: string, note = "This is not OK") =>
  one<string>(REPORT, [json({ message_id: message, note })]);
const lastMessage = async (c: string) => {
  await as(null);
  return one<string>(
    "SELECT id v FROM messages WHERE conversation_id=$1 ORDER BY created_at DESC, id DESC LIMIT 1",
    [c],
  );
};
/** Moves a conversation's history (and its members' read and hide times) into the past. */
const age = async (c: string, interval: string) => {
  await as(null);
  for (const sql of [
    "UPDATE messages SET created_at = created_at - $2::interval WHERE conversation_id = $1",
    "UPDATE conversations SET created_at = created_at - $2::interval, last_message_at = last_message_at - $2::interval WHERE id = $1",
    "UPDATE conversation_members SET joined_at = joined_at - $2::interval, last_read_at = last_read_at - $2::interval, hidden_at = hidden_at - $2::interval WHERE conversation_id = $1",
  ])
    await db.query(sql, [c, interval]);
};

beforeAll(async () => {
  await initializeRecycleDatabase(db);
  const members = (Object.keys(ids) as Key[]).filter(
    (k) => !["region", "region2", "b1", "b2", "b3", "f1"].includes(k),
  );
  for (const k of members) names[k] = `Person ${k}`;
  names.f1 = "Fay Follower";
  await db.exec(`INSERT INTO regions(id,name) VALUES ('${ids.region}','Region'),('${ids.region2}','Far');
    INSERT INTO branches(id,name,region_id) VALUES ('${ids.b1}','One','${ids.region}'),('${ids.b2}','Two','${ids.region}'),
      ('${ids.b3}','Three','${ids.region2}');
    INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES
      ${members
        .map(
          (k) =>
            `('${ids[k]}', '${k}@example.test', jsonb_build_object('full_name','${names[k]}','privacy_notice_version','${PRIVACY_VERSION}'))`,
        )
        .join(",")};
    UPDATE profiles SET status='active' WHERE id IN (${members.map((k) => `'${ids[k]}'`).join(",")});
    UPDATE profiles SET branch_id='${ids.b1}' WHERE id IN ('${ids.bm}','${ids.bmb}','${ids.v1}','${ids.v2}','${ids.tr}','${ids.off}');
    UPDATE profiles SET branch_id='${ids.b2}' WHERE id IN ('${ids.vb2}','${ids.bm2}');
    UPDATE profiles SET branch_id='${ids.b3}' WHERE id='${ids.v3}';
    UPDATE profiles SET branch_id=NULL WHERE id IN ('${ids.rd}','${ids.rd2}','${ids.nc}');
    UPDATE user_roles SET role='branch_manager' WHERE user_id IN ('${ids.bm}','${ids.bmb}','${ids.bm2}');
    UPDATE user_roles SET role='volunteer' WHERE user_id IN ('${ids.v1}','${ids.v2}','${ids.vb2}','${ids.v3}','${ids.off}');
    UPDATE user_roles SET role='trustee' WHERE user_id='${ids.tr}';
    UPDATE user_roles SET role='regional_director', region_id='${ids.region}' WHERE user_id='${ids.rd}';
    UPDATE user_roles SET role='regional_director', region_id='${ids.region2}' WHERE user_id='${ids.rd2}';
    UPDATE user_roles SET role='national_coordinator' WHERE user_id='${ids.nc}';
    UPDATE profiles SET status='inactive' WHERE id='${ids.off}';`);
  await db.query(
    "INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES ($1, 'fay@example.test', jsonb_build_object('full_name','Fay Follower','privacy_notice_version',$2::text,'branch_id',$3::text,'follower',true))",
    [ids.f1, PRIVACY_VERSION, ids.b1],
  );
}, 60000);
afterAll(() => db.close());

describe("who may write to whom", () => {
  it("members: their branch's active members and their region's RD; never followers, other branches or NCs", async () => {
    for (const to of ["v2", "tr", "bm", "bmb", "rd"] as Key[])
      expect(await can(ids.v1, ids[to]), `v1 → ${to}`).toBe(true);
    for (const to of ["vb2", "bm2", "rd2", "nc", "v3", "f1", "off", "v1"] as Key[])
      expect(await can(ids.v1, ids[to]), `v1 → ${to}`).toBe(false);
    // A trustee and a BM have the same reach as a volunteer.
    expect(await can(ids.tr, ids.v1)).toBe(true);
    expect(await can(ids.bm, ids.vb2)).toBe(false);
  });

  it("RDs: everyone active in their region's branches and other RDs and NCs; NCs: only RDs, BMs and NCs", async () => {
    for (const to of ["v1", "tr", "bm", "vb2", "bm2", "rd2", "nc"] as Key[])
      expect(await can(ids.rd, ids[to]), `rd → ${to}`).toBe(true);
    for (const to of ["v3", "f1", "off"] as Key[])
      expect(await can(ids.rd, ids[to]), `rd → ${to}`).toBe(false);
    for (const to of ["rd", "rd2", "bm", "bm2"] as Key[])
      expect(await can(ids.nc, ids[to]), `nc → ${to}`).toBe(true);
    for (const to of ["v1", "tr", "vb2", "f1"] as Key[])
      expect(await can(ids.nc, ids[to]), `nc → ${to}`).toBe(false);
  });

  it("followers and inactive people can neither write nor be written to", async () => {
    for (const to of ["v1", "bm", "rd", "nc"] as Key[]) {
      expect(await can(ids.f1, ids[to])).toBe(false);
      expect(await can(ids.off, ids[to])).toBe(false);
    }
  });

  it("the New message picker lists exactly those people, with name and role only", () =>
    tx(async () => {
      await as(ids.v1);
      const list = await people();
      expect(list.map((p) => p.id).sort()).toEqual(
        [ids.v2, ids.tr, ids.bm, ids.bmb, ids.rd].sort(),
      );
      expect(Object.keys(list[0]!).sort()).toEqual(["id", "name", "role"]);
      expect((await people("TRU")).map((p) => p.id)).toEqual([]); // names, not roles
      expect((await people("person tr")).map((p) => p.id)).toEqual([ids.tr]);
      await as(ids.f1);
      expect(await people()).toEqual([]);
      await as(ids.nc); // aal1: nothing
      expect(await people()).toEqual([]);
      await as(ids.nc, "aal2");
      expect((await people()).map((p) => p.id).sort()).toEqual(
        [ids.bm, ids.bmb, ids.bm2, ids.rd, ids.rd2].sort(),
      );
    }));
});

describe("starting and sending", () => {
  it("a one-to-one conversation: both read it; writing to the same person again continues it", () =>
    tx(async () => {
      await as(ids.v1);
      const c = await start([ids.v2], "Are you coming on Saturday?");
      const mine = (await inbox())[0]!;
      expect(mine).toMatchObject({
        id: c,
        kind: "direct",
        is_group: false,
        unread: 0,
        can_add: false,
      });
      expect(mine.members).toEqual([
        { id: ids.v2, name: names.v2, role: "volunteer", blocked: false },
      ]);
      expect(mine.last).toMatchObject({ preview: "Are you coming on Saturday?", mine: true });
      expect(await start([ids.v2], "Again")).toBe(c);
      await as(ids.v2);
      const theirs = await inbox();
      expect(theirs.map((i) => i.id)).toEqual([c]);
      expect(theirs[0]?.unread).toBe(2);
      expect((await counts()).unread).toBe(1);
      const view = await open(c);
      expect(view!.messages.map((m) => [m.body, m.mine, m.sender_name])).toEqual([
        ["Are you coming on Saturday?", false, names.v1],
        ["Again", false, names.v1],
      ]);
      await db.query("SELECT public.mark_conversation_read($1)", [c]);
      expect((await counts()).unread).toBe(0);
      expect((await notices(ids.v2))[0]?.read_at).not.toBeNull();
      await send(c, "Yes!");
      await as(ids.v1);
      expect((await inbox())[0]).toMatchObject({
        unread: 1,
        last: { preview: "Yes!", mine: false },
      });
    }));

  it("refuses followers, people out of reach, empty or long messages and more than 20 people", () =>
    tx(async () => {
      await as(ids.f1);
      await fails(START, [json({ user_ids: [ids.bm], body: "Hi" })], "Not allowed");
      await as(ids.v1);
      await fails(
        START,
        [json({ user_ids: [ids.vb2], body: "Hi" })],
        "You cannot message one of these people",
      );
      await fails(
        START,
        [json({ user_ids: [ids.f1], body: "Hi" })],
        "You cannot message one of these people",
      );
      await fails(START, [json({ user_ids: [], body: "Hi" })], "Choose who to message");
      await fails(START, [json({ user_ids: ["nope"], body: "Hi" })], "Choose who to message");
      await fails(START, [json({ user_ids: [ids.v2], body: "  " })], "Message is required");
      await fails(
        START,
        [json({ user_ids: [ids.v2], body: "x".repeat(2001) })],
        "Message is required",
      );
      const many = Array.from({ length: 20 }, (_, i) => id(100 + i));
      await fails(START, [json({ user_ids: many, body: "Hi" })], "up to 20 people");
      await as(ids.nc); // NC without MFA
      await fails(START, [json({ user_ids: [ids.bm], body: "Hi" })], "Not allowed");
      await as(ids.nc, "aal2");
      expect(await start([ids.bm, ids.rd], "Coordinators here")).toBeTruthy();
    }));

  it("only members of the conversation can send to it", () =>
    tx(async () => {
      await as(ids.v1);
      const c = await start([ids.v2]);
      for (const outsider of [ids.bm, ids.rd, ids.tr, ids.f1]) {
        await as(outsider);
        await fails(SEND, [c, "Let me in"], "Not allowed");
      }
    }));

  it("a volunteer who became a follower still reads earlier conversations but cannot write in them", () =>
    tx(async () => {
      await as(ids.v1);
      const c = await start([ids.v2]);
      await as(null);
      await db.query("UPDATE user_roles SET role='follower' WHERE user_id=$1", [ids.v2]);
      await as(ids.v2);
      expect((await open(c))!.messages).toHaveLength(1);
      await fails(SEND, [c, "Hi"], "Not allowed");
    }));

  it("limits: 10 new conversations a London day, 60 messages an hour", () =>
    tx(async () => {
      await as(null);
      // Ten conversations already started today (fixtures with only the creator in them).
      await db.query(
        "INSERT INTO conversations(created_by, is_group) SELECT $1, true FROM generate_series(1,10)",
        [ids.v1],
      );
      await as(ids.v1);
      await fails(
        START,
        [json({ user_ids: [ids.v2, ids.tr], body: "Hi" })],
        "You can start up to 10 conversations a day",
      );
      await as(null);
      await db.query(
        "UPDATE conversations SET created_at = now() - interval '2 days' WHERE created_by=$1",
        [ids.v1],
      );
      await as(ids.v1);
      const c = await start([ids.v2], "1");
      for (let i = 2; i <= 60; i++) await send(c, `${i}`);
      await fails(SEND, [c, "61"], "You can send up to 60 messages an hour");
      // An hour later the next message goes through.
      await as(null);
      await db.query(
        "UPDATE messages SET created_at = now() - interval '61 minutes' WHERE sender_id=$1",
        [ids.v1],
      );
      await as(ids.v1);
      expect(await send(c, "next hour")).toBeTruthy();
    }));
});

describe("only the people in a conversation read it", () => {
  it("RLS: members read the conversation, its members and messages; managers, NCs and others see nothing", () =>
    tx(async () => {
      await as(ids.v1);
      const c = await start([ids.v2], "Private words");
      const tables = ["conversations", "conversation_members", "messages"];
      for (const user of [ids.v1, ids.v2]) {
        await as(user);
        for (const t of tables)
          expect((await q(`SELECT 1 FROM ${t}`)).length, `${user} ${t}`).toBeGreaterThan(0);
      }
      for (const [user, aal] of [
        [ids.bm, "aal1"],
        [ids.bmb, "aal1"],
        [ids.rd, "aal1"],
        [ids.nc, "aal2"],
        [ids.tr, "aal1"],
        [ids.f1, "aal1"],
      ] as const) {
        await as(user, aal);
        for (const t of tables) expect(await q(`SELECT 1 FROM ${t}`), `${user} ${t}`).toEqual([]);
        expect(await open(c)).toBeNull();
        expect(await inbox()).toEqual([]);
        expect(await inbox("Private")).toEqual([]);
      }
    }));

  it("members who are no longer active, or who have not accepted the current privacy notice, read nothing", () =>
    tx(async () => {
      await as(ids.v1);
      const c = await start([ids.v2], "Private words");
      await as(null);
      await db.query("UPDATE profiles SET status='inactive' WHERE id=$1", [ids.v2]);
      await as(ids.v2);
      expect(await q("SELECT 1 FROM messages")).toEqual([]);
      expect(await open(c)).toBeNull();
      await as(null);
      await db.query("DELETE FROM privacy_notice_acceptances WHERE user_id=$1", [ids.v1]);
      await as(ids.v1);
      expect(await q("SELECT 1 FROM messages")).toEqual([]);
      expect(await inbox()).toEqual([]);
      await fails(SEND, [c, "Hi"], /privacy/i);
    }));

  it("nobody writes to the tables directly", () =>
    tx(async () => {
      await as(ids.v1);
      const c = await start([ids.v2]);
      await fails(
        "INSERT INTO messages(conversation_id, sender_id, body) VALUES ($1,$2,'x')",
        [c, ids.v1],
        /permission denied/,
      );
      await fails("UPDATE messages SET body='changed'", [], /permission denied/);
      await fails("DELETE FROM messages", [], /permission denied/);
      await fails(
        "INSERT INTO conversation_members(conversation_id, user_id) VALUES ($1,$2)",
        [c, ids.bm],
        /permission denied/,
      );
      await fails(
        "INSERT INTO user_blocks(blocker_id, blocked_id) VALUES ($1,$2)",
        [ids.v1, ids.v2],
        /permission denied/,
      );
      await fails("UPDATE conversation_members SET left_at = NULL", [], /permission denied/);
    }));
});

describe("groups", () => {
  it("the creator adds people (in reach, up to 20); others cannot; leaving ends access; being added again restores it", () =>
    tx(async () => {
      await as(ids.v1);
      const c = await start([ids.v2, ids.tr], "Team chat");
      expect((await inbox())[0]).toMatchObject({ is_group: true, can_add: true, can_leave: true });
      await as(ids.v2);
      expect((await inbox())[0]?.can_add).toBe(false);
      await fails(
        "SELECT public.add_conversation_members($1,$2::jsonb)",
        [c, json([ids.bm])],
        "Not allowed",
      );
      await as(ids.v1);
      await fails(
        "SELECT public.add_conversation_members($1,$2::jsonb)",
        [c, json([ids.vb2])],
        "You cannot message one of these people",
      );
      expect(
        await one("SELECT public.add_conversation_members($1,$2::jsonb) v", [
          c,
          json([ids.bm, ids.v2]),
        ]),
      ).toBe(1);
      await as(ids.bm);
      expect((await open(c))!.messages.map((m) => m.body)).toEqual(["Team chat"]);
      expect((await notices(ids.bm)).map((n) => n.entity_id)).toEqual([c]);
      await db.query("SELECT public.leave_conversation($1)", [c]);
      expect(await open(c)).toBeNull();
      expect(await q("SELECT 1 FROM messages")).toEqual([]);
      expect(await notices(ids.bm)).toEqual([]);
      await fails(SEND, [c, "Back"], "Not allowed");
      await as(ids.v1);
      expect((await open(c))!.members.map((m) => m.id).sort()).toEqual([ids.v2, ids.tr].sort());
      expect(
        await one("SELECT public.add_conversation_members($1,$2::jsonb) v", [c, json([ids.bm])]),
      ).toBe(1);
      await as(ids.bm);
      expect(await open(c)).not.toBeNull();
    }));

  it("one-to-one conversations cannot be left or extended", () =>
    tx(async () => {
      await as(ids.v1);
      const c = await start([ids.v2]);
      await fails("SELECT public.leave_conversation($1)", [c], "Not allowed");
      await fails(
        "SELECT public.add_conversation_members($1,$2::jsonb)",
        [c, json([ids.tr])],
        "Not allowed",
      );
    }));

  it("a group holds at most 20 people", () =>
    tx(async () => {
      await as(null);
      const extra = Array.from({ length: 18 }, (_, i) => id(120 + i));
      await db.exec(`INSERT INTO auth.users(id, raw_user_meta_data) SELECT x, jsonb_build_object('full_name','Extra','privacy_notice_version','${PRIVACY_VERSION}')
        FROM unnest(ARRAY[${extra.map((x) => `'${x}'`).join(",")}]::uuid[]) x;
        UPDATE profiles SET status='active', branch_id='${ids.b1}' WHERE id IN (${extra.map((x) => `'${x}'`).join(",")});
        UPDATE user_roles SET role='volunteer' WHERE user_id IN (${extra.map((x) => `'${x}'`).join(",")});`);
      await as(ids.v1);
      const c = await start([...extra, ids.v2], "Everyone"); // 20 with the creator
      await fails(
        "SELECT public.add_conversation_members($1,$2::jsonb)",
        [c, json([ids.tr])],
        "up to 20 people",
      );
    }));
});

describe("deleting", () => {
  it("own message: its text is gone at once and it shows as deleted; others' messages cannot be deleted", () =>
    tx(async () => {
      await as(ids.v1);
      const c = await start([ids.v2], "Oops, wrong chat");
      const m = await lastMessage(c);
      await as(ids.v2);
      await fails("SELECT public.delete_message($1)", [m], "Not allowed");
      await as(ids.v1);
      await db.query("SELECT public.delete_message($1)", [m]);
      await as(null);
      expect(
        await q("SELECT body, deleted_at IS NOT NULL AS d FROM messages WHERE id=$1", [m]),
      ).toEqual([{ body: null, d: true }]);
      await as(ids.v2);
      const view = await open(c);
      expect(view!.messages[0]).toMatchObject({ body: null, deleted: true, can_report: false });
      expect(view!.last).toMatchObject({ preview: null, deleted: true });
      expect(await inbox("wrong chat")).toEqual([]);
    }));

  it("Delete on a conversation hides it for me only; a new message brings it back without the earlier ones", () =>
    tx(async () => {
      await as(ids.v1);
      const c = await start([ids.v2], "First");
      await age(c, "1 minute");
      await as(ids.v2);
      await db.query("SELECT public.hide_conversation($1)", [c]);
      expect(await inbox()).toEqual([]);
      expect((await open(c))!.messages).toEqual([]);
      expect(await notices(ids.v2)).toEqual([]);
      await as(ids.v1);
      expect((await open(c))!.messages).toHaveLength(1);
      await send(c, "Second");
      await as(ids.v2);
      expect((await inbox()).map((i) => i.id)).toEqual([c]);
      expect((await open(c))!.messages.map((m) => m.body)).toEqual(["Second"]);
    }));

  it("is erased when everyone has deleted or left it (no Recycle Bin)", () =>
    tx(async () => {
      await as(ids.v1);
      const kept = await start([ids.tr], "Kept");
      const c = await start([ids.v2], "Bye");
      for (const user of [ids.v1, ids.v2]) {
        await as(user);
        await db.query("SELECT public.hide_conversation($1)", [c]);
      }
      await as(null);
      expect(await one("SELECT public.purge_expired_conversations() v")).toBeGreaterThanOrEqual(1);
      expect(await q("SELECT id FROM conversations WHERE id=$1", [c])).toEqual([]);
      expect(await q("SELECT id FROM messages WHERE conversation_id=$1", [c])).toEqual([]);
      expect(await q("SELECT id FROM conversations WHERE id=$1", [kept])).toHaveLength(1);
    }));

  it("is erased after 24 months without a new message, with its notices", () =>
    tx(async () => {
      await as(ids.v1);
      const old = await start([ids.v2], "Long ago");
      const recent = await start([ids.tr], "Recently");
      await age(old, "25 months");
      await age(recent, "23 months");
      await as(null);
      await db.query("SELECT public.purge_expired_conversations()");
      expect((await q<{ id: string }>("SELECT id FROM conversations")).map((r) => r.id)).toEqual([
        recent,
      ]);
      expect(await q("SELECT 1 FROM notifications WHERE entity_id=$1", [old])).toEqual([]);
    }));
});

describe("blocking", () => {
  it("the blocked person cannot start a conversation with me or add me; I stop getting their new messages", () =>
    tx(async () => {
      await as(ids.v1);
      const shared = await start([ids.v2], "Before");
      const group = await start([ids.v2, ids.bm], "Group");
      await as(ids.v2);
      await db.query("SELECT public.mark_conversation_read($1)", [shared]);
      await db.query("SELECT public.block_user($1,true)", [ids.v1]);
      expect(await one("SELECT public.list_blocked_users() v")).toMatchObject([
        { id: ids.v1, name: names.v1 },
      ]);
      expect((await open(shared))!.members[0]?.blocked).toBe(true);
      await as(ids.v1);
      expect((await people()).map((p) => p.id)).not.toContain(ids.v2);
      await fails(
        START,
        [json({ user_ids: [ids.v2], body: "Hi" })],
        "You cannot message one of these people",
      );
      const other = await start([ids.tr, ids.bm], "Another group");
      await fails(
        "SELECT public.add_conversation_members($1,$2::jsonb)",
        [other, json([ids.v2])],
        "You cannot message one of these people",
      );
      // Existing conversations stay; their newer messages are hidden from me and I am not told.
      await send(shared, "After the block");
      await send(group, "Group after");
      await as(ids.v2);
      expect((await open(shared))!.messages.map((m) => m.body)).toEqual(["Before"]);
      expect((await open(group))!.messages.map((m) => m.body)).toEqual(["Group"]);
      expect((await counts()).unread).toBe(1); // the group's first message only
      expect((await notices(ids.v2)).map((n) => n.payload.count)).toEqual([1, 1]);
      // Others in the group still see it.
      await as(ids.bm);
      expect((await open(group))!.messages.map((m) => m.body)).toEqual(["Group", "Group after"]);
      // I cannot write to them either while I block them.
      await as(ids.v2);
      await fails(
        START,
        [json({ user_ids: [ids.v1], body: "Hi" })],
        "You cannot message one of these people",
      );
      await db.query("SELECT public.block_user($1,false)", [ids.v1]);
      expect(await one("SELECT public.list_blocked_users() v")).toEqual([]);
      await as(ids.v1);
      expect(await start([ids.v2], "Friends again")).toBe(shared);
    }));

  it("blocks are private: only the blocker sees them", () =>
    tx(async () => {
      await as(ids.v2);
      await db.query("SELECT public.block_user($1,true)", [ids.v1]);
      expect(await q("SELECT blocked_id FROM user_blocks")).toEqual([{ blocked_id: ids.v1 }]);
      for (const user of [ids.v1, ids.bm, ids.rd]) {
        await as(user);
        expect(await q("SELECT 1 FROM user_blocks")).toEqual([]);
      }
      await as(ids.v2);
      await fails("SELECT public.block_user($1,true)", [ids.v2], "Not allowed");
    }));
});

describe("reports", () => {
  it("go to the reporter's branch BMs with only that message and the note; the BMs cannot read the conversation", () =>
    tx(async () => {
      await as(ids.v1);
      const c = await start([ids.v2], "First, harmless");
      await send(c, "Something nasty");
      await as(ids.v2);
      const view = await open(c);
      const nasty = view!.messages.find((m) => m.body === "Something nasty")!;
      expect(nasty.can_report).toBe(true);
      const r = await report(nasty.id, "Please look at this");
      await fails(
        REPORT,
        [json({ message_id: nasty.id, note: "Again" })],
        "You have already reported this message",
      );
      await fails(REPORT, [json({ message_id: nasty.id, note: " " })], "Add a note");
      for (const reviewer of [ids.bm, ids.bmb]) {
        await as(reviewer);
        expect(await counts()).toMatchObject({ reports: 1 });
        const list = await one<Row[]>("SELECT public.list_message_reports('open') v");
        expect(list).toEqual([
          expect.objectContaining({
            id: r,
            body: "Something nasty",
            note: "Please look at this",
            reported_name: names.v1,
            reporter_name: names.v2,
            branch: "One",
            can_resolve: true,
          }),
        ]);
        expect(await q("SELECT body FROM message_reports")).toEqual([{ body: "Something nasty" }]);
        expect(await q("SELECT 1 FROM messages")).toEqual([]);
        expect(await open(c)).toBeNull();
        expect((await notices(reviewer, "message_reported"))[0]).toMatchObject({
          link: `/requests?tab=review&report=${r}`,
        });
      }
      // Nobody else sees it; the reporter sees their own; the reported person never learns who reported.
      for (const user of [ids.v1, ids.rd, ids.bm2, ids.tr]) {
        await as(user);
        expect(await q("SELECT 1 FROM message_reports")).toEqual([]);
        expect(await one("SELECT public.list_message_reports('open') v")).toEqual([]);
      }
      await as(ids.v2);
      expect(await one<Row[]>("SELECT public.list_my_message_reports() v")).toEqual([
        expect.objectContaining({ id: r, mine: true, can_resolve: false, reporter_name: null }),
      ]);
      await fails("SELECT public.set_message_report_status($1,'resolved')", [r], "Not allowed");
      await as(ids.bm);
      await db.query("SELECT public.set_message_report_status($1,'resolved')", [r]);
      expect(await one("SELECT public.list_message_reports('open') v")).toEqual([]);
      expect(await one<Row[]>("SELECT public.list_message_reports('resolved') v")).toHaveLength(1);
      await as(ids.bmb);
      expect((await notices(ids.bmb, "message_reported"))[0]?.read_at).not.toBeNull();
      // Deleting the message later does not change the report.
      await as(ids.v1);
      await db.query("SELECT public.delete_message($1)", [nasty.id]);
      await as(ids.bm);
      expect(
        (await one<Row[]>("SELECT public.list_message_reports('resolved') v"))[0]?.["body"],
      ).toBe("Something nasty");
    }));

  it("about one of the branch's BMs → the region's RDs; about the RD → the branch's BMs; with no BM or RD left → the NCs (aal2)", () =>
    tx(async () => {
      await as(ids.bm);
      const c = await start([ids.v1, ids.rd], "From the BM");
      await as(ids.rd);
      await send(c, "From the RD");
      await as(ids.v1);
      const view = await open(c);
      const fromBm = view!.messages.find((m) => m.body === "From the BM")!.id;
      const fromRd = view!.messages.find((m) => m.body === "From the RD")!.id;
      const r1 = await report(fromBm);
      const r2 = await report(fromRd);
      const reviews = async (user: string, aal: "aal1" | "aal2" = "aal1") => {
        await as(user, aal);
        return (await one<{ id: string }[]>("SELECT public.list_message_reports('open') v")).map(
          (r) => r.id,
        );
      };
      // Never the reported person, even as one of the reviewers.
      expect(await reviews(ids.bm)).toEqual([r2]);
      expect(await reviews(ids.bmb)).toEqual([r2]);
      expect(await reviews(ids.rd)).toEqual([r1]);
      expect(await reviews(ids.nc, "aal2")).toEqual([]);
      // Branch Three has no BM and its region's only RD is the one reported: the NCs review it, with MFA only.
      await as(ids.rd2);
      const far = await start([ids.v3], "From the far RD");
      const farMessage = await lastMessage(far);
      await as(ids.v3);
      const r3 = await report(farMessage);
      expect(await reviews(ids.rd2)).toEqual([]);
      expect(await reviews(ids.nc)).toEqual([]);
      expect(await reviews(ids.nc, "aal2")).toEqual([r3]);
    }));

  it("own, deleted or unreadable messages cannot be reported; at most 10 reports a day", () =>
    tx(async () => {
      await as(ids.v1);
      const c = await start([ids.v2], "Mine");
      const m = await lastMessage(c);
      await as(ids.v1);
      await fails(REPORT, [json({ message_id: m, note: "x" })], "Not allowed");
      await as(ids.bm);
      await fails(REPORT, [json({ message_id: m, note: "x" })], "Not allowed");
      await as(ids.v1);
      for (let i = 0; i < 10; i++) await send(c, `msg ${i}`);
      await as(ids.v2);
      const all = (await open(c))!.messages.filter((x) => x.body!.startsWith("msg"));
      for (const x of all) await report(x.id);
      await fails(
        REPORT,
        [json({ message_id: m, note: "x" })],
        "You can send up to 10 reports a day",
      );
    }));
});

describe("notices", () => {
  it("one notice per conversation while unread (count goes up), never on the bell; push carries the sender's name only", () =>
    tx(async () => {
      await as(null);
      await db.query(
        "INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth) VALUES ($1,'https://push.example.test/v2',$2,$3)",
        [ids.v2, "k".repeat(87), "a".repeat(22)],
      );
      await as(ids.v1);
      const c = await start([ids.v2], "Secret plan");
      await send(c, "More secrets");
      const list = await notices(ids.v2);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        entity_id: c,
        payload: { count: 2 },
        link: `/messages/${c}`,
      });
      await as(ids.v2);
      expect(await one("SELECT public.list_my_notifications() v")).toEqual([]);
      expect(await one("SELECT public.list_my_notifications_page() v")).toEqual([]);
      expect(await one("SELECT public.get_unread_notification_counts() v")).toMatchObject({
        total: 0,
      });
      // "Mark all as read" on the bell leaves them; opening the conversation reads them.
      await db.query("SELECT public.mark_notifications_read()");
      expect((await notices(ids.v2))[0]?.read_at).toBeNull();
      await as(null);
      const pushes = await q<{ kind: string; actor_name: string; payload: Row; title: string }>(
        "SELECT b.kind, b.actor_name, b.payload FROM public.claim_push_batch(10) b",
      );
      expect(pushes.length).toBeGreaterThanOrEqual(1);
      expect(pushes[0]).toMatchObject({ kind: "message_received", actor_name: names.v1 });
      expect(JSON.stringify(pushes)).not.toContain("secret");
      expect(JSON.stringify(pushes)).not.toContain("Secret");
      await as(ids.v2);
      await db.query("SELECT public.mark_conversation_read($1)", [c]);
      expect((await notices(ids.v2))[0]?.read_at).not.toBeNull();
      // After reading, the next message starts a new notice.
      await as(ids.v1);
      await send(c, "Next");
      const after = await notices(ids.v2);
      expect(after.map((n) => [n.payload.count, n.read_at === null]).sort()).toEqual([
        [1, true],
        [2, false],
      ]);
    }));

  it("muted conversations send nothing and are not counted; email only in the daily summary", () =>
    tx(async () => {
      await as(ids.v1);
      const c = await start([ids.v2], "One");
      await as(ids.v2);
      await db.query("SELECT public.mark_conversation_read($1)", [c]);
      await db.query("SELECT public.set_conversation_muted($1,true)", [c]);
      expect((await inbox())[0]?.muted).toBe(true);
      await as(ids.v1);
      await send(c, "Two");
      await as(ids.v2);
      expect((await notices(ids.v2)).filter((n) => !n.read_at)).toEqual([]);
      expect((await counts()).unread).toBe(0);
      expect((await inbox())[0]?.unread).toBe(1);
      await as(null);
      expect(
        await q(
          "SELECT public.notification_type('message_received') t, public.notification_email_mode('message_received') m",
        ),
      ).toEqual([{ t: "message", m: "digest" }]);
      expect(await q("SELECT 1 FROM email_outbox WHERE user_id=$1", [ids.v2])).toEqual([]);
    }));

  it("message emails follow the person's current Email choice until they set them", () =>
    tx(async () => {
      const email = async () => {
        await as(null);
        return one<boolean>("SELECT public.notification_email_on($1,'message') v", [ids.v2]);
      };
      expect(await email()).toBe(true);
      await as(ids.v2);
      await db.query("SELECT public.set_notification_email('request_decided', false)");
      expect(await email()).toBe(false);
      await as(ids.v2);
      await db.query("SELECT public.set_notification_email('message', true)");
      expect(await email()).toBe(true);
    }));

  it("message notices can be switched off like other optional notices", () =>
    tx(async () => {
      await as(ids.v2);
      await db.query("SELECT public.set_notification_setting('message', false, NULL)");
      await db.query("SELECT public.set_notification_push('message', false)");
      const settings = await one<{
        types: { type: string; enabled: boolean; push: boolean; email_timing: string }[];
      }>("SELECT public.get_notification_settings() v");
      expect(settings.types.find((x) => x.type === "message")).toMatchObject({
        enabled: false,
        push: false,
        // A volunteer gets no daily summary, so no message email at all (20261229090000).
        email_timing: "none",
      });
      await as(ids.v1);
      await start([ids.v2], "Hi");
      expect(await notices(ids.v2)).toEqual([]);
      await as(ids.v2);
      expect((await counts()).unread).toBe(1); // the Messages icon still counts it
      await as(null);
      expect(await one("SELECT public.notice_email_unsubscribe($1,'message') v", [ids.v2])).toBe(
        "unsubscribed",
      );
    }));
});

describe("Contact us in the same inbox", () => {
  it("the follower and the branch team see the thread; each reads, mutes and replies there", () =>
    tx(async () => {
      await as(ids.f1);
      const m = await one<string>("SELECT public.submit_contact_message($1::jsonb) v", [
        json({ branch_id: ids.b1, subject: "Volunteering", body: "How can I help?" }),
      ]);
      const own = await inbox();
      expect(own).toEqual([
        expect.objectContaining({
          id: m,
          kind: "contact",
          side: "sender",
          subject: "Volunteering",
          unread: 0,
        }),
      ]);
      for (const user of [ids.bm, ids.bmb]) {
        await as(user);
        const list = await inbox();
        expect(list).toEqual([
          expect.objectContaining({
            id: m,
            kind: "contact",
            side: "team",
            branch: "One",
            unread: 1,
          }),
        ]);
        expect(list[0]?.members[0]).toMatchObject({ id: ids.f1, name: "Fay Follower" });
        expect((await counts()).unread).toBe(1);
        // Contact us notices are counted on the Messages icon, not the bell.
        const bell = await one<Row[]>("SELECT public.list_my_notifications() v");
        expect(bell.map((n) => n["kind"])).not.toContain("contact_message_received");
      }
      // The region's RD manages the branch and sees it too (as since Contact us began); volunteers, trustees and
      // other branches' BMs do not.
      await as(ids.rd);
      expect((await inbox()).map((i) => [i.id, i.side])).toEqual([[m, "team"]]);
      for (const user of [ids.v1, ids.tr, ids.bm2, ids.rd2]) {
        await as(user);
        expect(await inbox()).toEqual([]);
        expect(await open(m)).toBeNull();
        await fails(SEND, [m, "Hi"], "Not allowed");
      }
      await as(ids.bm);
      const view = await open(m);
      expect(view).toMatchObject({
        kind: "contact",
        sender_email: "fay@example.test",
        can_resolve: true,
      });
      expect(view!.messages).toEqual([
        expect.objectContaining({ body: "How can I help?", from_team: false, can_report: true }),
      ]);
      await db.query("SELECT public.mark_conversation_read($1)", [m]);
      expect((await counts()).unread).toBe(0);
      await send(m, "Come on Saturday");
      await as(ids.f1);
      expect((await inbox())[0]).toMatchObject({ unread: 1, waiting_on: "sender" });
      const fview = await open(m);
      expect(fview).toMatchObject({ sender_email: null, can_resolve: false });
      expect(fview!.messages[1]).toMatchObject({ from_team: true, body: "Come on Saturday" });
      // Muted: the team's next reply sends no notice.
      await db.query("SELECT public.set_conversation_muted($1,true)", [m]);
      await as(ids.bmb);
      await send(m, "And bring a friend");
      expect(await notices(ids.f1, "contact_message_reply")).toHaveLength(1);
      await as(ids.f1);
      expect((await counts()).unread).toBe(0);
      expect(await inbox("friend")).toHaveLength(1);
      expect(await inbox("nothing like this")).toEqual([]);
    }));

  it("a team member can report a follower's message; it goes to the other reviewers if they are the BMs", () =>
    tx(async () => {
      await as(ids.f1);
      const m = await one<string>("SELECT public.submit_contact_message($1::jsonb) v", [
        json({ branch_id: ids.b1, subject: "Rude", body: "Something rude" }),
      ]);
      await as(ids.bm);
      const post = (await open(m))!.messages[0]!;
      const r = await report(post.id, "Abusive");
      await as(ids.bmb);
      expect(
        (
          await one<{ id: string; body: string }[]>("SELECT public.list_message_reports('open') v")
        )[0],
      ).toMatchObject({
        id: r,
        body: "Something rude",
      });
    }));
});

describe("grants", () => {
  it("internal helpers are not callable by members; anon reaches nothing", async () => {
    await db.exec("BEGIN");
    try {
      await as(ids.v1);
      for (const sql of [
        `SELECT public.can_message('${ids.v1}','${ids.v2}')`,
        `SELECT public.message_role('${ids.v1}')`,
        `SELECT public.message_report_recipients('${ids.b1}', NULL, NULL)`,
        `SELECT public.message_notice('${ids.v2}','${ids.v1}')`,
        `SELECT public.post_message('${ids.v1}','x')`,
        `SELECT public.message_rate_check('${ids.v1}')`,
        "SELECT public.purge_expired_conversations()",
        "SELECT * FROM public.claim_push_batch(1)",
      ])
        await fails(sql, [], /permission denied/);
      await db.exec("RESET ROLE; SET LOCAL ROLE anon");
      for (const sql of [
        "SELECT 1 FROM messages",
        "SELECT 1 FROM conversations",
        "SELECT 1 FROM message_reports",
        "SELECT public.list_conversations('')",
        `SELECT public.send_message('${ids.v1}','x')`,
      ])
        await fails(sql, [], /permission denied/);
    } finally {
      await db.exec("ROLLBACK");
    }
  });

  it("the privacy notice is at least 1.8", async () => {
    await as(null);
    expect(Number(await one("SELECT public.privacy_notice_version() v"))).toBeGreaterThanOrEqual(
      1.8,
    );
  });
});
