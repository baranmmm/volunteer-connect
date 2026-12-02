-- READ-ONLY preview for migration 20261224090000_task_take_join_and_work_files.sql.
-- Run in the Supabase SQL editor on production. It only SELECTs: no table, row or setting is changed.
--
-- The migration changes no existing row. It adds Take/Join/Leave on tasks (with a task_joined notice and an assignment
-- log), files on tasks (new private bucket task-files), uploads by meeting invitees, and deleted task/meeting files in
-- the Recycle Bin. The rows below show what that means on today's data:
--   SUMMARY  existing meeting files (all stay visible), meetings with files, and whether the new bucket/table exist yet.
--   branch   per branch: open tasks with nobody assigned (they will show "Take this task"), open tasks others can join,
--            and meeting invitees who are not editors (they will be able to upload files).
--   check    things that would make the migration fail: an existing task-files bucket or task_files table, or a
--            storage policy name it creates.
SELECT * FROM (
  SELECT 0 AS sort, 'SUMMARY' AS what,
    (SELECT count(*) FROM public.meeting_files) || ' meeting files in '
      || (SELECT count(DISTINCT meeting_id) FROM public.meeting_files) || ' meetings (all stay visible)' AS detail,
    (SELECT count(*) FROM storage.objects WHERE bucket_id = 'meeting-files') || ' stored meeting-files objects' AS detail2,
    (SELECT count(*) FROM public.tasks WHERE deleted_at IS NOT NULL) || ' tasks in the Recycle Bin (deleted, no files yet)' AS detail3
  UNION ALL
  SELECT 1, 'branch: ' || b.name,
    (SELECT count(*) FROM public.tasks t WHERE t.branch_id = b.id AND t.scope = 'branch' AND t.deleted_at IS NULL AND t.group_id IS NULL
       AND t.status <> 'done' AND t.archived_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id)) || ' open tasks with nobody assigned ("Take")',
    (SELECT count(*) FROM public.tasks t WHERE t.branch_id = b.id AND t.scope = 'branch' AND t.deleted_at IS NULL AND t.group_id IS NULL
       AND t.status <> 'done' AND t.archived_at IS NULL
       AND EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id)) || ' open tasks others can join',
    (SELECT count(*) FROM public.meeting_invitees i JOIN public.meetings m ON m.id = i.meeting_id
       WHERE m.branch_id = b.id AND m.deleted_at IS NULL AND i.user_id IS DISTINCT FROM m.created_by) || ' invitee places that can now upload files'
  FROM public.branches b WHERE b.deleted_at IS NULL
  UNION ALL
  SELECT 2, 'check',
    CASE WHEN EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'task-files') THEN 'bucket task-files ALREADY EXISTS (kept as is)'
         ELSE 'bucket task-files: will be created' END,
    CASE WHEN to_regclass('public.task_files') IS NOT NULL OR to_regclass('public.task_assignment_log') IS NOT NULL
         THEN 'task_files / task_assignment_log ALREADY EXIST: the migration would fail' ELSE 'new tables: OK' END,
    CASE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND policyname IN ('task_files_read', 'task_files_upload'))
         THEN 'storage policy task_files_* ALREADY EXISTS: the migration would fail'
         WHEN NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND policyname = 'meeting_files_delete')
         THEN 'storage policy meeting_files_delete MISSING: the migration would fail'
         ELSE 'storage policies: OK' END
) r
ORDER BY sort, what;
