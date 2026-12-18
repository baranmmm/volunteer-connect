import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initializeRecycleDatabase, PRIVACY_VERSION } from "./recycle-db-fixture";

// Take / Join / Leave, task files, meeting uploads by invitees and deleted files in the Recycle Bin
// (20261224090000_task_take_join_and_work_files.sql), against every migration in PGlite.
const id = (n: number) => {
  const h = n.toString(16).padStart(2, "0");
  return `${h.repeat(4)}-${h.repeat(2)}-4${h}${h[0]}-8${h}${h[0]}-${h.repeat(6)}`;
};
const ids = {
  region: id(1),
  b1: id(2),
  b2: id(3),
  bm1: id(11),
  vol1: id(12),
  vol2: id(13),
  tr1: id(14),
  rd: id(15),
  nc: id(16),
  volOther: id(17),
  fol: id(18),
};
type Row = Record<string, unknown>;
type Task = {
  self_assign: string | null;
  can_leave: boolean;
  file_count: number;
  can_add_file: boolean;
  assignees: { id: string }[];
};
type FileRow = { id: string; storage_path: string; can_delete: boolean; created_by: string };

describe("take, join and leave tasks; task and meeting files", () => {
  const db = new PGlite();
  const as = async (user: string | null) => {
    await db.exec("RESET ROLE");
    await db.query(
      "SELECT set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claim.aal','aal2',false)",
      [user ?? ""],
    );
    if (user) await db.exec("SET ROLE authenticated");
  };
  const q = async <T = Row>(sql: string, params: unknown[] = []) =>
    (await db.query<T>(sql, params)).rows;
  const one = async <T = unknown>(sql: string, params: unknown[] = []) =>
    (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T;
  const fails = async (sql: string, params: unknown[], message: RegExp) =>
    expect(db.query(sql, params)).rejects.toThrow(message);
  const json = (v: unknown) => JSON.stringify(v);
  const createTask = (p: Row) =>
    one<string>("SELECT public.create_task($1::jsonb) v", [
      json({ scope: "branch", branch_id: ids.b1, ...p }),
    ]);
  const task = (taskId: string) => one<Task>("SELECT public.get_task($1) v", [taskId]);
  const log = async (taskId: string) => {
    await as(null);
    return q<{ user_id: string; actor_id: string; action: string }>(
      "SELECT user_id, actor_id, action FROM task_assignment_log WHERE task_id=$1 ORDER BY created_at, id",
      [taskId],
    );
  };
  const noticesOf = async (user: string, kind: string) => {
    await as(null);
    return q<{ entity_id: string; payload: Row }>(
      "SELECT entity_id, payload FROM notifications WHERE user_id=$1 AND kind=$2 ORDER BY created_at, id",
      [user, kind],
    );
  };
  const store = async (bucket: string, path: string) =>
    db.query("INSERT INTO storage.objects(bucket_id, name) VALUES ($1, $2)", [bucket, path]);
  const createMeeting = (p: Row = {}) =>
    one<string>("SELECT public.create_meeting($1::jsonb) v", [
      json({
        scope: "branch",
        branch_id: ids.b1,
        title: "Branch meeting",
        starts_at: "2027-04-01T17:00:00Z",
        ends_at: "2027-04-01T18:00:00Z",
        location_type: "in_person",
        location: "Hall",
        audience: "all",
        ...p,
      }),
    ]);
  const bin = (type: string) =>
    q<{ id: string; type: string; title: string; can_restore: boolean }>(
      "SELECT id, type, title, can_restore FROM public.list_recycle_bin($1, '', 0)",
      [type],
    );

  beforeAll(async () => {
    await initializeRecycleDatabase(db);
    const people = Object.entries(ids).filter(([k]) => !["region", "b1", "b2", "fol"].includes(k));
    await db.exec(`INSERT INTO regions(id,name) VALUES ('${ids.region}','Region');
      INSERT INTO branches(id,name,region_id) VALUES ('${ids.b1}','One','${ids.region}'),('${ids.b2}','Two','${ids.region}');
      INSERT INTO auth.users(id, raw_user_meta_data) VALUES ${people
        .map(
          ([k, v]) =>
            `('${v}', jsonb_build_object('full_name','Person ${k}','privacy_notice_version','${PRIVACY_VERSION}'))`,
        )
        .join(",")};
      UPDATE profiles SET status='active';
      UPDATE profiles SET branch_id='${ids.b1}' WHERE id IN ('${ids.bm1}','${ids.vol1}','${ids.vol2}','${ids.tr1}');
      UPDATE profiles SET branch_id='${ids.b2}' WHERE id='${ids.volOther}';
      UPDATE profiles SET branch_id=NULL WHERE id IN ('${ids.rd}','${ids.nc}');
      UPDATE user_roles SET role='branch_manager' WHERE user_id='${ids.bm1}';
      UPDATE user_roles SET role='trustee' WHERE user_id='${ids.tr1}';
      UPDATE user_roles SET role='regional_director', region_id='${ids.region}' WHERE user_id='${ids.rd}';
      UPDATE user_roles SET role='national_coordinator' WHERE user_id='${ids.nc}';`);
    await db.query(
      "INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES ($1, 'fol@example.test', jsonb_build_object('full_name', 'Fay Follower', 'privacy_notice_version', $2::text, 'branch_id', $3::text, 'follower', true))",
      [ids.fol, PRIVACY_VERSION, ids.b1],
    );
  }, 60000);
  afterAll(() => db.close());

  it("take a task nobody has, join one others have, leave it again; creator and assignees are told; all logged", async () => {
    await as(ids.bm1);
    const t = await createTask({ title: "Book the hall" });
    await as(ids.vol1);
    expect(await task(t)).toMatchObject({ self_assign: "take", can_leave: false });
    expect(await one("SELECT public.take_task($1) v", [t])).toBe("take");
    expect(await task(t)).toMatchObject({ self_assign: null, can_leave: true });
    await fails("SELECT public.take_task($1)", [t], /You cannot take this task/);

    await as(ids.vol2);
    expect((await task(t)).self_assign).toBe("join");
    expect(await one("SELECT public.take_task($1) v", [t])).toBe("join");
    expect((await task(t)).assignees.map((a) => a.id).sort()).toEqual([ids.vol1, ids.vol2].sort());

    expect(await noticesOf(ids.bm1, "task_joined")).toEqual([
      { entity_id: t, payload: expect.objectContaining({ action: "take", who: "Person vol1" }) },
      { entity_id: t, payload: expect.objectContaining({ action: "join", who: "Person vol2" }) },
    ]);
    expect(await noticesOf(ids.vol1, "task_joined")).toEqual([
      { entity_id: t, payload: expect.objectContaining({ action: "join" }) },
    ]);
    expect(await noticesOf(ids.vol2, "task_joined")).toEqual([]);

    await as(ids.vol2);
    await db.query("SELECT public.leave_task($1)", [t]);
    await fails("SELECT public.leave_task($1)", [t], /You cannot leave this task/);
    expect((await task(t)).self_assign).toBe("join");

    // The creator (Branch Manager) can always remove anyone by editing the task.
    await as(ids.bm1);
    await db.query("SELECT public.update_task($1, $2::jsonb)", [t, json({ assignee_ids: [] })]);
    expect(await log(t)).toEqual([
      { user_id: ids.vol1, actor_id: ids.vol1, action: "take" },
      { user_id: ids.vol2, actor_id: ids.vol2, action: "join" },
      { user_id: ids.vol2, actor_id: ids.vol2, action: "leave" },
      { user_id: ids.vol1, actor_id: ids.bm1, action: "remove" },
    ]);
  });

  it("who can take: trustees and managers yes; followers, other branches, group, done and own-assigned no", async () => {
    await as(ids.bm1);
    const t = await createTask({ title: "Print flyers" });
    const done = await createTask({ title: "Done one", status: "done" });
    const own = await createTask({ title: "Mine", assignee_ids: [ids.bm1] });
    const group = await one<string>("SELECT public.create_task_group($1::jsonb) v", [
      json({ scope: "branch", branch_id: ids.b1, title: "Everyone" }),
    ]);
    const member = await one<string>(
      "SELECT t.id v FROM tasks t JOIN task_assignees a ON a.task_id=t.id WHERE t.group_id=$1 AND a.user_id=$2",
      [group, ids.vol1],
    );
    expect((await task(own)).self_assign).toBeNull();
    await as(ids.vol2);
    expect((await task(done)).self_assign).toBeNull();
    await fails(
      "SELECT public.take_task($1)",
      [member],
      /You cannot take this task|Task not found/,
    );
    await as(ids.tr1);
    expect(await one("SELECT public.take_task($1) v", [t])).toBe("take");
    await as(ids.rd);
    expect(await one("SELECT public.take_task($1) v", [t])).toBe("join");
    await as(ids.volOther);
    expect(await task(t)).toBeNull();
    await fails("SELECT public.take_task($1)", [t], /You cannot take this task|Not allowed/);
    await as(ids.fol);
    await fails("SELECT public.take_task($1)", [t], /Not allowed|privacy/i);
    await as(ids.nc);
    expect(await task(t)).toBeNull();
  });

  it("task files: volunteers attach, trustees and followers cannot; uploader or editors delete; Recycle Bin round trip", async () => {
    await as(ids.bm1);
    const t = await createTask({ title: "Venue plan", assignee_ids: [ids.vol1] });
    await as(ids.vol2);
    expect(await task(t)).toMatchObject({ can_add_file: true, file_count: 0 });
    const slot = await one<{ id: string; storage_path: string }>(
      "SELECT public.add_task_file($1,'pdf','plan.pdf') v",
      [t],
    );
    expect(slot.storage_path).toBe(`${t}/${slot.id}.pdf`);
    await as(ids.vol1);
    // Only the slot's uploader can upload to it.
    await expect(store("task-files", slot.storage_path)).rejects.toThrow(/row-level security/);
    await as(ids.vol2);
    await store("task-files", slot.storage_path);
    await as(ids.tr1);
    expect((await task(t)).can_add_file).toBe(false);
    await fails("SELECT public.add_task_file($1,'pdf','x.pdf')", [t], /Not allowed/);
    expect(await one("SELECT public.can_read_task_file($1) v", [slot.storage_path])).toBe(true);
    await as(ids.volOther);
    expect(await one("SELECT public.can_read_task_file($1) v", [slot.storage_path])).toBe(false);
    expect(await one("SELECT public.list_task_files($1) v", [t])).toEqual([]);

    await as(ids.vol1);
    expect(await task(t)).toMatchObject({ file_count: 1 });
    const seen = await one<FileRow[]>("SELECT public.list_task_files($1) v", [t]);
    expect(seen).toEqual([
      expect.objectContaining({ id: slot.id, created_by: ids.vol2, can_delete: false }),
    ]);
    await fails("SELECT public.delete_task_file($1)", [slot.id], /Not allowed/);
    await as(ids.vol2);
    expect((await one<FileRow[]>("SELECT public.list_task_files($1) v", [t]))[0]!.can_delete).toBe(
      true,
    );

    // A slot whose upload never arrived is removed at once; a stored file goes to the Recycle Bin.
    const empty = await one<{ id: string }>(
      "SELECT public.add_task_file($1,'docx','notes.docx') v",
      [t],
    );
    await db.query("SELECT public.delete_task_file($1)", [empty.id]);
    await as(null);
    expect(await one("SELECT count(*)::int v FROM task_files WHERE id=$1", [empty.id])).toBe(0);
    await as(ids.vol2);
    await db.query("SELECT public.delete_task_file($1)", [slot.id]);
    expect(await one("SELECT public.list_task_files($1) v", [t])).toEqual([]);
    expect(await one("SELECT public.can_read_task_file($1) v", [slot.storage_path])).toBe(false);
    await fails("SELECT * FROM public.list_recycle_bin('task', '', 0)", [], /Not allowed/);

    await as(ids.bm1);
    expect(await bin("task")).toEqual([
      expect.objectContaining({
        id: slot.id,
        type: "task_file",
        title: "plan.pdf · Venue plan",
        can_restore: true,
      }),
    ]);
    await db.query("SELECT public.restore_item('task_file', $1)", [slot.id]);
    expect((await one<FileRow[]>("SELECT public.list_task_files($1) v", [t])).length).toBe(1);

    // The Branch Manager (an editor) deletes it, then deletes it permanently: Storage first, then the row.
    await db.query("SELECT public.delete_task_file($1)", [slot.id]);
    const purge = await one<{ paths: string[]; deleted: boolean; bucket: string }>(
      "SELECT public.permanent_delete_item('task_file', $1, 'DELETE') v",
      [slot.id],
    );
    expect(purge).toEqual({ paths: [slot.storage_path], deleted: false, bucket: "task-files" });
    await fails("SELECT public.restore_item('task_file', $1)", [slot.id], /cannot be restored/);
    await as(null);
    await fails("SELECT public.purge_work_file('task_file', $1, true)", [slot.id], /still exists/);
    await db.query("DELETE FROM storage.objects WHERE bucket_id='task-files' AND name=$1", [
      slot.storage_path,
    ]);
    expect(
      await one("SELECT public.purge_work_file('task_file', $1, true) v", [slot.id]),
    ).toMatchObject({ deleted: true });
    expect(await one("SELECT count(*)::int v FROM task_files WHERE id=$1", [slot.id])).toBe(0);
  });

  it("a deleted task with stored files: permanent delete returns them first (bucket task-files)", async () => {
    await as(ids.bm1);
    const t = await createTask({ title: "Archive box" });
    const slot = await one<{ id: string; storage_path: string }>(
      "SELECT public.add_task_file($1,'png','photo.png') v",
      [t],
    );
    await store("task-files", slot.storage_path);
    await db.query("SELECT public.delete_task($1)", [t]);
    expect(await one("SELECT public.permanent_delete_item('task', $1, 'DELETE') v", [t])).toEqual({
      paths: [slot.storage_path],
      deleted: false,
      bucket: "task-files",
    });
    await as(null);
    await db.query("DELETE FROM storage.objects WHERE bucket_id='task-files' AND name=$1", [
      slot.storage_path,
    ]);
    expect(await one("SELECT public.purge_task($1, true) v", [t])).toMatchObject({ deleted: true });
    expect(await one("SELECT count(*)::int v FROM tasks WHERE id=$1", [t])).toBe(0);
  });

  it("meeting files: invitees upload (not trustees), uploader or editors delete into the Recycle Bin", async () => {
    await as(ids.bm1);
    const m = await createMeeting({ invitee_ids: [ids.vol1, ids.tr1] });
    await as(ids.vol1);
    type Meeting = { can_upload_files: boolean; files: FileRow[] };
    expect((await one<Meeting>("SELECT public.get_meeting($1) v", [m])).can_upload_files).toBe(
      true,
    );
    const slot = await one<{ id: string; storage_path: string }>(
      "SELECT public.add_meeting_file($1,'pdf','minutes.pdf') v",
      [m],
    );
    await store("meeting-files", slot.storage_path);
    expect((await one<Meeting>("SELECT public.get_meeting($1) v", [m])).files).toEqual([
      expect.objectContaining({ id: slot.id, created_by: ids.vol1, can_delete: true }),
    ]);
    // Clients can no longer delete stored meeting files directly.
    const removed = await db.query(
      "DELETE FROM storage.objects WHERE bucket_id='meeting-files' AND name=$1 RETURNING name",
      [slot.storage_path],
    );
    expect(removed.rows).toEqual([]);

    await as(ids.tr1);
    expect((await one<Meeting>("SELECT public.get_meeting($1) v", [m])).can_upload_files).toBe(
      false,
    );
    await fails("SELECT public.add_meeting_file($1,'pdf','x.pdf')", [m], /Not allowed/);
    expect((await one<Meeting>("SELECT public.get_meeting($1) v", [m])).files[0]!.can_delete).toBe(
      false,
    );
    await fails("SELECT public.delete_meeting_file($1)", [slot.id], /Not allowed/);
    // A branch volunteer who is not invited sees it (All volunteers, 20270118090000) but uploads nothing.
    await as(ids.vol2);
    expect((await one<Meeting>("SELECT public.get_meeting($1) v", [m])).can_upload_files).toBe(
      false,
    );
    await fails("SELECT public.add_meeting_file($1,'pdf','x.pdf')", [m], /Not allowed/);

    await as(ids.vol1);
    await db.query("SELECT public.delete_meeting_file($1)", [slot.id]);
    expect((await one<Meeting>("SELECT public.get_meeting($1) v", [m])).files).toEqual([]);
    expect(await one("SELECT public.can_read_meeting_file($1) v", [slot.storage_path])).toBe(false);
    await as(ids.bm1);
    expect(await bin("meeting")).toEqual([
      expect.objectContaining({
        id: slot.id,
        type: "meeting_file",
        title: "minutes.pdf · Branch meeting",
      }),
    ]);
    await db.query("SELECT public.restore_item('meeting_file', $1)", [slot.id]);
    expect((await one<Meeting>("SELECT public.get_meeting($1) v", [m])).files.length).toBe(1);
  });

  it("grants: service-only purge functions; the assignment log is closed to clients", async () => {
    const acl = async (fn: string) =>
      one<string>("SELECT array_to_string(proacl, ',') v FROM pg_proc WHERE proname=$1", [fn]);
    await as(null);
    for (const fn of [
      "purge_work_file",
      "purge_task",
      "restore_work_file",
      "purge_work_file_item",
      "task_self_assign_mode",
    ])
      expect(await acl(fn)).not.toMatch(/authenticated|anon|=X\/postgres,=X/);
    for (const fn of [
      "take_task",
      "leave_task",
      "add_task_file",
      "delete_task_file",
      "list_task_files",
    ]) {
      expect(await acl(fn)).toMatch(/authenticated=X/);
      expect(await acl(fn)).not.toMatch(/anon=X/);
    }
    await as(ids.bm1);
    await expect(db.query("SELECT * FROM task_assignment_log")).rejects.toThrow(
      /permission denied/,
    );
  });
});
