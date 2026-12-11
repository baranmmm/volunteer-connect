-- Walk-ins: people who come to an event without booking. The organiser (or anyone who may check people in) adds them on
-- the attendees page once check-in is open; they are checked in at once, counted separately and kept like guest
-- bookings (event_guests, purged with them 12 months after the event).
-- * event_registrations.walk_in: a guest booking added at the door; always 'attended' (no undo to registered or
--   no-show: a walk-in added by mistake is removed instead).
-- * event_guests.email becomes optional (walk-ins may give no email); every other guest booking still needs one
--   (guest_register checks it). No email means no emails: walk-ins are 'attended', which nothing sends to today.
-- * add_walk_in: name, optional email and phone, places or tickets (any live type, also members-only; no sales window or
--   capacity check: they are already here), "Keep me informed" (an email needed; double opt-in through the usual
--   subscriber confirmation email).
-- * remove_walk_in: deletes a walk-in added by mistake.
-- * get_event_attendee_list: each row also says walk_in.

ALTER TABLE public.event_registrations ADD COLUMN walk_in boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT event_registrations_walk_in_check CHECK (NOT walk_in OR (guest AND status = 'attended'));
ALTER TABLE public.event_guests ALTER COLUMN email DROP NOT NULL;

CREATE FUNCTION public.add_walk_in(p_event uuid, p_name text, p_email text DEFAULT NULL, p_phone text DEFAULT NULL,
  p_places integer DEFAULT 1, p_tickets jsonb DEFAULT NULL, p_keep_informed boolean DEFAULT false,
  p_keep_informed_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _uid uuid := auth.uid(); _e public.events; _name text := btrim(coalesce(p_name, ''));
  _email text := nullif(lower(btrim(coalesce(p_email, ''))), ''); _phone text := nullif(btrim(coalesce(p_phone, '')), '');
  _tickets jsonb; _places integer; _k text; _v jsonb; _n integer; _id uuid; _branches uuid[]; _sub uuid;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  PERFORM id FROM public.profiles WHERE id = _uid FOR UPDATE;
  SELECT * INTO _e FROM public.events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND OR _e.deleted_at IS NOT NULL OR _e.series_template OR _e.past_record OR _e.status <> 'published'
     OR NOT public.can_view_attendees(p_event) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  IF coalesce(public.check_in_opens(_e) > now(), true) THEN RAISE EXCEPTION 'Event has not started'; END IF;
  IF char_length(_name) NOT BETWEEN 1 AND 120 OR char_length(coalesce(_phone, '')) > 40
     OR (_email IS NOT NULL AND (char_length(_email) > 254 OR _email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')) THEN
    RAISE EXCEPTION 'Invalid guest details';
  END IF;
  -- With ticket types: the tickets (live types of this event) give the places.
  IF EXISTS (SELECT 1 FROM public.event_ticket_types WHERE event_id = p_event AND archived_at IS NULL) THEN
    IF p_tickets IS NULL OR jsonb_typeof(p_tickets) <> 'object' THEN RAISE EXCEPTION 'Please choose your tickets'; END IF;
    _tickets := '{}'::jsonb;
    _places := 0;
    FOR _k, _v IN SELECT key, value FROM jsonb_each(p_tickets) LOOP
      IF _k !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR jsonb_typeof(_v) <> 'number'
         OR (_v #>> '{}') !~ '^\d{1,2}$'
         OR NOT EXISTS (SELECT 1 FROM public.event_ticket_types WHERE id = _k::uuid AND event_id = p_event AND archived_at IS NULL) THEN
        RAISE EXCEPTION 'Invalid tickets';
      END IF;
      _n := (_v #>> '{}')::integer;
      CONTINUE WHEN _n = 0;
      _tickets := _tickets || jsonb_build_object(lower(_k), _n);
      _places := _places + _n;
    END LOOP;
    IF _places = 0 THEN RAISE EXCEPTION 'Please choose your tickets'; END IF;
  ELSE
    IF p_tickets IS NOT NULL AND jsonb_typeof(p_tickets) <> 'null' AND p_tickets <> '{}'::jsonb THEN RAISE EXCEPTION 'Invalid tickets'; END IF;
    _places := p_places;
  END IF;
  IF coalesce(_places, 0) NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION 'Invalid number of places'; END IF;
  IF coalesce(p_keep_informed, false) THEN
    IF _email IS NULL THEN RAISE EXCEPTION 'An email is needed to keep them informed'; END IF;
    IF _e.scope = 'national' AND (p_keep_informed_branch IS NULL
        OR NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_keep_informed_branch AND deleted_at IS NULL)) THEN
      RAISE EXCEPTION 'Please choose a branch';
    END IF;
  END IF;
  IF _email IS NOT NULL AND EXISTS (SELECT 1 FROM public.event_guests WHERE event_id = p_event AND email = _email) THEN
    RAISE EXCEPTION 'Already registered for this event';
  END IF;
  INSERT INTO public.event_registrations (event_id, user_id, status, show_name, places, guest, walk_in, arrived_places,
    attendance_marked_by, attendance_marked_at)
  VALUES (p_event, NULL, 'attended', false, _places, true, true, _places, _uid, now()) RETURNING id INTO _id;
  INSERT INTO public.event_guests (registration_id, event_id, full_name, email, phone, keep_informed, keep_informed_branch_id,
    confirmed_at)
  VALUES (_id, p_event, _name, _email, _phone, coalesce(p_keep_informed, false),
    CASE WHEN coalesce(p_keep_informed, false) AND _e.scope = 'national' THEN p_keep_informed_branch END, NULL);
  IF _tickets IS NOT NULL THEN PERFORM public.registration_booking_save(_id, _tickets, '[]'::jsonb); END IF;
  -- The attendance history of a subscriber with this email (the registration was inserted before its email).
  IF _email IS NOT NULL THEN
    SELECT id INTO _sub FROM public.subscribers WHERE email = _email AND confirmed_at IS NOT NULL AND unsubscribed_at IS NULL;
    IF _sub IS NOT NULL THEN PERFORM public.subscriber_history_backfill(_sub); END IF;
  END IF;
  IF coalesce(p_keep_informed, false) THEN
    _branches := public.keep_informed_branches(_e, p_keep_informed_branch);
    IF cardinality(_branches) > 0 THEN
      PERFORM public.subscriber_signup(_email, _name, _branches, 'event_registration');
    END IF;
  END IF;
  RETURN jsonb_build_object('registration_id', _id, 'places', _places);
END $$;

CREATE FUNCTION public.remove_walk_in(p_registration uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _uid uuid := auth.uid(); _event uuid; _email text;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  PERFORM id FROM public.profiles WHERE id = _uid FOR UPDATE;
  SELECT event_id INTO _event FROM public.event_registrations WHERE id = p_registration AND walk_in;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not allowed'; END IF;
  PERFORM 1 FROM public.events WHERE id = _event AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT public.can_view_attendees(_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT email INTO _email FROM public.event_guests WHERE registration_id = p_registration;
  DELETE FROM public.event_registrations WHERE id = p_registration;
  -- The attendance history no longer counts it, unless the same email has another booking for the event.
  IF _email IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.event_registrations r
      LEFT JOIN public.event_guests g ON g.registration_id = r.id AND r.guest
      LEFT JOIN public.profiles p ON p.id = r.user_id AND NOT r.guest
      WHERE r.event_id = _event AND r.status IN ('registered', 'waitlisted', 'attended', 'no_show')
        AND lower(btrim(coalesce(g.email, p.email))) = _email) THEN
    DELETE FROM public.subscriber_events se USING public.subscribers s
    WHERE se.subscriber_id = s.id AND s.email = _email AND se.event_id = _event;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.add_walk_in(uuid, text, text, text, integer, jsonb, boolean, uuid), public.remove_walk_in(uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_walk_in(uuid, text, text, text, integer, jsonb, boolean, uuid), public.remove_walk_in(uuid)
TO authenticated;

-- As in 20270106090000, plus walk_in.
CREATE OR REPLACE FUNCTION public.get_event_attendee_list(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _organiser boolean;
BEGIN
  SELECT * INTO _e FROM public.events WHERE id = p_event;
  IF NOT FOUND OR _e.series_template OR NOT public.can_view_attendees(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  _organiser := public.is_event_organiser(p_event);
  RETURN jsonb_build_object(
    'event_id', _e.id,
    'access', CASE WHEN _organiser THEN 'organiser' ELSE 'shared' END,
    'can_share', public.can_share_attendees(p_event),
    'share_ends_at', CASE WHEN _organiser THEN NULL ELSE public.event_ends(_e) + interval '7 days' END,
    'check_in_open', coalesce(public.check_in_opens(_e) <= now(), false),
    'event_started', coalesce(public.event_starts(_e) <= now(), false),
    'collect_names', _e.collect_names,
    'ticket_types', (SELECT coalesce(jsonb_agg(public.ticket_type_json(t) ORDER BY t.archived_at IS NOT NULL, t.position, t.created_at), '[]'::jsonb)
      FROM public.event_ticket_types t WHERE t.event_id = p_event
        AND (t.archived_at IS NULL OR EXISTS (SELECT 1 FROM public.registration_tickets x WHERE x.ticket_type_id = t.id))),
    'questions', (SELECT coalesce(jsonb_agg(public.event_question_json(q) || jsonb_build_object('archived', q.archived_at IS NOT NULL)
        ORDER BY q.archived_at IS NOT NULL, q.position, q.created_at), '[]'::jsonb)
      FROM public.event_questions q WHERE q.event_id = p_event
        AND (q.archived_at IS NULL OR EXISTS (SELECT 1 FROM public.registration_answers a WHERE a.question_id = q.id))),
    'attendees', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'registration_id', r.id, 'kind', CASE WHEN r.guest THEN 'guest' ELSE 'member' END, 'user_id', r.user_id,
        'full_name', coalesce(p.full_name, g.full_name), 'email', coalesce(p.email, g.email), 'phone', coalesce(p.phone, g.phone),
        'places', r.places, 'status', r.status, 'registered_at', r.registered_at, 'cancelled_at', r.cancelled_at,
        'checked_in_at', CASE WHEN r.status = 'attended' THEN r.attendance_marked_at END,
        'checked_in_by_name', CASE WHEN r.status = 'attended' THEN m.full_name END,
        'waitlist_position', public.registration_position(r),
        'answers', public.registration_answers_json(r.id),
        'tickets', public.registration_tickets_json(r.id), 'people', public.registration_people_json(r.id),
        'arrived_places', r.arrived_places, 'walk_in', r.walk_in)
        ORDER BY CASE r.status WHEN 'registered' THEN 0 WHEN 'attended' THEN 0 WHEN 'no_show' THEN 0 WHEN 'waitlisted' THEN 1 ELSE 2 END,
          r.registered_at, r.id), '[]'::jsonb)
      FROM public.event_registrations r
      LEFT JOIN public.profiles p ON p.id = r.user_id
      LEFT JOIN public.event_guests g ON g.registration_id = r.id
      LEFT JOIN public.profiles m ON m.id = r.attendance_marked_by
      WHERE r.event_id = p_event AND r.status <> 'pending'));
END $$;
