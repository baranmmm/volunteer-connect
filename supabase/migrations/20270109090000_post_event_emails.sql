-- Post-event emails (registration improvements, phase 1, item 5, part 1):
-- * branches.donate_url: a branch's own donation page (https), set by its Branch Manager (or the region's Regional
--   Director) through get_branch_settings / set_branch_donate_url. Emails without one link to the public donate page.
-- * events.thank_you_email_enabled / no_show_email_enabled (default on): organisers turn them off per event
--   (get_event_email_settings / set_event_email_settings, as the reminders switch).
-- * enqueue_post_event_emails: a thank-you to everyone checked in (walk-ins with an email too) and "Sorry we missed you"
--   to those marked no-show, at the first email run at least 6 hours after the event ends (events that ended more than
--   3 days ago are never emailed, so nothing old goes out). People never marked get neither. Public events only, as
--   every attendee email. It runs inside enqueue_event_reminders (the existing event-reminders job; no new schedule).
-- * claim_email_batch skips them when the status changed, the switch was turned off or the event closed.
-- * registration_reachable: a walk-in with an email is reachable (they gave it in person; nothing else sends to them,
--   since they are only ever 'attended'). A walk-in without one stays unreachable (claim_email_batch also skips a
--   missing email as no_recipient).
-- * email_post_event_context (service role): the donate URL, whether the event has gallery photos, and the next public
--   events of the same branch (region / national for those events).

ALTER TABLE public.branches ADD COLUMN donate_url text
  CONSTRAINT branches_donate_url_check CHECK (donate_url IS NULL OR (char_length(donate_url) <= 500 AND donate_url ~ '^https://[^\s]+$'));
ALTER TABLE public.events ADD COLUMN thank_you_email_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN no_show_email_enabled boolean NOT NULL DEFAULT true;

-- ---------------------------------------------------------------------------------------------------------------
-- Branch settings: the donate URL

CREATE FUNCTION public.get_branch_settings(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _b public.branches;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _b FROM public.branches WHERE id = p_branch AND deleted_at IS NULL;
  IF NOT FOUND OR NOT public.can_manage_event_scope('branch', _b.id, _b.region_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN jsonb_build_object('branch_id', _b.id, 'name', _b.name, 'donate_url', _b.donate_url);
END $$;

CREATE FUNCTION public.set_branch_donate_url(p_branch uuid, p_url text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _b public.branches; _url text := nullif(btrim(coalesce(p_url, '')), '');
BEGIN
  PERFORM public.require_privacy_accepted();
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _b FROM public.branches WHERE id = p_branch AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_event_scope('branch', _b.id, _b.region_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF _url IS NOT NULL AND (char_length(_url) > 500 OR _url !~ '^https://[^\s]+$') THEN RAISE EXCEPTION 'Invalid donate link'; END IF;
  UPDATE public.branches SET donate_url = _url WHERE id = p_branch;
  RETURN public.get_branch_settings(p_branch);
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Per-event switches (as in 20270103090000, plus the two post-event emails)

CREATE OR REPLACE FUNCTION public.get_event_email_settings(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _e FROM public.events WHERE id = p_event;
  IF NOT FOUND OR NOT public.is_event_organiser(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN jsonb_build_object('reminders_enabled', _e.reminders_enabled, 'thank_you_email_enabled', _e.thank_you_email_enabled,
    'no_show_email_enabled', _e.no_show_email_enabled);
END $$;

CREATE OR REPLACE FUNCTION public.set_event_email_settings(p_event uuid, p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_each(p_settings) s WHERE s.key NOT IN ('reminders_enabled', 'thank_you_email_enabled',
       'no_show_email_enabled') OR jsonb_typeof(s.value) <> 'boolean') THEN
    RAISE EXCEPTION 'Invalid event values';
  END IF;
  SELECT * INTO _e FROM public.events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND OR _e.deleted_at IS NOT NULL OR NOT public.is_event_organiser(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  UPDATE public.events SET reminders_enabled = coalesce((p_settings->>'reminders_enabled')::boolean, reminders_enabled),
    thank_you_email_enabled = coalesce((p_settings->>'thank_you_email_enabled')::boolean, thank_you_email_enabled),
    no_show_email_enabled = coalesce((p_settings->>'no_show_email_enabled')::boolean, no_show_email_enabled)
  WHERE id = p_event RETURNING * INTO _e;
  RETURN public.get_event_email_settings(p_event);
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Queueing, reachability and sending

CREATE OR REPLACE FUNCTION public.registration_reachable(_r public.event_registrations) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN _r.guest THEN EXISTS (SELECT 1 FROM public.event_guests g WHERE g.registration_id = _r.id
      AND (g.confirmed_at IS NOT NULL OR (_r.walk_in AND g.email IS NOT NULL)))
    ELSE _r.user_id IS NOT NULL END
$$;

CREATE OR REPLACE FUNCTION public.email_priority(_template text) RETURNS smallint
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT (CASE
    WHEN _template = 'notice' THEN 2
    WHEN _template IN ('task_reminder', 'event_reminder', 'event_thank_you', 'event_no_show') THEN 3
    WHEN _template = 'event_announcement' THEN 4
    WHEN _template = 'daily_digest' THEN 5
    ELSE 1 END)::smallint
$$;

CREATE FUNCTION public.enqueue_post_event_emails() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _n integer := 0; _x record;
BEGIN
  FOR _x IN
    SELECT r.id, r.event_id, CASE r.status WHEN 'attended' THEN 'event_thank_you' ELSE 'event_no_show' END AS template
    FROM public.events e JOIN public.event_registrations r ON r.event_id = e.id
    WHERE public.event_sends_emails(e) AND e.status = 'published' AND e.deleted_at IS NULL
      AND public.event_ends(e) <= now() - interval '6 hours' AND public.event_ends(e) > now() - interval '3 days'
      AND ((r.status = 'attended' AND e.thank_you_email_enabled) OR (r.status = 'no_show' AND e.no_show_email_enabled))
      AND public.registration_reachable(r)
    ORDER BY r.id
  LOOP
    IF public.enqueue_email(_x.template, _x.id, NULL, _x.event_id, '{}'::jsonb, _x.template || ':' || _x.id) IS NOT NULL THEN
      _n := _n + 1;
    END IF;
  END LOOP;
  RETURN _n;
END $$;

-- As in 20270103090000, plus the post-event emails.
CREATE OR REPLACE FUNCTION public.enqueue_event_reminders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE _n integer := 0; _x record; _today date := (now() AT TIME ZONE 'Europe/London')::date;
  _day_start timestamptz := ((now() AT TIME ZONE 'Europe/London')::date)::timestamp AT TIME ZONE 'Europe/London';
BEGIN
  FOR _x IN
    SELECT r.id, r.event_id, (public.event_starts(e) AT TIME ZONE 'Europe/London')::date AS start_day,
      CASE WHEN (public.event_starts(e) AT TIME ZONE 'Europe/London')::date = _today THEN 'today' ELSE 'two_days' END AS kind
    FROM public.events e JOIN public.event_registrations r ON r.event_id = e.id
    WHERE public.event_sends_emails(e) AND e.status = 'published' AND e.deleted_at IS NULL AND e.reminders_enabled
      AND public.event_starts(e) > now()
      AND ((public.event_starts(e) AT TIME ZONE 'Europe/London')::date = _today + 2
        OR ((public.event_starts(e) AT TIME ZONE 'Europe/London')::date = _today AND r.registered_at < _day_start))
      AND r.status = 'registered' AND public.registration_reachable(r)
    ORDER BY r.id
  LOOP
    IF public.enqueue_email('event_reminder', _x.id, NULL, _x.event_id, jsonb_build_object('when', _x.kind),
        CASE WHEN _x.kind = 'today' THEN 'event_reminder_today:' ELSE 'event_reminder:' END || _x.id || ':' || _x.start_day) IS NOT NULL THEN
      _n := _n + 1;
    END IF;
  END LOOP;
  -- Post-event thank-you and no-show emails ride on the same job (no extra schedule).
  PERFORM public.enqueue_post_event_emails();
  RETURN _n;
END $$;

-- As in 20270103090000 (the current definition), plus the post-event emails' checks.
CREATE OR REPLACE FUNCTION public.claim_email_batch(p_max integer DEFAULT 20, p_max_priority integer DEFAULT 3)
 RETURNS TABLE(id uuid, template text, priority smallint, payload jsonb, attempts integer, user_id uuid, registration_id uuid, subscriber_id uuid, event_id uuid, notification_id uuid, to_email text, to_name text, skip_reason text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
#variable_conflict use_column
DECLARE _day_start timestamptz := ((now() AT TIME ZONE 'Europe/London')::date)::timestamp AT TIME ZONE 'Europe/London'; _room integer;
  _ann_room integer;
  _o public.email_outbox; _email text; _name text; _skip text; _r public.event_registrations; _e public.events; _s public.subscribers;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('email_outbox_claim'));
  UPDATE public.email_outbox o SET status = 'pending', claimed_at = NULL WHERE o.status = 'sending' AND o.claimed_at < now() - interval '15 minutes';
  SELECT public.email_daily_limit() - count(*) INTO _room FROM public.email_outbox o
  WHERE (o.status = 'sent' AND o.sent_at >= _day_start) OR o.status = 'sending';
  _room := least(greatest(_room, 0), greatest(coalesce(p_max, 20), 0), 100);
  IF _room = 0 THEN RETURN; END IF;
  SELECT greatest(public.email_announcement_daily_limit() - count(*), 0) INTO _ann_room FROM public.email_outbox o
  WHERE o.template = 'event_announcement' AND ((o.status = 'sent' AND o.sent_at >= _day_start) OR o.status = 'sending');
  FOR _o IN
    WITH ranked AS (
      SELECT o.id, o.template = 'event_announcement' AS ann,
        row_number() OVER (PARTITION BY o.template = 'event_announcement' ORDER BY o.priority, o.created_at, o.id) AS rn
      FROM public.email_outbox o
      WHERE o.status = 'pending' AND o.priority <= coalesce(p_max_priority, 3) AND coalesce(o.not_before, '-infinity') <= now()),
    picked AS (
      SELECT o.id FROM public.email_outbox o JOIN ranked k ON k.id = o.id
      WHERE NOT k.ann OR k.rn <= _ann_room
      ORDER BY o.priority, o.created_at, o.id LIMIT _room FOR UPDATE OF o SKIP LOCKED)
    UPDATE public.email_outbox o SET status = 'sending', claimed_at = now(), attempts = o.attempts + 1
    FROM picked WHERE o.id = picked.id RETURNING o.*
  LOOP
    _email := NULL; _name := NULL; _skip := NULL; _r := NULL; _e := NULL; _s := NULL;
    IF _o.registration_id IS NOT NULL THEN
      SELECT * INTO _r FROM public.event_registrations r WHERE r.id = _o.registration_id;
      SELECT * INTO _e FROM public.events e WHERE e.id = _r.event_id;
      IF _r.guest THEN
        SELECT g.email, g.full_name INTO _email, _name FROM public.event_guests g WHERE g.registration_id = _r.id;
      ELSE
        SELECT p.email, p.full_name INTO _email, _name FROM public.profiles p
        WHERE p.id = _r.user_id AND p.status = 'active' AND p.deleted_at IS NULL;
      END IF;
      _skip := CASE
        WHEN _email IS NULL THEN 'no_recipient'
        WHEN _o.template = 'guest_confirm' AND _r.status <> 'pending' THEN 'not_pending'
        WHEN _o.template IN ('registration_confirmed', 'event_update') AND _r.status NOT IN ('registered', 'waitlisted') THEN 'not_registered'
        WHEN _o.template = 'event_reminder' AND (_r.status <> 'registered' OR _e.status <> 'published' OR _e.deleted_at IS NOT NULL
          OR coalesce(public.event_starts(_e) <= now(), true) OR NOT _e.reminders_enabled
          -- a two-day reminder still waiting on the day itself: the morning reminder replaces it
          OR (coalesce(_o.payload->>'when', 'two_days') = 'two_days'
            AND (public.event_starts(_e) AT TIME ZONE 'Europe/London')::date <= (now() AT TIME ZONE 'Europe/London')::date)) THEN 'not_due'
        WHEN _o.template = 'event_thank_you' AND (_r.status <> 'attended' OR NOT _e.thank_you_email_enabled) THEN 'not_due'
        WHEN _o.template = 'event_no_show' AND (_r.status <> 'no_show' OR NOT _e.no_show_email_enabled) THEN 'not_due'
        WHEN _o.template IN ('event_thank_you', 'event_no_show') AND (_e.deleted_at IS NOT NULL OR _e.status <> 'published')
          THEN 'event_closed'
        WHEN _o.template IN ('registration_confirmed', 'event_update', 'event_reminder', 'guest_confirm')
          AND (_e.deleted_at IS NOT NULL OR _e.status <> 'published') THEN 'event_closed' END;
    ELSIF _o.subscriber_id IS NOT NULL THEN
      SELECT * INTO _s FROM public.subscribers s WHERE s.id = _o.subscriber_id;
      _email := _s.email; _name := _s.full_name;
      IF _o.template = 'event_announcement' THEN SELECT * INTO _e FROM public.events e WHERE e.id = _o.event_id; END IF;
      _skip := CASE
        WHEN _email IS NULL OR _s.unsubscribed_at IS NOT NULL THEN 'unsubscribed'
        WHEN _o.template = 'subscriber_confirm' AND _s.confirmed_at IS NOT NULL THEN 'already_confirmed'
        WHEN _o.template = 'event_announcement' AND _s.confirmed_at IS NULL THEN 'not_confirmed'
        WHEN _o.template = 'event_announcement' AND (_e.id IS NULL OR NOT public.is_public_event(_e) OR _e.status <> 'published'
          OR coalesce(public.event_starts(_e) <= now(), true)) THEN 'event_closed' END;
    ELSIF _o.user_id IS NOT NULL THEN
      SELECT p.email, p.full_name INTO _email, _name FROM public.profiles p
      WHERE p.id = _o.user_id AND p.status = 'active' AND p.deleted_at IS NULL;
      _skip := CASE WHEN _email IS NULL THEN 'no_recipient' END;
    ELSE
      _email := _o.to_email;
      _skip := CASE WHEN _email IS NULL THEN 'no_recipient' END;
    END IF;
    id := _o.id; template := _o.template; priority := _o.priority; payload := _o.payload; attempts := _o.attempts;
    user_id := _o.user_id; registration_id := _o.registration_id; subscriber_id := _o.subscriber_id; event_id := _o.event_id;
    notification_id := _o.notification_id; to_email := _email; to_name := _name; skip_reason := _skip;
    RETURN NEXT;
  END LOOP;
END $$;

-- What the post-event emails show besides the event: the donate link (the branch's, if any), whether the event has
-- photos in the public gallery, and up to three upcoming public events of the same branch (region / national).
CREATE FUNCTION public.email_post_event_context(p_registration uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'donate_url', b.donate_url,
    'has_photos', EXISTS (SELECT 1 FROM public.event_media m WHERE m.event_id = e.id AND m.in_gallery),
    'next_events', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'title', n.title, 'start_at', n.start_at,
        'start_date', n.start_date, 'all_day', n.all_day) ORDER BY public.event_starts(n), n.id), '[]'::jsonb)
      FROM (SELECT x.* FROM public.events x
        WHERE public.is_public_event(x) AND x.status = 'published' AND x.id <> e.id AND public.event_starts(x) > now()
          AND x.scope = e.scope AND x.branch_id IS NOT DISTINCT FROM e.branch_id AND x.region_id IS NOT DISTINCT FROM e.region_id
        ORDER BY public.event_starts(x), x.id LIMIT 3) n))
  FROM public.event_registrations r JOIN public.events e ON e.id = r.event_id
  LEFT JOIN public.branches b ON b.id = e.branch_id
  WHERE r.id = p_registration
$$;

REVOKE ALL ON FUNCTION public.enqueue_post_event_emails(), public.email_post_event_context(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_post_event_context(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.get_branch_settings(uuid), public.set_branch_donate_url(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_branch_settings(uuid), public.set_branch_donate_url(uuid, text) TO authenticated;
