-- Read-only preview for 20261226090000_core_team_audit_action.sql and 20261226090100_core_team_meeting_audience.sql
-- (production SQL editor, SELECT only). Nothing here writes.
--
-- After the migration every existing branch meeting has no audience yet and counts as "Core team only" until a
-- manager chooses "All volunteers" or "Core team only" (banner on the Meetings page). Nobody is in a Core team yet, so
-- until people are marked:
--   * volunteers who are invited to (or created) a branch meeting no longer see it; Branch Managers, the Regional
--     Director and every trustee of the branch still do;
--   * tasks and "@all" groups from those meetings disappear for volunteers of the branch, except the volunteers
--     directly assigned to them (they keep the task, without the meeting title or decision text).
-- Region and national meetings do not change.

-- 1. Every branch meeting (not deleted), per branch, to choose its audience: date (London), invitees, tasks.
SELECT b.name AS branch,
       m.title,
       to_char(m.starts_at AT TIME ZONE 'Europe/London', 'YYYY-MM-DD HH24:MI') AS starts_london,
       m.status,
       CASE WHEN m.series_id IS NULL THEN '' ELSE m.series_position || ' of ' ||
         (SELECT s.occurrence_count FROM public.meeting_series s WHERE s.id = m.series_id) END AS series,
       (SELECT count(*) FROM public.meeting_invitees i WHERE i.meeting_id = m.id) AS invitees,
       (SELECT count(*) FROM public.meeting_invitees i
        WHERE i.meeting_id = m.id AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = i.user_id AND r.role = 'volunteer')
       ) AS volunteer_invitees,
       (SELECT count(*) FROM public.tasks t WHERE t.meeting_id = m.id AND t.deleted_at IS NULL) AS tasks,
       (SELECT count(*) FROM public.task_groups g WHERE g.meeting_id = m.id) AS everyone_groups
FROM public.meetings m
JOIN public.branches b ON b.id = m.branch_id
WHERE m.scope = 'branch' AND m.deleted_at IS NULL
ORDER BY b.name, m.starts_at, m.id;

-- 2. Current volunteers and trustees per branch (name only), to decide who to mark as Core team.
SELECT b.name AS branch, r.role::text AS role, p.full_name
FROM public.profiles p
JOIN public.branches b ON b.id = p.branch_id
JOIN public.user_roles r ON r.user_id = p.id AND r.role IN ('volunteer', 'trustee')
WHERE p.deleted_at IS NULL AND p.status = 'active'
ORDER BY b.name, r.role, p.full_name;

-- 3. Per branch: what volunteers stop seeing until meetings get an audience or people are marked Core team.
--    lost_meeting_places: volunteer invitees and creators of branch meetings.
--    lost_task_views: volunteer x task pairs (tasks from a branch meeting that the volunteer sees today as a branch
--    member and is not assigned to).
--    kept_assigned_tasks: volunteer assignee places that keep the task (without the meeting and decision).
SELECT b.name AS branch,
       (SELECT count(*) FROM public.meetings m
        JOIN public.meeting_invitees i ON i.meeting_id = m.id
        WHERE m.branch_id = b.id AND m.scope = 'branch' AND m.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = i.user_id AND r.role = 'volunteer'))
       + (SELECT count(*) FROM public.meetings m
          WHERE m.branch_id = b.id AND m.scope = 'branch' AND m.deleted_at IS NULL
            AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = m.created_by AND r.role = 'volunteer')
            AND NOT EXISTS (SELECT 1 FROM public.meeting_invitees i WHERE i.meeting_id = m.id AND i.user_id = m.created_by))
         AS lost_meeting_places,
       (SELECT count(*) FROM public.tasks t
        JOIN public.meetings m ON m.id = t.meeting_id AND m.scope = 'branch'
        JOIN public.profiles p ON p.branch_id = t.branch_id AND p.deleted_at IS NULL AND p.status = 'active'
        JOIN public.user_roles r ON r.user_id = p.id AND r.role = 'volunteer'
        WHERE t.branch_id = b.id AND t.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id AND a.user_id = p.id)) AS lost_task_views,
       (SELECT count(*) FROM public.tasks t
        JOIN public.meetings m ON m.id = t.meeting_id AND m.scope = 'branch'
        JOIN public.task_assignees a ON a.task_id = t.id
        JOIN public.user_roles r ON r.user_id = a.user_id AND r.role = 'volunteer'
        WHERE t.branch_id = b.id AND t.deleted_at IS NULL) AS kept_assigned_tasks
FROM public.branches b
WHERE b.deleted_at IS NULL
ORDER BY b.name;

-- 4. Unchanged: region and national meetings (no audience).
SELECT m.scope, count(*) AS meetings
FROM public.meetings m WHERE m.scope <> 'branch' AND m.deleted_at IS NULL
GROUP BY m.scope ORDER BY m.scope;

-- 5. Before the migration: no core_team column, no audience column, no 'core_team_change' audit action, and
--    carry_over_agenda has two arguments (it gets a third, p_open_to_all, defaulting to false).
SELECT
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'core_team') AS has_core_team,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'meetings' AND column_name = 'audience') AS has_audience,
  'core_team_change' = ANY (enum_range(NULL::public.user_audit_action)::text[]) AS has_audit_action,
  (SELECT string_agg(pg_get_function_identity_arguments(p.oid), ' | ') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'carry_over_agenda') AS carry_over_agenda_args;
