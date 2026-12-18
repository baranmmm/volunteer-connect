import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase } from "./recycle-db-fixture";

// Branch public details for the home page (20270119090000_branch_public_info.sql): charity number, contact email and
// social links, set by the branch's managers (set_branch_public_info), read by managers (get_branch_settings) and by the
// server-rendered home page (public_branch_home, service role only). Every migration in PGlite; each test rolled back.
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
};

async function as(user: string | null) {
  await db.exec("RESET ROLE");
  await db.query(
    "SELECT set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.aal','aal1',true)",
    [user ?? ""],
  );
  if (user) await db.exec("SET LOCAL ROLE authenticated");
}
async function one<T = unknown>(sql: string, params: unknown[] = []) {
  return (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T;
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
const set = (p: Record<string, unknown>) =>
  one<Record<string, unknown>>("SELECT public.set_branch_public_info($1, $2::jsonb) v", [
    ids.b1,
    JSON.stringify(p),
  ]);

describe("branch public info", () => {
  it("only the branch's managers set it; each field is checked; empty clears; absent keys stay", () =>
    tx(async () => {
      for (const who of [ids.vol, ids.bm2]) {
        await as(who);
        await fails(
          "SELECT public.set_branch_public_info($1, '{}'::jsonb)",
          [ids.b1],
          "Not allowed",
        );
      }
      await as(ids.bm);
      expect(
        await set({
          charity_number: " 1117039 ",
          contact_email: " Medway@DialogueSociety.org ",
          facebook_url: "https://www.facebook.com/dialoguesociety",
          instagram_url: "https://instagram.com/ds",
          x_url: "https://x.com/ds",
          youtube_url: "https://youtu.be/abc",
          linkedin_url: "https://www.linkedin.com/company/ds",
        }),
      ).toMatchObject({
        branch_id: ids.b1,
        name: "Testbridge",
        charity_number: "1117039",
        contact_email: "medway@dialoguesociety.org",
        facebook_url: "https://www.facebook.com/dialoguesociety",
        instagram_url: "https://instagram.com/ds",
        x_url: "https://x.com/ds",
        youtube_url: "https://youtu.be/abc",
        linkedin_url: "https://www.linkedin.com/company/ds",
      });
      await fails(
        "SELECT public.set_branch_public_info($1, $2::jsonb)",
        [ids.b1, '{"charity_number":"<b>"}'],
        "Invalid charity number",
      );
      await fails(
        "SELECT public.set_branch_public_info($1, $2::jsonb)",
        [ids.b1, '{"contact_email":"nope"}'],
        "Invalid contact email",
      );
      for (const [k, v] of [
        ["facebook_url", "http://facebook.com/x"],
        ["facebook_url", "https://notfacebook.com/x"],
        ["facebook_url", "https://facebook.com.evil.example/x"],
        ["instagram_url", "https://facebook.com/x"],
        ["x_url", "https://fax.com/x"],
        ["youtube_url", "javascript:alert(1)"],
        ["linkedin_url", "https://linkedin.com/ x"],
      ] as [string, string][])
        await fails(
          "SELECT public.set_branch_public_info($1, $2::jsonb)",
          [ids.b1, JSON.stringify({ [k]: v })],
          "Invalid social link",
        );
      await fails(
        "SELECT public.set_branch_public_info($1, $2::jsonb)",
        [ids.b1, '{"donate_url":"https://x.example"}'],
        "Invalid input",
      );
      // A partial update: the given key changes (empty clears), the others stay.
      const after = await set({ charity_number: "", x_url: "https://twitter.com/ds" });
      expect(after).toMatchObject({
        charity_number: null,
        x_url: "https://twitter.com/ds",
        contact_email: "medway@dialoguesociety.org",
      });
      // The region's RD may set it too and reads it back.
      await as(ids.rd);
      expect(await set({ youtube_url: "https://www.youtube.com/@ds" })).toMatchObject({
        youtube_url: "https://www.youtube.com/@ds",
      });
      expect(await one("SELECT public.get_branch_settings($1) v", [ids.b1])).toMatchObject({
        youtube_url: "https://www.youtube.com/@ds",
      });
    }));

  it("public_branch_home: the home branch's public details by name, for the service role only", () =>
    tx(async () => {
      await as(ids.bm);
      await set({ contact_email: "medway@dialoguesociety.org" });
      await db.query("SELECT public.set_branch_donate_url($1, 'https://give.example/medway')", [
        ids.b1,
      ]);
      for (const who of [ids.vol, null]) {
        await as(who);
        await db.exec(who ? "SAVEPOINT sp" : "SET LOCAL ROLE anon; SAVEPOINT sp");
        await expect(db.query("SELECT public.public_branch_home('Testbridge')")).rejects.toThrow(
          "permission denied",
        );
        await db.exec("ROLLBACK TO SAVEPOINT sp");
      }
      await db.exec("RESET ROLE; SET LOCAL ROLE service_role");
      expect(await one("SELECT public.public_branch_home(' testbridge ') v")).toEqual({
        branch_id: ids.b1,
        name: "Testbridge",
        donate_url: "https://give.example/medway",
        charity_number: null,
        contact_email: "medway@dialoguesociety.org",
        facebook_url: null,
        instagram_url: null,
        x_url: null,
        youtube_url: null,
        linkedin_url: null,
      });
      expect(await one("SELECT public.public_branch_home('Nowhere') v")).toBeNull();
      await db.exec("RESET ROLE");
      await db.query("UPDATE branches SET deleted_at = now() WHERE id = $1", [ids.b1]);
      expect(await one("SELECT public.public_branch_home('Testbridge') v")).toBeNull();
    }));

  it("the table checks hold without the function too", () =>
    tx(async () => {
      await db.exec("RESET ROLE");
      await fails(
        "UPDATE branches SET facebook_url = 'https://evil.example/' WHERE id = $1",
        [ids.b1],
        "branches_facebook_url_check",
      );
      await fails(
        "UPDATE branches SET charity_number = '' WHERE id = $1",
        [ids.b1],
        "branches_charity_number_check",
      );
    }));
});

beforeAll(async () => {
  await initializeRecycleDatabase(db);
  const people = [ids.rd, ids.bm, ids.bm2, ids.vol];
  await db.exec(`INSERT INTO regions(id,name) VALUES ('${ids.region}','Region');
    INSERT INTO branches(id,name,region_id) VALUES ('${ids.b1}','Testbridge','${ids.region}'),('${ids.b2}','Hillside','${ids.region}');
    INSERT INTO auth.users(id, raw_user_meta_data) SELECT x, jsonb_build_object('full_name','Person '||left(x::text,2),'privacy_notice_version',public.privacy_notice_version())
      FROM unnest(ARRAY['${people.join("','")}']::uuid[]) x;
    UPDATE profiles SET status='active', branch_id='${ids.b1}';
    UPDATE profiles SET branch_id='${ids.b2}' WHERE id = '${ids.bm2}';
    UPDATE profiles SET branch_id=NULL WHERE id = '${ids.rd}';
    UPDATE user_roles SET role='branch_manager' WHERE user_id IN ('${ids.bm}','${ids.bm2}');
    UPDATE user_roles SET role='regional_director', region_id='${ids.region}' WHERE user_id='${ids.rd}';`);
}, 60000);
afterAll(async () => db.close());
