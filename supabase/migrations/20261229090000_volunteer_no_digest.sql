-- Volunteers never get the daily summary email (docs/notifications.md "Volunteers: no daily summary").
--
-- A volunteer (the role 'volunteer' and no other member role; trustees, BMs, RDs and NCs are unchanged) gets an email
-- only for what is directly about them, sent at once: a task assigned to them (also a task group), an @mention, a
-- reminder of their own task, a meeting invitation, change or cancellation, a decision on their own request, their
-- role or Core team change. Everything that used to wait for the daily summary (someone joined my task, status changes
-- and notes on my tasks, new messages, the post-event photo nudge) has no email for them: in the app and push only.
--
-- Nothing stored is rewritten. The role is read when the notice is created and again when the summary runs and when a
-- queued summary is sent, so a summary already waiting for someone who is a volunteer is skipped, and a role change
-- takes effect from the next notice.

-- Internal: whether this person gets the daily summary email (every member role except a plain volunteer).
CREATE FUNCTION public.gets_daily_summary(_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT NOT (public.has_role(_user, 'volunteer')
    AND NOT public.has_any_role(_user, ARRAY['trustee', 'branch_manager', 'regional_director', 'national_coordinator']::public.app_role[]))
$$;

-- Internal: the email timing of a notice kind for this person: 'immediate', 'own' (the task reminder email), 'digest',
-- or 'none' (no email at all). Others: as notification_email_mode.
CREATE FUNCTION public.notification_email_mode_for(_user uuid, _kind text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN public.gets_daily_summary(_user) THEN public.notification_email_mode(_kind)
    WHEN _kind = 'task_reminder' THEN 'own'
    WHEN _kind IN ('task_assigned', 'task_group_created', 'task_note_mention', 'review_waiting',
      'meeting_invited', 'meeting_changed', 'meeting_cancelled',
      'task_request_accepted', 'task_request_declined', 'meeting_request_approved', 'meeting_request_declined',
      'volunteer_application_approved', 'volunteer_application_declined',
      'media_upload_approved', 'media_upload_declined', 'media_download_approved', 'media_download_declined',
      'role_changed', 'core_team_changed',
      'contact_message_received', 'contact_message_reply', 'message_reported') THEN 'immediate'
    ELSE 'none' END
$$;

-- Internal: the timing shown in Profile > Notifications for a type ('immediate', 'mixed', 'digest' or 'none').
CREATE FUNCTION public.notification_email_timing_for(_user uuid, _type text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN public.gets_daily_summary(_user) THEN public.notification_email_timing(_type)
    WHEN _type IN ('task_status', 'task_note', 'media', 'message') THEN 'none'
    ELSE 'immediate' END
$$;

-- notify(): as in 20261212090000_web_push.sql, with the timing per person.
CREATE OR REPLACE FUNCTION public.notify(_user uuid, _kind text, _entity_type text, _entity_id uuid, _title text, _link text,
  _payload jsonb DEFAULT '{}'::jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid; _type text := public.notification_type(_kind); _setting jsonb; _branch text;
  _mode text := public.notification_email_mode_for(_user, _kind);
BEGIN
  IF _user IS NULL OR _user IS NOT DISTINCT FROM auth.uid() THEN RETURN NULL; END IF;
  -- Replaced by the grouped "waiting for you" notice (review_notice_refresh).
  IF _kind IN ('task_request_received', 'meeting_request_received') THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user AND status = 'active' AND deleted_at IS NULL) THEN RETURN NULL; END IF;
  _setting := public.notification_setting(_user, _type);
  IF NOT (_setting->>'enabled')::boolean THEN RETURN NULL; END IF;
  _branch := CASE _entity_type
    WHEN 'task' THEN (SELECT b.name FROM public.tasks t JOIN public.branches b ON b.id = t.branch_id WHERE t.id = _entity_id)
    WHEN 'meeting' THEN (SELECT b.name FROM public.meetings m JOIN public.branches b ON b.id = m.branch_id WHERE m.id = _entity_id) END;
  BEGIN
    INSERT INTO public.notifications (user_id, kind, actor_id, entity_type, entity_id, title, link, payload, held, email_digest)
    VALUES (_user, _kind, auth.uid(), _entity_type, _entity_id, left(coalesce(_title, ''), 300), _link,
      coalesce(_payload, '{}'::jsonb) || CASE WHEN _branch IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('branch', _branch) END,
      false, _mode = 'digest' AND (_setting->>'email')::boolean)
    RETURNING id INTO _id;
    IF _mode = 'immediate' THEN PERFORM public.queue_notice_email(_user, _id, _type); END IF;
    IF (_setting->>'push')::boolean THEN PERFORM public.queue_push(_user, _id, _type); END IF;
  EXCEPTION WHEN foreign_key_violation THEN
    -- The recipient (or the actor) was deleted at this very moment: no notice, the action itself goes on.
    RETURN NULL;
  END;
  RETURN _id;
END $$;

-- Daily summary: as in 20261208090100_notification_emails.sql, but notices marked for someone who is now a volunteer
-- are settled without an email (and without a log row).
CREATE OR REPLACE FUNCTION public.run_notification_digest(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _day date := (p_now AT TIME ZONE 'Europe/London')::date; _u uuid; _n integer := 0; _kinds jsonb; _types jsonb;
  _count integer; _mail uuid;
BEGIN
  IF extract(hour FROM p_now AT TIME ZONE 'Europe/London') < 8 THEN RETURN 0; END IF;
  FOR _u IN SELECT DISTINCT n.user_id FROM public.notifications n JOIN public.profiles p ON p.id = n.user_id
      AND p.status = 'active' AND p.deleted_at IS NULL
    WHERE n.email_digest AND n.email_digested_at IS NULL AND n.created_at <= p_now ORDER BY 1 LOOP
    IF NOT public.gets_daily_summary(_u) THEN
      UPDATE public.notifications SET email_digested_at = p_now
      WHERE user_id = _u AND email_digest AND email_digested_at IS NULL AND created_at <= p_now;
      CONTINUE;
    END IF;
    -- Already summarised today (or another run is doing it): newer notices wait for tomorrow's email.
    INSERT INTO public.notification_digest_log (user_id, day) VALUES (_u, _day) ON CONFLICT (user_id, day) DO NOTHING;
    CONTINUE WHEN NOT FOUND;
    SELECT coalesce(sum(c), 0)::integer, jsonb_object_agg(kind, c) INTO _count, _kinds FROM (
      SELECT n.kind, count(*) AS c FROM public.notifications n
      WHERE n.user_id = _u AND n.email_digest AND n.email_digested_at IS NULL AND n.created_at <= p_now
        AND n.read_at IS NULL
        AND public.notification_setting(_u, public.notification_type(n.kind)) @> '{"enabled": true, "email": true}'::jsonb
      GROUP BY n.kind) k;
    SELECT jsonb_agg(DISTINCT to_jsonb(public.notification_type(x))) INTO _types FROM jsonb_object_keys(coalesce(_kinds, '{}'::jsonb)) x;
    UPDATE public.notifications SET email_digested_at = p_now
    WHERE user_id = _u AND email_digest AND email_digested_at IS NULL AND created_at <= p_now;
    IF _count = 0 THEN
      -- Nothing to report: no email and no log row.
      DELETE FROM public.notification_digest_log WHERE user_id = _u AND day = _day;
      CONTINUE;
    END IF;
    INSERT INTO public.email_outbox (user_id, template, payload, dedupe_key)
    VALUES (_u, 'daily_digest', jsonb_build_object('count', _count, 'kinds', _kinds, 'types', _types, 'day', _day),
      'daily_digest:' || _u || ':' || _day)
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
    RETURNING id INTO _mail;
    UPDATE public.notification_digest_log SET email_id = _mail WHERE user_id = _u AND day = _day;
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $$;

-- The sender's view of a member notice email: as in 20261208090100_notification_emails.sql, and a daily summary still
-- waiting for someone who is now a volunteer no longer applies (skipped at send time).
CREATE OR REPLACE FUNCTION public.notice_email_context(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _o public.email_outbox; _n public.notifications; _type text;
BEGIN
  SELECT * INTO _o FROM public.email_outbox WHERE id = p_id;
  IF _o.id IS NULL OR _o.user_id IS NULL THEN RETURN NULL; END IF;
  IF _o.template <> 'notice' THEN
    RETURN jsonb_build_object('language', (SELECT preferred_language FROM public.profiles WHERE id = _o.user_id),
      'applies', _o.template <> 'daily_digest' OR public.gets_daily_summary(_o.user_id));
  END IF;
  SELECT * INTO _n FROM public.notifications WHERE id = _o.notification_id;
  _type := coalesce(_o.payload->>'type', public.notification_type(_n.kind));
  RETURN jsonb_build_object(
    'language', (SELECT preferred_language FROM public.profiles WHERE id = _o.user_id),
    'type', _type,
    'applies', _n.id IS NOT NULL AND _n.read_at IS NULL AND public.notification_email_on(_o.user_id, _type),
    'notice', CASE WHEN _n.id IS NOT NULL THEN jsonb_build_object('kind', _n.kind, 'title', _n.title, 'link', _n.link,
      'payload', _n.payload, 'created_at', _n.created_at,
      'actor_name', (SELECT full_name FROM public.profiles WHERE id = _n.actor_id AND deleted_at IS NULL)) END);
END $$;

-- Profile > Notifications: as in 20261228090000_messages.sql, plus "digest" (whether this person gets the daily
-- summary) and the timing per person ('none' for the types a volunteer gets no email for).
CREATE OR REPLACE FUNCTION public.get_notification_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_accepted_privacy_notice() THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'task_reminder_emails', public.wants_task_reminder_emails(auth.uid()),
    'digest', public.gets_daily_summary(auth.uid()),
    'types', (SELECT jsonb_agg(public.notification_setting(auth.uid(), t) || jsonb_build_object('type', t,
        'locked', public.notification_type_locked(t), 'email_timing', public.notification_email_timing_for(auth.uid(), t))
        ORDER BY o)
      FROM unnest(ARRAY['task_assigned', 'mention', 'review', 'task_status', 'task_note', 'task_reminder', 'meeting', 'request_decided', 'media', 'message'])
        WITH ORDINALITY AS x(t, o)));
END $$;

REVOKE ALL ON FUNCTION public.gets_daily_summary(uuid), public.notification_email_mode_for(uuid, text),
  public.notification_email_timing_for(uuid, text), public.notify(uuid, text, text, uuid, text, text, jsonb),
  public.run_notification_digest(timestamptz), public.notice_email_context(uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_notification_digest(timestamptz), public.notice_email_context(uuid) TO service_role;
