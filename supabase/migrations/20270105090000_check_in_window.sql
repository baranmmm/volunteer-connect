-- QR check-in: door staff check people in as they arrive. Check-in (and undoing it) opens 2 hours before the event
-- starts and stays open as before (no end: late check-ins and no-shows are recorded after the event); marking a
-- no-show still waits for the start. The attendee list reports both moments ('check_in_open', 'event_started').
-- Functions only (same signatures and grants as 20261231090000); no data changes.

CREATE OR REPLACE FUNCTION public.check_in_opens(_e public.events) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT public.event_starts(_e) - interval '2 hours'
$$;
-- Internal helper (like event_starts): called only from the SECURITY DEFINER functions below.
REVOKE ALL ON FUNCTION public.check_in_opens(public.events) FROM PUBLIC, anon, authenticated;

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
        'answers', public.registration_answers_json(r.id))
        ORDER BY CASE r.status WHEN 'registered' THEN 0 WHEN 'attended' THEN 0 WHEN 'no_show' THEN 0 WHEN 'waitlisted' THEN 1 ELSE 2 END,
          r.registered_at, r.id), '[]'::jsonb)
      FROM public.event_registrations r
      LEFT JOIN public.profiles p ON p.id = r.user_id
      LEFT JOIN public.event_guests g ON g.registration_id = r.id
      LEFT JOIN public.profiles m ON m.id = r.attendance_marked_by
      WHERE r.event_id = p_event AND r.status <> 'pending'));
END $$;

CREATE OR REPLACE FUNCTION public.mark_attendance(p_registration_id uuid, p_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _uid uuid := auth.uid(); _event uuid; _e public.events; _r public.event_registrations;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('attended', 'no_show', 'registered') THEN RAISE EXCEPTION 'Invalid attendance status'; END IF;
  PERFORM id FROM public.profiles WHERE id = _uid FOR UPDATE;
  SELECT event_id INTO _event FROM public.event_registrations WHERE id = p_registration_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO _e FROM public.events WHERE id = _event FOR UPDATE;
  IF _e.deleted_at IS NOT NULL OR NOT public.can_view_attendees(_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  -- Check-in (and undoing it) from 2 hours before the start; a no-show only once the event has started.
  IF coalesce(public.check_in_opens(_e) > now(), true) THEN RAISE EXCEPTION 'Event has not started'; END IF;
  IF p_status = 'no_show' AND coalesce(public.event_starts(_e) > now(), true) THEN RAISE EXCEPTION 'Event has not started'; END IF;
  SELECT * INTO _r FROM public.event_registrations WHERE id = p_registration_id FOR UPDATE;
  IF _r.status NOT IN ('registered', 'attended', 'no_show') THEN RAISE EXCEPTION 'Invalid attendance status'; END IF;
  UPDATE public.event_registrations SET status = p_status,
    attendance_marked_by = CASE WHEN p_status = 'registered' THEN NULL ELSE _uid END,
    attendance_marked_at = CASE WHEN p_status = 'registered' THEN NULL ELSE now() END
  WHERE id = _r.id;
END $$;
