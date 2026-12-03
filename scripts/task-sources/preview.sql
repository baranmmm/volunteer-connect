-- Read-only preview for 20261225090000_task_sources_for_task_viewers.sql (production SQL editor, SELECT only).
-- Nothing here writes. It shows who gains what: task assignees who cannot open the task's meeting today (not the
-- creator, not invited, not a manager of its scope, not a trustee of its branch) and so see the task under
-- "Other tasks" and without its decision. After the migration they get the meeting's title and date and the decision
-- text for those tasks (no link to the meeting).

-- 1. Per branch: tasks with a meeting, and assignee places that cannot open that meeting (volunteers / trustees).
SELECT b.name AS branch,
       count(DISTINCT t.id) FILTER (WHERE t.meeting_id IS NOT NULL) AS tasks_with_meeting,
       count(*) FILTER (WHERE NOT (
         m.created_by = a.user_id
         OR EXISTS (SELECT 1 FROM public.meeting_invitees i WHERE i.meeting_id = m.id AND i.user_id = a.user_id)
         OR EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = a.user_id
                    AND r.role IN ('branch_manager', 'regional_director', 'national_coordinator'))
         OR (m.scope = 'branch' AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = a.user_id AND r.role = 'trustee'))
       )) AS assignee_places_gaining_meeting
FROM public.tasks t
JOIN public.meetings m ON m.id = t.meeting_id AND m.deleted_at IS NULL
JOIN public.task_assignees a ON a.task_id = t.id
LEFT JOIN public.branches b ON b.id = t.branch_id
WHERE t.deleted_at IS NULL
GROUP BY b.name
ORDER BY b.name NULLS LAST;

-- 2. Tasks whose meeting was deleted (stay without a meeting, as today).
SELECT count(*) AS tasks_of_deleted_meetings
FROM public.tasks t JOIN public.meetings m ON m.id = t.meeting_id
WHERE t.deleted_at IS NULL AND m.deleted_at IS NOT NULL;

-- 3. The two functions exist with the expected signatures (replaced in place; grants unchanged).
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef AS security_definer,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN ('list_task_sources', 'get_task')
ORDER BY p.proname;
