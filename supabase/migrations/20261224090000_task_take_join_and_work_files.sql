-- Tasks and meetings: people take or join tasks themselves, files on tasks, uploads by meeting invitees, and deleted
-- task and meeting files in the Recycle Bin.
--
-- * Take / Join / Leave. On a task they can see, volunteers, trustees, Branch Managers, Regional Directors and National
--   Coordinators can take it (nobody assigned yet) or join it (others assigned) themselves: take_task. Not on "@all"
--   group tasks, done or archived tasks, or when the task already has 50 assignees. The task's creator and its other
--   assignees get a task_joined notice (always in the app; push and email follow each person's settings, like
--   task_assigned). They can leave a task they took or joined (leave_task); the creator and the scope's managers can
--   still remove anyone by editing the task.
-- * Assignment log. task_assignment_log records every assignment change: add/remove through the task form or the
--   create RPCs (task_set_assignees), and take/join/leave. Service role only (no client access).
-- * Task files. Private bucket task-files, same types and 25 MB limit as meeting files, at most 20 per task. Anyone
--   who can see the task and is a volunteer or above can attach files (trustees stay read only) (reserve a slot with add_task_file, then
--   upload to that path). list_task_files reads them; signed URLs come from Storage, whose policies follow task
--   visibility.
-- * Meeting files. Besides the meeting's editors (creator and the scope's managers), its invitees can now upload
--   (not trustees, who stay read only).
-- * Deleting files. The uploader can delete their own file; the task's or meeting's editors (creator and the scope's
--   managers) can delete any. A deleted file goes to the Recycle Bin (types task_file and meeting_file, listed under the
--   Tasks and Meetings filters) for 30 days; the managers of the scope restore it or delete it permanently (Storage
--   first, then the row; service-role purge_work_file). While deleted nobody can read it. A reserved slot whose upload
--   never arrived (no stored object) is removed at once. Clients can no longer delete meeting-files objects directly.
-- * Deleted tasks with files: like meetings, a permanent delete returns the stored paths (bucket task-files) for the
--   server to remove first (purge_task).
--
-- No existing row changes meaning: existing meeting files stay visible (deleted_at is NULL), existing assignments stay.

-- ---------------------------------------------------------------------------------------------------------------
-- Assignment log

CREATE TABLE public.task_assignment_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('add', 'remove', 'take', 'join', 'leave')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX task_assignment_log_task_idx ON public.task_assignment_log (task_id, created_at);
CREATE INDEX task_assignment_log_user_idx ON public.task_assignment_log (user_id);
CREATE INDEX task_assignment_log_actor_idx ON public.task_assignment_log (actor_id);
ALTER TABLE public.task_assignment_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.task_assignment_log FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.task_assignment_log TO service_role;

-- As before, plus a log row for every added and removed assignee.
CREATE OR REPLACE FUNCTION public.task_set_assignees(_t public.tasks, _ids uuid[]) RETURNS uuid[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _new uuid[]; _u uuid;
BEGIN
  _ids := ARRAY(SELECT DISTINCT x FROM unnest(coalesce(_ids, '{}'::uuid[])) x WHERE x IS NOT NULL);
  IF cardinality(_ids) > 50 THEN RAISE EXCEPTION 'Too many assignees'; END IF;
  _new := ARRAY(SELECT x FROM unnest(_ids) x WHERE NOT EXISTS (SELECT 1 FROM public.task_assignees WHERE task_id = _t.id AND user_id = x));
  FOREACH _u IN ARRAY _new LOOP
    IF NOT public.task_assignee_ok(_t.scope, _t.branch_id, _t.region_id, _u) THEN RAISE EXCEPTION 'This person cannot be assigned'; END IF;
  END LOOP;
  WITH gone AS (DELETE FROM public.task_assignees WHERE task_id = _t.id AND NOT (user_id = ANY (_ids)) RETURNING user_id)
  INSERT INTO public.task_assignment_log (task_id, user_id, actor_id, action) SELECT _t.id, user_id, auth.uid(), 'remove' FROM gone;
  INSERT INTO public.task_assignees (task_id, user_id, assigned_by) SELECT _t.id, x, auth.uid() FROM unnest(_new) x;
  INSERT INTO public.task_assignment_log (task_id, user_id, actor_id, action) SELECT _t.id, x, auth.uid(), 'add' FROM unnest(_new) x;
  FOREACH _u IN ARRAY _new LOOP
    PERFORM public.notify(_u, 'task_assigned', 'task', _t.id, _t.title, '/tasks?task=' || _t.id,
      jsonb_build_object('due_date', _t.due_date));
  END LOOP;
  RETURN _new;
END $$;
REVOKE ALL ON FUNCTION public.task_set_assignees(public.tasks, uuid[]) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Take / Join / Leave

-- 'take' when nobody is assigned yet, 'join' when others are, NULL when the caller cannot do either.
CREATE FUNCTION public.task_self_assign_mode(_task uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id) THEN 'join' ELSE 'take' END
  FROM public.tasks t
  WHERE t.id = _task AND t.deleted_at IS NULL AND t.group_id IS NULL AND t.status <> 'done' AND t.archived_at IS NULL
    AND public.can_view_task(t.id)
    AND public.has_any_role(auth.uid(),
      ARRAY['volunteer', 'trustee', 'branch_manager', 'regional_director', 'national_coordinator']::public.app_role[])
    AND NOT EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id AND a.user_id = auth.uid())
    AND (SELECT count(*) FROM public.task_assignees a WHERE a.task_id = t.id) < 50
$$;
REVOKE ALL ON FUNCTION public.task_self_assign_mode(uuid) FROM PUBLIC, anon, authenticated;

-- True when the caller took or joined the task themselves (not their own task, not an "@all" group task).
CREATE FUNCTION public.can_leave_task(_task uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.can_view_task(_task) AND EXISTS (SELECT 1 FROM public.tasks t JOIN public.task_assignees a ON a.task_id = t.id
    WHERE t.id = _task AND t.deleted_at IS NULL AND t.group_id IS NULL AND t.created_by IS DISTINCT FROM auth.uid()
      AND a.user_id = auth.uid() AND a.assigned_by = auth.uid())
$$;
REVOKE ALL ON FUNCTION public.can_leave_task(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_leave_task(uuid) TO authenticated;

-- Takes (nobody assigned) or joins (others assigned) a task. Returns 'take' or 'join'.
CREATE FUNCTION public.take_task(p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _t public.tasks; _mode text; _who text; _u uuid;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM public.work_actor();
  _t := public.task_locked(p_id);
  _mode := public.task_self_assign_mode(p_id);
  IF _mode IS NULL THEN RAISE EXCEPTION 'You cannot take this task'; END IF;
  INSERT INTO public.task_assignees (task_id, user_id, assigned_by) VALUES (p_id, auth.uid(), auth.uid());
  INSERT INTO public.task_assignment_log (task_id, user_id, actor_id, action) VALUES (p_id, auth.uid(), auth.uid(), _mode);
  SELECT full_name INTO _who FROM public.profiles WHERE id = auth.uid();
  FOR _u IN
    SELECT DISTINCT x FROM (SELECT _t.created_by AS x UNION SELECT a.user_id FROM public.task_assignees a WHERE a.task_id = p_id) s
    WHERE x IS NOT NULL AND x <> auth.uid()
  LOOP
    IF public.task_viewer(p_id, _u) THEN
      PERFORM public.notify(_u, 'task_joined', 'task', p_id, _t.title, '/tasks?task=' || p_id,
        jsonb_build_object('action', _mode, 'who', coalesce(_who, '')));
    END IF;
  END LOOP;
  RETURN _mode;
END $$;
REVOKE ALL ON FUNCTION public.take_task(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.take_task(uuid) TO authenticated;

-- Leaves a task the caller took or joined themselves.
CREATE FUNCTION public.leave_task(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM public.work_actor();
  PERFORM public.task_locked(p_id);
  IF NOT public.can_leave_task(p_id) THEN RAISE EXCEPTION 'You cannot leave this task'; END IF;
  DELETE FROM public.task_assignees WHERE task_id = p_id AND user_id = auth.uid();
  INSERT INTO public.task_assignment_log (task_id, user_id, actor_id, action) VALUES (p_id, auth.uid(), auth.uid(), 'leave');
END $$;
REVOKE ALL ON FUNCTION public.leave_task(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_task(uuid) TO authenticated;

-- task_joined: like task_assigned (always in the app; push and email by the person's settings).
CREATE OR REPLACE FUNCTION public.notification_type(_kind text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN _kind IN ('task_assigned', 'task_group_created', 'task_joined') THEN 'task_assigned'
    WHEN _kind = 'task_note_mention' THEN 'mention'
    WHEN _kind IN ('review_waiting', 'task_request_received', 'meeting_request_received', 'member_joined') THEN 'review'
    WHEN _kind = 'task_status_changed' THEN 'task_status'
    WHEN _kind = 'task_note_added' THEN 'task_note'
    WHEN _kind = 'task_reminder' THEN 'task_reminder'
    WHEN _kind LIKE 'meeting\_%' ESCAPE '\' AND _kind NOT LIKE 'meeting\_request\_%' ESCAPE '\' THEN 'meeting'
    WHEN _kind IN ('task_request_accepted', 'task_request_declined', 'meeting_request_approved', 'meeting_request_declined',
      'volunteer_application_approved', 'volunteer_application_declined',
      'media_upload_approved', 'media_upload_declined', 'media_download_approved', 'media_download_declined',
      'role_changed') THEN 'request_decided'
    WHEN _kind = 'media_photo_nudge' THEN 'media'
    ELSE 'other' END
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Task files

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('task-files', 'task-files', false, 26214400, ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
ON CONFLICT (id) DO NOTHING;

CREATE TABLE public.task_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('image', 'pdf', 'document')),
  storage_path text NOT NULL UNIQUE,
  original_name text NOT NULL CHECK (char_length(btrim(original_name)) BETWEEN 1 AND 255),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  deleted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  purge_requested_at timestamptz
);
CREATE INDEX task_files_task_idx ON public.task_files (task_id, created_at);
CREATE INDEX task_files_created_by_idx ON public.task_files (created_by);
CREATE INDEX task_files_deleted_by_idx ON public.task_files (deleted_by);
CREATE INDEX task_files_deleted_idx ON public.task_files (deleted_at) WHERE deleted_at IS NOT NULL;
ALTER TABLE public.task_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.task_files FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.task_files TO authenticated;
GRANT ALL ON public.task_files TO service_role;
CREATE POLICY task_files_read ON public.task_files FOR SELECT TO authenticated
  USING (deleted_at IS NULL AND public.can_view_task(task_id));

ALTER TABLE public.tasks ADD COLUMN purge_requested_at timestamptz;

-- Who may attach files: everyone who can see the task and is a volunteer or above. Trustees stay read only
-- (docs/roles.md): they read the files but attach none.
CREATE FUNCTION public.can_add_task_file(_task uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.can_view_task(_task) AND NOT public.is_trustee(auth.uid()) AND public.has_any_role(auth.uid(),
    ARRAY['volunteer', 'branch_manager', 'regional_director', 'national_coordinator']::public.app_role[])
$$;
REVOKE ALL ON FUNCTION public.can_add_task_file(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_add_task_file(uuid) TO authenticated;

-- Who may delete a file: its uploader, or the task's editors (creator and the scope's managers).
CREATE FUNCTION public.can_delete_task_file(_f public.task_files) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _f.deleted_at IS NULL AND public.can_view_task(_f.task_id)
    AND (_f.created_by = auth.uid() OR public.can_edit_task(_f.task_id))
$$;
REVOKE ALL ON FUNCTION public.can_delete_task_file(public.task_files) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.can_read_task_file(_path text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.task_files f WHERE f.storage_path = _path AND f.deleted_at IS NULL
    AND public.can_view_task(f.task_id))
$$;
CREATE FUNCTION public.can_upload_task_file(_path text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.task_files f WHERE f.storage_path = _path AND f.deleted_at IS NULL
    AND f.created_by = auth.uid() AND public.can_add_task_file(f.task_id))
$$;
REVOKE ALL ON FUNCTION public.can_read_task_file(text), public.can_upload_task_file(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_task_file(text), public.can_upload_task_file(text) TO authenticated;

-- Storage: read what you may see, upload only to your own reserved slot. No delete policy: deleted files go to the
-- Recycle Bin and the server removes them with the service role.
CREATE POLICY task_files_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'task-files' AND public.can_read_task_file(name));
CREATE POLICY task_files_upload ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'task-files' AND public.can_upload_task_file(name)
    AND lower(storage.extension(name)) IN ('pdf', 'jpg', 'png', 'webp', 'docx', 'pptx', 'xlsx'));

-- Reserves a file slot (at most 20 files per task). Returns the new row's id and storage path.
CREATE FUNCTION public.add_task_file(p_task uuid, p_extension text, p_original_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _ext text := lower(btrim(coalesce(p_extension, ''))); _kind text; _id uuid := gen_random_uuid(); _path text;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM public.work_actor();
  PERFORM public.task_locked(p_task);
  IF NOT public.can_add_task_file(p_task) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF _ext = 'jpeg' THEN _ext := 'jpg'; END IF;
  _kind := CASE WHEN _ext IN ('jpg', 'png', 'webp') THEN 'image' WHEN _ext = 'pdf' THEN 'pdf'
                WHEN _ext IN ('docx', 'pptx', 'xlsx') THEN 'document' END;
  IF _kind IS NULL THEN RAISE EXCEPTION 'File type is not allowed'; END IF;
  IF (SELECT count(*) FROM public.task_files WHERE task_id = p_task AND deleted_at IS NULL) >= 20 THEN
    RAISE EXCEPTION 'Too many files';
  END IF;
  _path := p_task || '/' || _id || '.' || _ext;
  INSERT INTO public.task_files (id, task_id, kind, storage_path, original_name, created_by)
  VALUES (_id, p_task, _kind, _path, left(coalesce(nullif(btrim(p_original_name), ''), 'file.' || _ext), 255), auth.uid());
  RETURN jsonb_build_object('id', _id, 'storage_path', _path);
END $$;
REVOKE ALL ON FUNCTION public.add_task_file(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_task_file(uuid, text, text) TO authenticated;

-- Deletes a file: to the Recycle Bin when it is stored, at once when its upload never arrived.
CREATE FUNCTION public.delete_task_file(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _f public.task_files; _t public.tasks;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM public.work_actor();
  SELECT * INTO _f FROM public.task_files WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR _f.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  _t := public.task_locked(_f.task_id);
  IF NOT public.can_delete_task_file(_f) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'task-files' AND name = _f.storage_path) THEN
    DELETE FROM public.task_files WHERE id = p_id;
    RETURN;
  END IF;
  UPDATE public.task_files SET deleted_at = now(), deleted_by = auth.uid() WHERE id = p_id;
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
  VALUES (auth.uid(), 'task_file', p_id, 'delete', _t.branch_id, _t.region_id);
END $$;
REVOKE ALL ON FUNCTION public.delete_task_file(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_task_file(uuid) TO authenticated;

-- The task's files (oldest first), each with its uploader and whether the caller may delete it.
CREATE FUNCTION public.list_task_files(p_task uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN NOT public.has_accepted_privacy_notice() OR NOT public.can_view_task(p_task) THEN '[]'::jsonb ELSE
    (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'storage_path', f.storage_path,
        'original_name', f.original_name, 'created_at', f.created_at, 'created_by', f.created_by,
        'created_by_name', (SELECT full_name FROM public.profiles WHERE id = f.created_by AND deleted_at IS NULL),
        'can_delete', public.can_delete_task_file(f)) ORDER BY f.created_at, f.id), '[]'::jsonb)
     FROM public.task_files f WHERE f.task_id = p_task AND f.deleted_at IS NULL) END
$$;
REVOKE ALL ON FUNCTION public.list_task_files(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_task_files(uuid) TO authenticated;

-- As before, plus: self_assign ('take' / 'join' / null), can_leave, file_count and can_add_file.
CREATE OR REPLACE FUNCTION public.task_json(_t public.tasks) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', _t.id, 'scope', _t.scope, 'branch_id', _t.branch_id, 'region_id', _t.region_id,
    'branch', (SELECT name FROM public.branches WHERE id = _t.branch_id), 'region', (SELECT name FROM public.regions WHERE id = _t.region_id),
    'title', _t.title, 'description', _t.description, 'status', _t.status, 'priority', _t.priority, 'due_date', _t.due_date,
    'self_task', _t.self_task, 'created_by', _t.created_by,
    'created_by_name', (SELECT full_name FROM public.profiles WHERE id = _t.created_by AND deleted_at IS NULL),
    'event_id', _t.event_id, 'meeting_id', _t.meeting_id, 'decision_id', _t.decision_id, 'created_at', _t.created_at,
    'archived_at', _t.archived_at, 'group_id', _t.group_id,
    'note_count', (SELECT count(*) FROM public.task_notes WHERE task_id = _t.id),
    'file_count', (SELECT count(*) FROM public.task_files WHERE task_id = _t.id AND deleted_at IS NULL),
    'assignees', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name) ORDER BY p.full_name, p.id), '[]'::jsonb)
      FROM public.task_assignees a JOIN public.profiles p ON p.id = a.user_id WHERE a.task_id = _t.id AND p.deleted_at IS NULL),
    'mine', EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = _t.id AND a.user_id = auth.uid()),
    'can_edit', public.can_edit_task(_t.id), 'can_set_status', public.can_set_task_status(_t.id),
    'can_archive', public.can_archive_task(_t.id), 'can_add_note', public.can_add_task_note(_t.id),
    'self_assign', public.task_self_assign_mode(_t.id), 'can_leave', public.can_leave_task(_t.id),
    'can_add_file', public.can_add_task_file(_t.id))
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Meeting files: uploads by invitees, deletion to the Recycle Bin

ALTER TABLE public.meeting_files
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN purge_requested_at timestamptz;
CREATE INDEX meeting_files_deleted_by_idx ON public.meeting_files (deleted_by);
CREATE INDEX meeting_files_deleted_idx ON public.meeting_files (deleted_at) WHERE deleted_at IS NOT NULL;

DROP POLICY meeting_files_read ON public.meeting_files;
CREATE POLICY meeting_files_read ON public.meeting_files FOR SELECT TO authenticated
  USING (deleted_at IS NULL AND public.can_view_meeting(meeting_id));

-- Who may upload: the meeting's editors (creator and the scope's managers) and its invitees (volunteers and up;
-- trustees stay read only).
CREATE FUNCTION public.can_upload_meeting_file(_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.can_edit_meeting(_meeting) OR (public.can_view_meeting(_meeting) AND NOT public.is_trustee(auth.uid())
    AND EXISTS (SELECT 1 FROM public.meeting_invitees i WHERE i.meeting_id = _meeting AND i.user_id = auth.uid()))
$$;
REVOKE ALL ON FUNCTION public.can_upload_meeting_file(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_upload_meeting_file(uuid) TO authenticated;

-- Who may delete a file: its uploader, or the meeting's editors.
CREATE FUNCTION public.can_delete_meeting_file(_f public.meeting_files) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _f.deleted_at IS NULL AND public.can_view_meeting(_f.meeting_id)
    AND (_f.created_by = auth.uid() OR public.can_edit_meeting(_f.meeting_id))
$$;
REVOKE ALL ON FUNCTION public.can_delete_meeting_file(public.meeting_files) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.can_read_meeting_file(_path text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.meeting_files f WHERE f.storage_path = _path AND f.deleted_at IS NULL
    AND public.can_view_meeting(f.meeting_id))
$$;
-- Upload to a reserved slot: the meeting's editors, or the slot's own uploader while they may still upload.
CREATE OR REPLACE FUNCTION public.can_write_meeting_file(_path text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.meeting_files f WHERE f.storage_path = _path AND f.deleted_at IS NULL
    AND (public.can_edit_meeting(f.meeting_id) OR (f.created_by = auth.uid() AND public.can_upload_meeting_file(f.meeting_id))))
$$;
-- Deleted files go to the Recycle Bin; only the server (service role) removes stored objects.
DROP POLICY meeting_files_delete ON storage.objects;

CREATE OR REPLACE FUNCTION public.add_meeting_file(p_meeting uuid, p_extension text, p_original_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _ext text := lower(btrim(coalesce(p_extension, ''))); _kind text; _id uuid := gen_random_uuid(); _path text;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM public.work_actor();
  PERFORM public.meeting_locked(p_meeting);
  IF NOT public.can_upload_meeting_file(p_meeting) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF _ext = 'jpeg' THEN _ext := 'jpg'; END IF;
  _kind := CASE WHEN _ext IN ('jpg', 'png', 'webp') THEN 'image' WHEN _ext = 'pdf' THEN 'pdf'
                WHEN _ext IN ('docx', 'pptx', 'xlsx') THEN 'document' END;
  IF _kind IS NULL THEN RAISE EXCEPTION 'File type is not allowed'; END IF;
  IF (SELECT count(*) FROM public.meeting_files WHERE meeting_id = p_meeting AND deleted_at IS NULL) >= 20 THEN
    RAISE EXCEPTION 'Too many files';
  END IF;
  _path := p_meeting || '/' || _id || '.' || _ext;
  INSERT INTO public.meeting_files (id, meeting_id, kind, storage_path, original_name, created_by)
  VALUES (_id, p_meeting, _kind, _path, left(coalesce(nullif(btrim(p_original_name), ''), 'file.' || _ext), 255), auth.uid());
  RETURN jsonb_build_object('id', _id, 'storage_path', _path);
END $$;

-- Deletes a file: to the Recycle Bin when it is stored, at once when its upload never arrived.
CREATE OR REPLACE FUNCTION public.delete_meeting_file(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _f public.meeting_files; _m public.meetings;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM public.work_actor();
  SELECT * INTO _f FROM public.meeting_files WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR _f.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  _m := public.meeting_locked(_f.meeting_id);
  IF NOT public.can_delete_meeting_file(_f) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'meeting-files' AND name = _f.storage_path) THEN
    DELETE FROM public.meeting_files WHERE id = p_id;
    RETURN;
  END IF;
  UPDATE public.meeting_files SET deleted_at = now(), deleted_by = auth.uid() WHERE id = p_id;
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
  VALUES (auth.uid(), 'meeting_file', p_id, 'delete', _m.branch_id, _m.region_id);
END $$;

-- As before (20261222090000), plus: deleted files are left out, each file has its uploader and can_delete, and the
-- meeting has can_upload_files.
CREATE OR REPLACE FUNCTION public.get_meeting(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _m public.meetings; _prev public.meetings; _s public.meeting_series;
BEGIN
  IF NOT public.has_accepted_privacy_notice() OR NOT public.can_view_meeting(p_id) THEN RETURN NULL; END IF;
  SELECT * INTO _m FROM public.meetings WHERE id = p_id;
  IF _m.series_id IS NOT NULL THEN
    SELECT * INTO _s FROM public.meeting_series WHERE id = _m.series_id;
    SELECT * INTO _prev FROM public.meetings WHERE series_id = _m.series_id AND deleted_at IS NULL AND starts_at < _m.starts_at
      ORDER BY starts_at DESC LIMIT 1;
  END IF;
  RETURN public.meeting_json(_m) || jsonb_build_object(
    'invitees', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name) ORDER BY p.full_name, p.id), '[]'::jsonb)
      FROM public.meeting_invitees i JOIN public.profiles p ON p.id = i.user_id WHERE i.meeting_id = p_id AND p.deleted_at IS NULL),
    'agenda', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'position', a.position, 'title', a.title, 'notes', a.notes,
        'resolved', a.resolved, 'standing', a.standing,
        'decisions', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'text', d.text, 'created_at', d.created_at,
            'tasks', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'status', t.status)
                          || CASE WHEN t.group_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('group_id', t.group_id) END
                        ORDER BY t.created_at), '[]'::jsonb)
                      FROM public.tasks t WHERE t.decision_id = ANY (public.decision_lineage(d.id)) AND t.deleted_at IS NULL
                        AND public.can_view_task(t.id)))
          ORDER BY d.created_at, d.id), '[]'::jsonb) FROM public.meeting_decisions d WHERE d.agenda_item_id = a.id))
      ORDER BY a.position, a.id), '[]'::jsonb) FROM public.meeting_agenda_items a WHERE a.meeting_id = p_id),
    'files', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'storage_path', f.storage_path,
        'original_name', f.original_name, 'created_at', f.created_at, 'created_by', f.created_by,
        'created_by_name', (SELECT full_name FROM public.profiles WHERE id = f.created_by AND deleted_at IS NULL),
        'can_delete', public.can_delete_meeting_file(f)) ORDER BY f.created_at, f.id), '[]'::jsonb)
      FROM public.meeting_files f WHERE f.meeting_id = p_id AND f.deleted_at IS NULL),
    'can_upload_files', public.can_upload_meeting_file(p_id),
    'series', CASE WHEN _s.id IS NULL THEN NULL ELSE jsonb_build_object('id', _s.id, 'freq', _s.freq, 'interval', _s.interval_count,
      'count', _s.occurrence_count, 'agenda_template', _s.agenda_template,
      'previous_id', (SELECT id FROM public.meetings WHERE series_id = _s.id AND deleted_at IS NULL AND starts_at < _m.starts_at
        AND public.can_view_meeting(id) ORDER BY starts_at DESC LIMIT 1),
      'next_id', (SELECT id FROM public.meetings WHERE series_id = _s.id AND deleted_at IS NULL AND starts_at > _m.starts_at
        AND public.can_view_meeting(id) ORDER BY starts_at LIMIT 1)) END,
    'from_last', CASE WHEN _prev.id IS NULL OR NOT public.can_view_meeting(_prev.id) THEN NULL ELSE jsonb_build_object(
      'meeting_id', _prev.id, 'title', _prev.title, 'starts_at', _prev.starts_at,
      'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'notes', a.notes) ORDER BY a.position, a.id), '[]'::jsonb)
        FROM public.meeting_agenda_items a WHERE a.meeting_id = _prev.id AND NOT a.resolved
          AND NOT EXISTS (SELECT 1 FROM public.meeting_agenda_items c WHERE c.carried_from = a.id)),
      'tasks', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'status', t.status, 'due_date', t.due_date,
          'assignees', (SELECT coalesce(jsonb_agg(p.full_name ORDER BY p.full_name), '[]'::jsonb) FROM public.task_assignees x
            JOIN public.profiles p ON p.id = x.user_id WHERE x.task_id = t.id AND p.deleted_at IS NULL))
          ORDER BY t.due_date NULLS LAST, t.created_at, t.id), '[]'::jsonb)
        FROM public.tasks t WHERE t.meeting_id = _prev.id AND t.deleted_at IS NULL AND t.status <> 'done' AND public.can_view_task(t.id))) END);
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Recycle Bin: task_file and meeting_file items; deleted tasks with stored files

ALTER TABLE public.recycle_bin_audit_log DROP CONSTRAINT recycle_bin_audit_log_item_type_check;
ALTER TABLE public.recycle_bin_audit_log ADD CONSTRAINT recycle_bin_audit_log_item_type_check
  CHECK (item_type IN ('event', 'user', 'series', 'event_request', 'volunteer_application', 'branch', 'region', 'task',
    'meeting', 'task_file', 'meeting_file'));

-- As before, plus task_file and meeting_file rows (title: "<file name> · <task or meeting title>"), listed with the
-- Tasks and Meetings filters. Files of a deleted task or meeting are not listed (the task or meeting itself is).
CREATE OR REPLACE FUNCTION public.list_recycle_bin(_type text DEFAULT 'all', _search text DEFAULT '', _offset integer DEFAULT 0)
RETURNS TABLE(id uuid, type text, title text, role text, branch text, region text, deleted_by_name text, deleted_at timestamptz,
  days_left integer, can_restore boolean, self_requested boolean, event_count integer, total_count bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_nc() OR EXISTS (SELECT 1 FROM profiles p JOIN user_roles r ON r.user_id = p.id WHERE p.id = auth.uid() AND p.status = 'active'
      AND p.deleted_at IS NULL AND r.role IN ('branch_manager', 'regional_director'))) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF _type NOT IN ('all', 'event', 'user', 'series', 'event_request', 'volunteer_application', 'branch', 'region', 'task', 'meeting',
    'task_file', 'meeting_file') THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN QUERY WITH items AS (
    SELECT e.id, 'event'::text AS type, e.title, NULL::text AS role, b.name AS branch, r.name AS region, p.full_name AS deleted_by_name, e.deleted_at,
      greatest(0, ceil(extract(epoch FROM (e.deleted_at + interval '30 days' - now())) / 86400))::integer AS days_left,
      public.can_restore_event(e.id) AS can_restore, false AS self_requested, NULL::integer AS event_count
    FROM events e LEFT JOIN regions r ON r.id = e.region_id LEFT JOIN branches b ON b.id = e.branch_id LEFT JOIN profiles p ON p.id = e.deleted_by
    WHERE e.deleted_at IS NOT NULL AND NOT e.series_template AND NOT e.deleted_with_series AND public.can_manage_recycle_scope(auth.uid(), e.branch_id, e.region_id)
    UNION ALL
    SELECT s.id, 'series', s.title, NULL, b.name, r.name, p.full_name, s.deleted_at,
      greatest(0, ceil(extract(epoch FROM (s.deleted_at + interval '30 days' - now())) / 86400))::integer,
      s.deleted_at > now() - interval '30 days' AND NOT EXISTS (SELECT 1 FROM event_deletion_jobs j JOIN events x ON x.id = j.event_id
        WHERE (x.series_id = s.id OR x.id = s.media_event_id) AND j.operation NOT IN ('archive', 'restore')),
      false, (SELECT count(*) FROM events x WHERE x.series_id = s.id AND x.deleted_with_series)::integer
    FROM event_series s LEFT JOIN regions r ON r.id = s.region_id LEFT JOIN branches b ON b.id = s.branch_id LEFT JOIN profiles p ON p.id = s.deleted_by
    WHERE s.deleted_at IS NOT NULL AND public.can_manage_recycle_scope(auth.uid(), s.branch_id, s.region_id)
    UNION ALL
    SELECT u.id, 'user', u.full_name, (SELECT ur.role::text FROM user_roles ur WHERE ur.user_id = u.id ORDER BY CASE ur.role WHEN 'branch_manager' THEN 0 ELSE 1 END LIMIT 1), b.name, r.name, p.full_name, u.deleted_at,
      greatest(0, ceil(extract(epoch FROM (u.deleted_at + interval '30 days' - now())) / 86400))::integer,
      NOT st.self_requested AND st.operation IN ('deleted', 'restore') AND u.deleted_at > now() - interval '30 days', st.self_requested, NULL::integer
    FROM profiles u JOIN user_deletion_state st ON st.target_id = u.id JOIN branches b ON b.id = u.branch_id JOIN regions r ON r.id = b.region_id LEFT JOIN profiles p ON p.id = u.deleted_by
    WHERE u.deleted_at IS NOT NULL AND public.can_manage_deleted_user(auth.uid(), u.id)
    UNION ALL
    SELECT q.id, 'event_request', q.title, NULL, b.name, r.name, p.full_name, q.deleted_at,
      greatest(0, ceil(extract(epoch FROM (q.deleted_at + interval '30 days' - now())) / 86400))::integer,
      q.deleted_at > now() - interval '30 days', false, NULL::integer
    FROM event_requests q JOIN regions r ON r.id = q.region_id LEFT JOIN branches b ON b.id = q.branch_id LEFT JOIN profiles p ON p.id = q.deleted_by
    WHERE q.deleted_at IS NOT NULL AND public.can_manage_recycle_scope(auth.uid(), q.branch_id, q.region_id)
    UNION ALL
    SELECT a.id, 'volunteer_application', coalesce(nullif(ap.full_name, ''), 'Former member'), NULL, b.name, r.name, p.full_name, a.deleted_at,
      greatest(0, ceil(extract(epoch FROM (a.deleted_at + interval '30 days' - now())) / 86400))::integer,
      a.deleted_at > now() - interval '30 days', false, NULL::integer
    FROM volunteer_applications a JOIN branches b ON b.id = a.branch_id JOIN regions r ON r.id = b.region_id
      LEFT JOIN profiles ap ON ap.id = a.user_id AND ap.deleted_at IS NULL LEFT JOIN profiles p ON p.id = a.deleted_by
    WHERE a.deleted_at IS NOT NULL AND public.can_review_volunteer_application(a.branch_id)
    UNION ALL
    SELECT b.id, 'branch', b.name, NULL, b.name, r.name, p.full_name, b.deleted_at,
      greatest(0, ceil(extract(epoch FROM (b.deleted_at + interval '30 days' - now())) / 86400))::integer,
      b.deleted_at > now() - interval '30 days' AND r.deleted_at IS NULL, false, NULL::integer
    FROM branches b JOIN regions r ON r.id = b.region_id LEFT JOIN profiles p ON p.id = b.deleted_by
    WHERE b.deleted_at IS NOT NULL AND NOT b.deleted_with_region AND public.is_nc()
    UNION ALL
    SELECT r.id, 'region', r.name, NULL, NULL, r.name, p.full_name, r.deleted_at,
      greatest(0, ceil(extract(epoch FROM (r.deleted_at + interval '30 days' - now())) / 86400))::integer,
      r.deleted_at > now() - interval '30 days', false, (SELECT count(*) FROM branches x WHERE x.region_id = r.id AND x.deleted_with_region)::integer
    FROM regions r LEFT JOIN profiles p ON p.id = r.deleted_by
    WHERE r.deleted_at IS NOT NULL AND public.is_nc()
    UNION ALL
    SELECT t.id, 'task', t.title, NULL, b.name, r.name, p.full_name, t.deleted_at,
      greatest(0, ceil(extract(epoch FROM (t.deleted_at + interval '30 days' - now())) / 86400))::integer,
      t.deleted_at > now() - interval '30 days' AND t.purge_requested_at IS NULL, false, NULL::integer
    FROM tasks t LEFT JOIN regions r ON r.id = t.region_id LEFT JOIN branches b ON b.id = t.branch_id LEFT JOIN profiles p ON p.id = t.deleted_by
    WHERE t.deleted_at IS NOT NULL AND public.can_manage_recycle_scope(auth.uid(), t.branch_id, t.region_id)
    UNION ALL
    SELECT m.id, 'meeting', m.title, NULL, b.name, r.name, p.full_name, m.deleted_at,
      greatest(0, ceil(extract(epoch FROM (m.deleted_at + interval '30 days' - now())) / 86400))::integer,
      m.deleted_at > now() - interval '30 days' AND m.purge_requested_at IS NULL, false, NULL::integer
    FROM meetings m LEFT JOIN regions r ON r.id = m.region_id LEFT JOIN branches b ON b.id = m.branch_id LEFT JOIN profiles p ON p.id = m.deleted_by
    WHERE m.deleted_at IS NOT NULL AND public.can_manage_recycle_scope(auth.uid(), m.branch_id, m.region_id)
    UNION ALL
    SELECT f.id, 'task_file', f.original_name || ' · ' || t.title, NULL, b.name, r.name, p.full_name, f.deleted_at,
      greatest(0, ceil(extract(epoch FROM (f.deleted_at + interval '30 days' - now())) / 86400))::integer,
      f.deleted_at > now() - interval '30 days' AND f.purge_requested_at IS NULL, false, NULL::integer
    FROM task_files f JOIN tasks t ON t.id = f.task_id LEFT JOIN regions r ON r.id = t.region_id LEFT JOIN branches b ON b.id = t.branch_id
      LEFT JOIN profiles p ON p.id = f.deleted_by
    WHERE f.deleted_at IS NOT NULL AND t.deleted_at IS NULL AND public.can_manage_recycle_scope(auth.uid(), t.branch_id, t.region_id)
    UNION ALL
    SELECT f.id, 'meeting_file', f.original_name || ' · ' || m.title, NULL, b.name, r.name, p.full_name, f.deleted_at,
      greatest(0, ceil(extract(epoch FROM (f.deleted_at + interval '30 days' - now())) / 86400))::integer,
      f.deleted_at > now() - interval '30 days' AND f.purge_requested_at IS NULL, false, NULL::integer
    FROM meeting_files f JOIN meetings m ON m.id = f.meeting_id LEFT JOIN regions r ON r.id = m.region_id LEFT JOIN branches b ON b.id = m.branch_id
      LEFT JOIN profiles p ON p.id = f.deleted_by
    WHERE f.deleted_at IS NOT NULL AND m.deleted_at IS NULL AND public.can_manage_recycle_scope(auth.uid(), m.branch_id, m.region_id)
  ) SELECT i.id, i.type, i.title, i.role, i.branch, i.region, i.deleted_by_name, i.deleted_at, i.days_left, i.can_restore, i.self_requested, i.event_count, count(*) OVER ()
    FROM items i
    WHERE (_type = 'all' OR i.type = _type OR (_type = 'event' AND i.type = 'series')
        OR (_type = 'task' AND i.type = 'task_file') OR (_type = 'meeting' AND i.type = 'meeting_file'))
      AND (coalesce(_search, '') = '' OR position(lower(left(_search, 200)) IN lower(i.title)) > 0)
    ORDER BY i.deleted_at DESC, i.id LIMIT 50 OFFSET greatest(0, least(_offset, 1000000));
END $$;

-- Restores a deleted task or meeting file while its task or meeting exists (not deleted).
CREATE FUNCTION public.restore_work_file(_type text, _id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _deleted timestamptz; _purging timestamptz; _parent_deleted timestamptz; _branch uuid; _region uuid; _ok boolean;
BEGIN
  IF _type = 'task_file' THEN
    SELECT f.deleted_at, f.purge_requested_at, t.deleted_at, t.branch_id, t.region_id
      INTO _deleted, _purging, _parent_deleted, _branch, _region
      FROM public.task_files f JOIN public.tasks t ON t.id = f.task_id WHERE f.id = _id FOR UPDATE OF f;
    _ok := FOUND;
  ELSIF _type = 'meeting_file' THEN
    SELECT f.deleted_at, f.purge_requested_at, m.deleted_at, m.branch_id, m.region_id
      INTO _deleted, _purging, _parent_deleted, _branch, _region
      FROM public.meeting_files f JOIN public.meetings m ON m.id = f.meeting_id WHERE f.id = _id FOR UPDATE OF f;
    _ok := FOUND;
  ELSE RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT _ok OR _deleted IS NULL OR _deleted <= now() - interval '30 days' OR _purging IS NOT NULL OR _parent_deleted IS NOT NULL
    OR NOT public.can_manage_recycle_scope(auth.uid(), _branch, _region) THEN
    RAISE EXCEPTION 'Item cannot be restored';
  END IF;
  IF _type = 'task_file' THEN UPDATE public.task_files SET deleted_at = NULL, deleted_by = NULL WHERE id = _id;
  ELSE UPDATE public.meeting_files SET deleted_at = NULL, deleted_by = NULL WHERE id = _id; END IF;
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
  VALUES (auth.uid(), _type, _id, 'restore', _branch, _region);
  RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', false);
END $$;
REVOKE ALL ON FUNCTION public.restore_work_file(text, uuid) FROM PUBLIC, anon, authenticated;

-- Permanent delete of a deleted file by a manager of its scope: the row goes at once when nothing is stored; otherwise
-- the purge is marked and the stored path returned (Storage first: the server then calls purge_work_file).
CREATE FUNCTION public.purge_work_file_item(_type text, _id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _deleted timestamptz; _path text; _branch uuid; _region uuid; _ok boolean; _bucket text;
BEGIN
  IF _type = 'task_file' THEN
    SELECT f.deleted_at, f.storage_path, t.branch_id, t.region_id INTO _deleted, _path, _branch, _region
      FROM public.task_files f JOIN public.tasks t ON t.id = f.task_id WHERE f.id = _id FOR UPDATE OF f;
    _ok := FOUND; _bucket := 'task-files';
  ELSIF _type = 'meeting_file' THEN
    SELECT f.deleted_at, f.storage_path, m.branch_id, m.region_id INTO _deleted, _path, _branch, _region
      FROM public.meeting_files f JOIN public.meetings m ON m.id = f.meeting_id WHERE f.id = _id FOR UPDATE OF f;
    _ok := FOUND; _bucket := 'meeting-files';
  ELSE RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT _ok OR _deleted IS NULL OR NOT public.can_manage_recycle_scope(auth.uid(), _branch, _region) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
  VALUES (auth.uid(), _type, _id, 'permanent_delete', _branch, _region);
  IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = _bucket AND name = _path) THEN
    IF _type = 'task_file' THEN UPDATE public.task_files SET purge_requested_at = now() WHERE id = _id;
    ELSE UPDATE public.meeting_files SET purge_requested_at = now() WHERE id = _id; END IF;
    RETURN jsonb_build_object('paths', jsonb_build_array(_path), 'deleted', false, 'bucket', _bucket);
  END IF;
  IF _type = 'task_file' THEN DELETE FROM public.task_files WHERE id = _id; ELSE DELETE FROM public.meeting_files WHERE id = _id; END IF;
  RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', true);
END $$;
REVOKE ALL ON FUNCTION public.purge_work_file_item(text, uuid) FROM PUBLIC, anon, authenticated;

-- Service role: finishes a file purge (requested, or past its 30 days). Without _finalize it returns the stored path;
-- with _finalize it deletes the row once nothing is stored any more.
CREATE FUNCTION public.purge_work_file(_type text, _id uuid, _finalize boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _deleted timestamptz; _purging timestamptz; _path text; _branch uuid; _region uuid; _ok boolean; _bucket text; _paths jsonb;
BEGIN
  IF _type = 'task_file' THEN
    SELECT f.deleted_at, f.purge_requested_at, f.storage_path, t.branch_id, t.region_id INTO _deleted, _purging, _path, _branch, _region
      FROM public.task_files f JOIN public.tasks t ON t.id = f.task_id WHERE f.id = _id FOR UPDATE OF f;
    _ok := FOUND; _bucket := 'task-files';
  ELSIF _type = 'meeting_file' THEN
    SELECT f.deleted_at, f.purge_requested_at, f.storage_path, m.branch_id, m.region_id INTO _deleted, _purging, _path, _branch, _region
      FROM public.meeting_files f JOIN public.meetings m ON m.id = f.meeting_id WHERE f.id = _id FOR UPDATE OF f;
    _ok := FOUND; _bucket := 'meeting-files';
  ELSE RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT _ok THEN RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', true); END IF;
  IF _deleted IS NULL OR (_purging IS NULL AND _deleted >= now() - interval '30 days') THEN RAISE EXCEPTION 'Item cannot be purged'; END IF;
  SELECT coalesce(jsonb_agg(o.name), '[]'::jsonb) INTO _paths FROM storage.objects o WHERE o.bucket_id = _bucket AND o.name = _path;
  IF NOT _finalize THEN RETURN jsonb_build_object('paths', _paths, 'deleted', false, 'bucket', _bucket); END IF;
  IF _paths <> '[]'::jsonb THEN RAISE EXCEPTION 'Stored file still exists'; END IF;
  IF _type = 'task_file' THEN DELETE FROM public.task_files WHERE id = _id; ELSE DELETE FROM public.meeting_files WHERE id = _id; END IF;
  IF _purging IS NULL THEN
    INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
    VALUES (NULL, _type, _id, 'permanent_delete', _branch, _region);
  END IF;
  RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', true);
END $$;
REVOKE ALL ON FUNCTION public.purge_work_file(text, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_work_file(text, uuid, boolean) TO service_role;

-- Service role: finishes the purge of a deleted task (requested, or past its 30 days): returns its stored files first;
-- with _finalize deletes the row once no file is left.
CREATE FUNCTION public.purge_task(_id uuid, _finalize boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _t public.tasks; _paths jsonb;
BEGIN
  SELECT * INTO _t FROM public.tasks WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', true); END IF;
  IF _t.deleted_at IS NULL OR (_t.purge_requested_at IS NULL AND _t.deleted_at >= now() - interval '30 days') THEN
    RAISE EXCEPTION 'Item cannot be purged';
  END IF;
  SELECT coalesce(jsonb_agg(o.name ORDER BY o.name), '[]'::jsonb) INTO _paths FROM storage.objects o
    WHERE o.bucket_id = 'task-files' AND o.name LIKE _id::text || '/%';
  IF NOT _finalize THEN RETURN jsonb_build_object('paths', _paths, 'deleted', false, 'bucket', 'task-files'); END IF;
  IF _paths <> '[]'::jsonb THEN RAISE EXCEPTION 'Task files still exist'; END IF;
  DELETE FROM public.tasks WHERE id = _id;
  IF _t.purge_requested_at IS NULL THEN
    INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
    VALUES (NULL, 'task', _id, 'permanent_delete', _t.branch_id, _t.region_id);
  END IF;
  RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', true);
END $$;
REVOKE ALL ON FUNCTION public.purge_task(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_task(uuid, boolean) TO service_role;

-- As before, plus: a task restore is refused while its purge is running.
CREATE OR REPLACE FUNCTION public.restore_work_item(_type text, _id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid; _region uuid; _deleted timestamptz; _purging timestamptz;
BEGIN
  IF _type = 'task' THEN
    SELECT branch_id, region_id, deleted_at, purge_requested_at INTO _branch, _region, _deleted, _purging FROM public.tasks WHERE id = _id FOR UPDATE;
  ELSE
    SELECT branch_id, region_id, deleted_at, purge_requested_at INTO _branch, _region, _deleted, _purging FROM public.meetings WHERE id = _id FOR UPDATE;
  END IF;
  IF NOT FOUND OR _deleted IS NULL OR _deleted <= now() - interval '30 days' OR _purging IS NOT NULL
    OR NOT public.can_manage_recycle_scope(auth.uid(), _branch, _region) THEN
    RAISE EXCEPTION 'Item cannot be restored';
  END IF;
  IF _type = 'task' THEN UPDATE public.tasks SET deleted_at = NULL, deleted_by = NULL WHERE id = _id;
  ELSE UPDATE public.meetings SET deleted_at = NULL, deleted_by = NULL WHERE id = _id; END IF;
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id) VALUES (auth.uid(), _type, _id, 'restore', _branch, _region);
  RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', false);
END $$;

-- As before, plus: a task with stored files returns their paths (bucket task-files) and is marked for purge.
CREATE OR REPLACE FUNCTION public.purge_work_item(_type text, _id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid; _region uuid; _deleted timestamptz; _paths jsonb;
BEGIN
  IF _type = 'task' THEN
    SELECT branch_id, region_id, deleted_at INTO _branch, _region, _deleted FROM public.tasks WHERE id = _id FOR UPDATE;
  ELSE
    SELECT branch_id, region_id, deleted_at INTO _branch, _region, _deleted FROM public.meetings WHERE id = _id FOR UPDATE;
  END IF;
  IF NOT FOUND OR _deleted IS NULL OR NOT public.can_manage_recycle_scope(auth.uid(), _branch, _region) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id) VALUES (auth.uid(), _type, _id, 'permanent_delete', _branch, _region);
  IF _type = 'task' THEN
    SELECT coalesce(jsonb_agg(o.name ORDER BY o.name), '[]'::jsonb) INTO _paths FROM storage.objects o
      WHERE o.bucket_id = 'task-files' AND o.name LIKE _id::text || '/%';
    IF _paths <> '[]'::jsonb THEN
      UPDATE public.tasks SET purge_requested_at = now() WHERE id = _id;
      RETURN jsonb_build_object('paths', _paths, 'deleted', false, 'bucket', 'task-files');
    END IF;
    DELETE FROM public.tasks WHERE id = _id;
    RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', true);
  END IF;
  SELECT coalesce(jsonb_agg(o.name ORDER BY o.name), '[]'::jsonb) INTO _paths FROM storage.objects o
    WHERE o.bucket_id = 'meeting-files' AND o.name LIKE _id::text || '/%';
  IF _paths <> '[]'::jsonb THEN
    UPDATE public.meetings SET purge_requested_at = now() WHERE id = _id;
    RETURN jsonb_build_object('paths', _paths, 'deleted', false, 'bucket', 'meeting-files');
  END IF;
  DELETE FROM public.meetings WHERE id = _id;
  RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', true);
END $$;

-- As before, plus: tasks with stored files are left for purge_task (the nightly cleanup removes their files first),
-- and expired deleted files with nothing stored are removed (stored ones go through purge_work_file).
CREATE OR REPLACE FUNCTION public.purge_expired_work_items() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _n integer; _m integer; _f integer; _g integer;
BEGIN
  WITH gone AS (
    DELETE FROM public.tasks t WHERE t.deleted_at < now() - interval '30 days'
      AND NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'task-files' AND o.name LIKE t.id::text || '/%')
    RETURNING id, branch_id, region_id)
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
    SELECT NULL, 'task', id, 'permanent_delete', branch_id, region_id FROM gone;
  GET DIAGNOSTICS _n = ROW_COUNT;
  WITH gone AS (
    DELETE FROM public.meetings m WHERE m.deleted_at < now() - interval '30 days'
      AND NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'meeting-files' AND o.name LIKE m.id::text || '/%')
    RETURNING id, branch_id, region_id)
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
    SELECT NULL, 'meeting', id, 'permanent_delete', branch_id, region_id FROM gone;
  GET DIAGNOSTICS _m = ROW_COUNT;
  WITH gone AS (
    DELETE FROM public.task_files f USING public.tasks t WHERE t.id = f.task_id AND f.deleted_at < now() - interval '30 days'
      AND NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'task-files' AND o.name = f.storage_path)
    RETURNING f.id, t.branch_id, t.region_id)
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
    SELECT NULL, 'task_file', id, 'permanent_delete', branch_id, region_id FROM gone;
  GET DIAGNOSTICS _f = ROW_COUNT;
  WITH gone AS (
    DELETE FROM public.meeting_files f USING public.meetings m WHERE m.id = f.meeting_id AND f.deleted_at < now() - interval '30 days'
      AND NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'meeting-files' AND o.name = f.storage_path)
    RETURNING f.id, m.branch_id, m.region_id)
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
    SELECT NULL, 'meeting_file', id, 'permanent_delete', branch_id, region_id FROM gone;
  GET DIAGNOSTICS _g = ROW_COUNT;
  RETURN _n + _m + _f + _g;
END $$;

-- Dispatch: as before, plus task_file and meeting_file.
CREATE OR REPLACE FUNCTION public.restore_item(_type text, _id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _p public.profiles; _s public.user_deletion_state;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF _type = 'volunteer_application' THEN RETURN public.restore_volunteer_application(_id); END IF;
  IF _type IN ('task', 'meeting') THEN RETURN public.restore_work_item(_type, _id); END IF;
  IF _type IN ('task_file', 'meeting_file') THEN RETURN public.restore_work_file(_type, _id); END IF;
  IF _type IN ('branch', 'region') THEN RETURN public.restore_structure(_type, _id); END IF;
  IF _type = 'event' THEN RETURN public.restore_event(_id, false); END IF;
  IF _type = 'series' THEN RETURN public.restore_series(_id, false); END IF;
  IF _type = 'event_request' THEN RETURN public.restore_event_request(_id); END IF;
  IF _type <> 'user' THEN RAISE EXCEPTION 'Not allowed'; END IF;
  PERFORM id FROM profiles WHERE id = auth.uid() FOR UPDATE;
  SELECT * INTO _p FROM profiles WHERE id = _id FOR UPDATE;
  SELECT * INTO _s FROM user_deletion_state WHERE target_id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_deleted_user(auth.uid(), _id) OR _s.self_requested OR _p.deleted_at <= now() - interval '30 days' OR _s.operation NOT IN ('deleted', 'restore') THEN RAISE EXCEPTION 'Item cannot be restored'; END IF;
  UPDATE user_deletion_state SET operation = 'restore', operation_actor = auth.uid(), updated_at = now() WHERE target_id = _id;
  RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', false);
END $$;

CREATE OR REPLACE FUNCTION public.permanent_delete_item(_type text, _id uuid, _confirmation text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _paths jsonb; _s public.event_series; _ids jsonb; _q public.event_requests;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF _confirmation IS DISTINCT FROM 'DELETE' THEN RAISE EXCEPTION 'Permanent deletion confirmation required'; END IF;
  PERFORM id FROM profiles WHERE id = auth.uid() FOR UPDATE;
  IF _type = 'volunteer_application' THEN RETURN public.purge_volunteer_application_item(_id); END IF;
  IF _type IN ('task', 'meeting') THEN RETURN public.purge_work_item(_type, _id); END IF;
  IF _type IN ('task_file', 'meeting_file') THEN RETURN public.purge_work_file_item(_type, _id); END IF;
  IF _type IN ('branch', 'region') THEN PERFORM public.require_nc(); RETURN public.purge_structure_item(_type, _id); END IF;
  IF _type = 'user' THEN
    IF NOT public.can_manage_deleted_user(auth.uid(), _id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
    RETURN public.prepare_user_purge(_id, auth.uid());
  ELSIF _type = 'event_request' THEN
    SELECT * INTO _q FROM event_requests WHERE id = _id FOR UPDATE;
    IF NOT FOUND OR _q.deleted_at IS NULL OR NOT public.can_manage_recycle_scope(auth.uid(), _q.branch_id, _q.region_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
    INSERT INTO recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id) VALUES (auth.uid(), 'event_request', _id, 'permanent_delete', _q.branch_id, _q.region_id);
    SELECT coalesce(jsonb_agg(o.name ORDER BY o.name), '[]'::jsonb) INTO _paths FROM storage.objects o
      WHERE o.bucket_id = 'event-request-files' AND o.name LIKE _id::text || '/%';
    IF _paths <> '[]'::jsonb THEN
      UPDATE event_requests SET purge_requested_at = now() WHERE id = _id;
      RETURN jsonb_build_object('paths', _paths, 'deleted', false, 'bucket', 'event-request-files');
    END IF;
    DELETE FROM event_requests WHERE id = _id;
    RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', true);
  ELSIF _type = 'series' THEN
    SELECT * INTO _s FROM event_series WHERE id = _id FOR UPDATE;
    IF NOT FOUND OR _s.deleted_at IS NULL OR NOT public.can_manage_recycle_scope(auth.uid(), _s.branch_id, _s.region_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
    INSERT INTO event_deletion_jobs (event_id, operation, requested_by)
      SELECT x.id, 'manual_purge', auth.uid() FROM events x
      WHERE (x.series_id = _id AND x.deleted_with_series) OR (x.id = _s.media_event_id AND x.deleted_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM event_series o WHERE o.media_event_id = _s.media_event_id AND o.id <> _id))
    ON CONFLICT (event_id) DO UPDATE SET operation = 'manual_purge', requested_by = auth.uid();
    SELECT coalesce(jsonb_agg(j.event_id), '[]'::jsonb) INTO _ids FROM event_deletion_jobs j JOIN events x ON x.id = j.event_id
      WHERE j.operation = 'manual_purge' AND ((x.series_id = _id AND x.deleted_with_series) OR x.id = _s.media_event_id);
    INSERT INTO recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id) VALUES (auth.uid(), 'series', _id, 'permanent_delete', _s.branch_id, _s.region_id);
    RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', false, 'events', _ids);
  ELSIF _type <> 'event' THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO _e FROM events WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _e.deleted_at IS NULL OR _e.series_template OR _e.deleted_with_series OR NOT public.can_manage_recycle_scope(auth.uid(), _e.branch_id, _e.region_id)
     OR EXISTS (SELECT 1 FROM event_deletion_jobs WHERE event_id = _id AND operation NOT IN ('archive', 'manual_purge')) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  INSERT INTO event_deletion_jobs (event_id, operation, requested_by) VALUES (_id, 'manual_purge', auth.uid())
  ON CONFLICT (event_id) DO UPDATE SET operation = 'manual_purge', requested_by = auth.uid();
  SELECT coalesce(jsonb_agg(name ORDER BY name), '[]'::jsonb) INTO _paths FROM storage.objects WHERE bucket_id = 'event-media' AND (name LIKE _id::text || '/%' OR name LIKE 'deleted/' || _id::text || '/%');
  RETURN jsonb_build_object('paths', _paths, 'deleted', false);
END $$;
