-- Event reminders and "Can't make it?" links (registration improvements, phase 1, PR 1).
-- * events.reminders_enabled (default on): organisers turn the attendee reminders off per event
--   (set_event_email_settings / get_event_email_settings, organisers only).
-- * Reminders: the two-day reminder as before, plus one on the morning of the event (payload when = 'today'), for
--   people registered before that day. The sender skips reminders of events whose reminders were turned off, and a
--   two-day reminder still waiting on the day itself (the morning one replaces it).
-- * The signed cancel link now works for members too: guest_cancel and guest_registration_view accept any
--   registration (server only, as before); a member's cancel clears their in-app notice like cancel_registration.
-- Additive: one column, functions replaced with the same signatures and grants, two new functions.

ALTER TABLE public.events ADD COLUMN reminders_enabled boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.enqueue_event_reminders() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  RETURN _n;
END $$;

CREATE OR REPLACE FUNCTION public.claim_email_batch(p_max integer DEFAULT 20, p_max_priority integer DEFAULT 3)
RETURNS TABLE (id uuid, template text, priority smallint, payload jsonb, attempts integer, user_id uuid, registration_id uuid,
  subscriber_id uuid, event_id uuid, notification_id uuid, to_email text, to_name text, skip_reason text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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

-- The cancel link (before the start), for guests and members. A freed seat goes to the waitlist.
CREATE OR REPLACE FUNCTION public.guest_cancel(p_registration uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _event uuid; _e public.events; _r public.event_registrations; _was text;
BEGIN
  SELECT event_id INTO _event FROM public.event_registrations WHERE id = p_registration AND (guest OR user_id IS NOT NULL);
  IF NOT FOUND THEN RAISE EXCEPTION 'Link is no longer valid'; END IF;
  SELECT * INTO _e FROM public.events WHERE id = _event FOR UPDATE;
  SELECT * INTO _r FROM public.event_registrations WHERE id = p_registration FOR UPDATE;
  IF _r.status = 'cancelled' THEN RETURN public.registration_result(_r) || jsonb_build_object('event_id', _event); END IF;
  IF _r.status NOT IN ('pending', 'registered', 'waitlisted') OR coalesce(public.event_starts(_e) <= now(), false) THEN
    RAISE EXCEPTION 'Event has started';
  END IF;
  _was := _r.status;
  UPDATE public.event_registrations SET status = 'cancelled', cancelled_at = now(),
    notice = CASE WHEN guest THEN notice END, notice_seen_at = CASE WHEN guest THEN notice_seen_at END
  WHERE id = p_registration RETURNING * INTO _r;
  IF _was = 'registered' THEN PERFORM public.promote_waitlist(_event); END IF;
  RETURN public.registration_result(_r) || jsonb_build_object('event_id', _event);
END $$;

-- The confirm / cancel pages: the registration's state and the event's public fields (guests and members).
CREATE OR REPLACE FUNCTION public.guest_registration_view(p_registration uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('registration_id', r.id, 'status', r.status, 'places', r.places, 'full_name', coalesce(g.full_name, p.full_name),
    'waitlist_position', public.registration_position(r),
    'event', CASE WHEN public.is_public_event(e) THEN public.public_event_json(e) END,
    'online_url', CASE WHEN public.is_public_event(e) AND e.status = 'published' AND e.location_type = 'online'
      AND r.status IN ('registered', 'attended', 'no_show') AND (g.confirmed_at IS NOT NULL OR NOT r.guest) THEN e.online_url END)
  FROM public.event_registrations r JOIN public.events e ON e.id = r.event_id
  LEFT JOIN public.event_guests g ON g.registration_id = r.id
  LEFT JOIN public.profiles p ON p.id = r.user_id AND NOT r.guest
  WHERE r.id = p_registration AND (r.guest OR r.user_id IS NOT NULL)
$$;

-- Organisers: the event's attendee email settings.
CREATE FUNCTION public.get_event_email_settings(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _e FROM public.events WHERE id = p_event;
  IF NOT FOUND OR NOT public.is_event_organiser(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN jsonb_build_object('reminders_enabled', _e.reminders_enabled);
END $$;

-- Organisers: change the settings given (unknown keys are refused). Pending reminders are skipped by the sender.
CREATE FUNCTION public.set_event_email_settings(p_event uuid, p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_each(p_settings) s WHERE s.key NOT IN ('reminders_enabled') OR jsonb_typeof(s.value) <> 'boolean') THEN
    RAISE EXCEPTION 'Invalid event values';
  END IF;
  SELECT * INTO _e FROM public.events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND OR _e.deleted_at IS NOT NULL OR NOT public.is_event_organiser(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  UPDATE public.events SET reminders_enabled = coalesce((p_settings->>'reminders_enabled')::boolean, reminders_enabled)
  WHERE id = p_event RETURNING * INTO _e;
  RETURN jsonb_build_object('reminders_enabled', _e.reminders_enabled);
END $$;

REVOKE ALL ON FUNCTION public.get_event_email_settings(uuid), public.set_event_email_settings(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_event_email_settings(uuid), public.set_event_email_settings(uuid, jsonb) TO authenticated;
