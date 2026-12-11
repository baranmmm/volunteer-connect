-- Volunteers' task emails (follow-up to 20261229090000_volunteer_no_digest.sql, docs/notifications.md):
-- * someone taking or joining a volunteer's task (task_joined): emailed at once;
-- * a note on a volunteer's task (task_note_added): emailed at once, also for further notes while the "new notes"
--   notice is still unread (one email still waiting covers them: it is rendered at send time with the current count);
-- * status changes on tasks they created (task_status): no email, push on by default (a saved choice is kept);
-- * @mentions: at once (unchanged).
-- The per-type email switches and the stop links still apply. Other roles are unchanged.

CREATE OR REPLACE FUNCTION public.notification_email_mode_for(_user uuid, _kind text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN public.gets_daily_summary(_user) THEN public.notification_email_mode(_kind)
    WHEN _kind = 'task_reminder' THEN 'own'
    WHEN _kind IN ('task_assigned', 'task_group_created', 'task_joined', 'task_note_mention', 'task_note_added', 'review_waiting',
      'meeting_invited', 'meeting_changed', 'meeting_cancelled',
      'task_request_accepted', 'task_request_declined', 'meeting_request_approved', 'meeting_request_declined',
      'volunteer_application_approved', 'volunteer_application_declined',
      'media_upload_approved', 'media_upload_declined', 'media_download_approved', 'media_download_declined',
      'role_changed', 'core_team_changed',
      'contact_message_received', 'contact_message_reply', 'message_reported') THEN 'immediate'
    ELSE 'none' END
$$;

CREATE OR REPLACE FUNCTION public.notification_email_timing_for(_user uuid, _type text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN public.gets_daily_summary(_user) THEN public.notification_email_timing(_type)
    WHEN _type IN ('task_status', 'media', 'message') THEN 'none'
    ELSE 'immediate' END
$$;

-- Push per person: as in 20261228090000_messages.sql, and status changes are pushed by default to volunteers (they have
-- no email for them).
CREATE OR REPLACE FUNCTION public.notification_push_on(_user uuid, _type text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _type IN ('task_assigned', 'mention', 'review', 'task_status', 'task_note', 'task_reminder', 'meeting', 'request_decided',
      'media', 'message')
    AND coalesce((SELECT (p.types->_type->>'push')::boolean FROM public.notification_preferences p WHERE p.user_id = _user),
      CASE WHEN _type = 'task_status' AND NOT public.gets_daily_summary(_user) THEN true
        ELSE public.notification_push_default(_type) END)
$$;

-- The "new notes" notice (as in 20261129090100_task_note_notices.sql): a further note on a still-unread notice also
-- queues the notice email for someone who gets note emails at once (volunteers).
CREATE OR REPLACE FUNCTION public.task_note_notice(_user uuid, _t public.tasks, _note uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid; _link text := '/tasks?task=' || _t.id || '&note=' || _note;
BEGIN
  IF _user IS NULL OR _user IS NOT DISTINCT FROM auth.uid() THEN RETURN; END IF;
  -- No row lock up front (the UPDATE takes its own); notify() skips a recipient deleted at this moment.
  SELECT id INTO _id FROM public.notifications
  WHERE user_id = _user AND kind = 'task_note_added' AND entity_id = _t.id AND read_at IS NULL AND NOT held
  ORDER BY created_at DESC LIMIT 1;
  IF _id IS NULL THEN
    PERFORM public.notify(_user, 'task_note_added', 'task', _t.id, _t.title, _link, jsonb_build_object('note_id', _note, 'count', 1));
  ELSE
    BEGIN
      UPDATE public.notifications SET actor_id = auth.uid(), title = left(coalesce(_t.title, ''), 300), link = _link, created_at = now(),
        payload = payload || jsonb_build_object('note_id', _note, 'count', coalesce((payload->>'count')::integer, 1) + 1)
      WHERE id = _id;
      IF public.notification_email_mode_for(_user, 'task_note_added') = 'immediate'
        AND (public.notification_setting(_user, 'task_note')->>'enabled')::boolean THEN
        PERFORM public.queue_notice_email(_user, _id, 'task_note');
      END IF;
    EXCEPTION WHEN foreign_key_violation THEN
      RETURN;  -- the author was deleted at this very moment
    END;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.notification_email_mode_for(uuid, text), public.notification_email_timing_for(uuid, text),
  public.notification_push_on(uuid, text), public.task_note_notice(uuid, public.tasks, uuid)
FROM PUBLIC, anon, authenticated;
