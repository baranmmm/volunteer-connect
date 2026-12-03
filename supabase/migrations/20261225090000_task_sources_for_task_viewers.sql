-- A task's meeting and decision for everyone who can see the task (on top of 20261221090000 / 20261128090000).
-- Until now list_task_sources and get_task returned a task's meeting and decision only when the caller could open the
-- meeting (can_view_meeting: creator, invitee, manager of its scope, trustee of its branch). A volunteer who is not
-- invited saw every task of theirs under "Other tasks" in Group by Meeting, with no decision behind the task.
-- * list_task_sources: for every task (and @all group) the caller can see, its meeting's id, title and start, and its
--   decision's agenda item, text and meeting; nothing else of the meeting (no invitees, notes, files or links). Each
--   meeting and decision carries can_view (can_view_meeting), so the app links to the meeting only when it may be
--   opened. "Also in" (later meetings a decision was carried into) still lists only meetings the caller can open.
--   Deleted meetings stay out.
-- * get_task: meeting_title and decision_text for anyone who can see the task (deleted meetings left out), plus
--   meeting_can_view.
-- Followers see no tasks (can_view_task / can_view_task_group refuse them), so nothing changes for them.
-- Additive: both functions replaced with the same signatures and grants; no table, policy or data change.

CREATE OR REPLACE FUNCTION public.list_task_sources() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH visible AS (
    SELECT t.decision_id, t.meeting_id, t.event_id FROM public.tasks t
    WHERE t.deleted_at IS NULL AND public.has_accepted_privacy_notice() AND public.can_view_task(t.id)
    UNION
    SELECT g.decision_id, g.meeting_id, g.event_id FROM public.task_groups g
    WHERE public.has_accepted_privacy_notice() AND public.can_view_task_group(g.id)
  ), ids AS (
    SELECT DISTINCT decision_id, meeting_id, event_id FROM visible
  )
  SELECT jsonb_build_object(
    'decisions', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', d.id, 'agenda_item_id', a.id, 'agenda_item', a.title, 'text', d.text,
               'meeting_id', m.id, 'meeting', m.title, 'starts_at', m.starts_at,
               'can_view', public.can_view_meeting(m.id),
               -- Later meetings the decision was carried into (its tasks show there too), for "Also in: …".
               'also_in', (SELECT coalesce(jsonb_agg(jsonb_build_object('meeting_id', lm.id, 'meeting', lm.title, 'starts_at', lm.starts_at)
                   ORDER BY lm.starts_at, lm.id), '[]'::jsonb)
                 FROM public.meeting_decisions ld JOIN public.meetings lm ON lm.id = ld.meeting_id
                 WHERE ld.id = ANY (public.decision_copies(d.id)) AND lm.deleted_at IS NULL AND public.can_view_meeting(lm.id)))
             ORDER BY m.starts_at, a.position, d.id)
      FROM public.meeting_decisions d
      JOIN public.meeting_agenda_items a ON a.id = d.agenda_item_id
      JOIN public.meetings m ON m.id = d.meeting_id
      WHERE d.id IN (SELECT decision_id FROM ids WHERE decision_id IS NOT NULL) AND m.deleted_at IS NULL), '[]'::jsonb),
    'meetings', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'starts_at', m.starts_at,
               'can_view', public.can_view_meeting(m.id)) ORDER BY m.starts_at, m.id)
      FROM public.meetings m
      WHERE m.id IN (SELECT meeting_id FROM ids WHERE meeting_id IS NOT NULL) AND m.deleted_at IS NULL), '[]'::jsonb),
    'events', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title,
               'start', CASE WHEN e.all_day THEN e.start_date::text ELSE e.start_at::text END) ORDER BY e.id)
      FROM public.events e
      WHERE e.id IN (SELECT event_id FROM ids WHERE event_id IS NOT NULL) AND public.can_view_event(e.id)), '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION public.get_task(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _t public.tasks;
BEGIN
  IF NOT public.has_accepted_privacy_notice() OR NOT public.can_view_task(p_id) THEN RETURN NULL; END IF;
  SELECT * INTO _t FROM public.tasks WHERE id = p_id;
  RETURN public.task_json(_t) || jsonb_build_object(
    'reminders', jsonb_build_object('before_days', to_jsonb(_t.remind_before_days), 'repeat_kind', _t.repeat_kind,
      'repeat_every_days', _t.repeat_every_days, 'repeat_start', _t.repeat_start, 'overdue_every_days', _t.overdue_every_days),
    'my_reminders_muted', (SELECT reminders_muted FROM public.task_assignees WHERE task_id = p_id AND user_id = auth.uid()),
    'my_reminders', (SELECT my_reminders FROM public.task_assignees WHERE task_id = p_id AND user_id = auth.uid()),
    'event_title', (SELECT title FROM public.events WHERE id = _t.event_id AND public.can_view_event(id)),
    -- The task's meeting and decision for anyone who can see the task; the link to the meeting only with can_view.
    'meeting_title', (SELECT title FROM public.meetings WHERE id = _t.meeting_id AND deleted_at IS NULL),
    'meeting_can_view', CASE WHEN _t.meeting_id IS NULL THEN NULL ELSE public.can_view_meeting(_t.meeting_id) END,
    'decision_text', (SELECT d.text FROM public.meeting_decisions d JOIN public.meetings m ON m.id = d.meeting_id
                      WHERE d.id = _t.decision_id AND m.deleted_at IS NULL));
END $$;

REVOKE ALL ON FUNCTION public.list_task_sources(), public.get_task(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_task_sources(), public.get_task(uuid) TO authenticated;
