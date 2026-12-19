import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase } from "./recycle-db-fixture";

// The theme choice on the profile (20270120090000_profiles_theme.sql): 'system' by default, one of system/light/dark,
// changed by members on their own row only (column grant + the own-row UPDATE policy). Every migration in PGlite; each
// test rolled back.
const db = new PGlite();
const id = (n: number) => {
  const h = n.toString(16).padStart(2, "0");
  return `${h.repeat(4)}-${h.repeat(2)}-4${h}${h[0]}-8${h}${h[0]}-${h.repeat(6)}`;
};
const ids = { a: id(10), b: id(11) };

async function as(user: string | null) {
  await db.exec("RESET ROLE");
  await db.query(
    "SELECT set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.aal','aal1',true)",
    [user ?? ""],
  );
  if (user) await db.exec("SET LOCAL ROLE authenticated");
}
async function theme(user: string) {
  await db.exec("RESET ROLE");
  return (
    await db.query<{ theme: string }>("SELECT theme FROM public.profiles WHERE id=$1", [user])
  ).rows[0]?.theme;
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

beforeAll(async () => {
  await initializeRecycleDatabase(db);
  await db.exec(`INSERT INTO auth.users(id, raw_user_meta_data) SELECT x, jsonb_build_object('full_name','Person '||left(x::text,2),'privacy_notice_version',public.privacy_notice_version())
      FROM unnest(ARRAY['${ids.a}','${ids.b}']::uuid[]) x;
    UPDATE profiles SET status='active';`);
}, 60000);
afterAll(async () => db.close());

describe("profiles.theme", () => {
  it("starts on system; a member sets light, dark or system on their own profile", () =>
    tx(async () => {
      expect(await theme(ids.a)).toBe("system");
      for (const value of ["dark", "light", "system"]) {
        await as(ids.a);
        const res = await db.query("UPDATE public.profiles SET theme=$1 WHERE id=$2", [
          value,
          ids.a,
        ]);
        expect(res.affectedRows).toBe(1);
        expect(await theme(ids.a)).toBe(value);
      }
    }));

  it("refuses other values, and never changes another member's profile", () =>
    tx(async () => {
      await as(ids.a);
      await fails(
        "UPDATE public.profiles SET theme='blue' WHERE id=$1",
        [ids.a],
        /profiles_theme_check/,
      );
      await fails("UPDATE public.profiles SET theme=NULL WHERE id=$1", [ids.a], /null value/);
      const res = await db.query("UPDATE public.profiles SET theme='dark' WHERE id=$1", [ids.b]);
      expect(res.affectedRows).toBe(0);
      expect(await theme(ids.b)).toBe("system");
    }));

  it("is granted for update to authenticated only, as a column grant (not the whole row)", () =>
    tx(async () => {
      const rows = (
        await db.query<{ grantee: string; privilege_type: string }>(
          `SELECT grantee, privilege_type FROM information_schema.column_privileges
            WHERE table_schema='public' AND table_name='profiles' AND column_name='theme' AND privilege_type='UPDATE'`,
        )
      ).rows.map((r) => r.grantee);
      expect(rows).toContain("authenticated");
      expect(rows).not.toContain("anon");
      await as(null);
      await db.exec("SET LOCAL ROLE anon");
      await fails(
        "UPDATE public.profiles SET theme='dark' WHERE id=$1",
        [ids.a],
        /permission denied/,
      );
    }));
});
