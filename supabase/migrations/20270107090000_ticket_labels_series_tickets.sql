-- Ticket types follow-ups (after 20270106090000_ticket_types.sql):
-- * get_ticket_type_labels: the event title and ticket type name behind saved mailing segments' ticket-type
--   conditions, for the mailing list's managers (the same types mailing_filter_clean accepts: public, non-deleted
--   events; archived types too, since a saved segment may still name one).
-- * Recurring series: the series template (event_series.media_event_id) may hold ticket types and "collect names";
--   every new occurrence (create_series, series_generate, update_series_event) gets a copy of the template's live
--   types and the setting. Template types have no sales window (absolute dates cannot repeat). Existing occurrences
--   are updated by the app, type by type, as with the questions.
-- * events_copy_series_questions also copies per_person (missed in 20270106090000).

-- ---------------------------------------------------------------------------------------------------------------
-- Mailing segment chips

CREATE FUNCTION public.get_ticket_type_labels(p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.mailing_branch() IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p_ids IS NULL OR cardinality(p_ids) > 50 THEN RAISE EXCEPTION 'Invalid segment'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'event_id', e.id, 'event_title', e.title)
      ORDER BY e.title, t.position, t.id)
    FROM public.event_ticket_types t JOIN public.events e ON e.id = t.event_id
    WHERE t.id = ANY (p_ids) AND e.audience = 'public' AND e.deleted_at IS NULL), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.get_ticket_type_labels(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ticket_type_labels(uuid[]) TO authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Recurring series: ticket settings on the template, copied to new occurrences

-- As in 20270106090000, but a series template is allowed (without sales windows); its "collect names" change runs as
-- a series operation.
CREATE OR REPLACE FUNCTION public.set_event_ticket_settings(p_event uuid, p_collect_names boolean, p_types jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _item jsonb; _pos integer := 0; _id uuid; _keep uuid[] := '{}'; _name text; _desc text;
  _price integer; _cap integer; _max integer; _start timestamptz; _end timestamptz; _had boolean; _ga uuid; _prev text;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM id FROM public.profiles WHERE id = auth.uid() FOR UPDATE;
  SELECT * INTO _e FROM public.events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND OR _e.deleted_at IS NOT NULL OR _e.past_record OR NOT public.can_manage_event(p_event) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  IF p_collect_names IS NULL OR p_types IS NULL OR jsonb_typeof(p_types) <> 'array' OR jsonb_array_length(p_types) > 20 THEN
    RAISE EXCEPTION 'Invalid ticket types';
  END IF;
  _had := EXISTS (SELECT 1 FROM public.event_ticket_types WHERE event_id = p_event AND archived_at IS NULL);
  FOR _item IN SELECT value FROM jsonb_array_elements(p_types) LOOP
    IF jsonb_typeof(_item) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(_item) k WHERE k NOT IN ('id', 'name',
        'description', 'price_pence', 'capacity', 'counts_toward_capacity', 'members_only', 'max_per_booking', 'sales_start',
        'sales_end')) THEN
      RAISE EXCEPTION 'Invalid ticket types';
    END IF;
    _name := btrim(coalesce(_item ->> 'name', ''));
    _desc := nullif(btrim(coalesce(_item ->> 'description', '')), '');
    BEGIN
      _price := nullif(_item ->> 'price_pence', '')::integer;
      _cap := nullif(_item ->> 'capacity', '')::integer;
      _max := coalesce(nullif(_item ->> 'max_per_booking', '')::integer, 10);
      _start := nullif(_item ->> 'sales_start', '')::timestamptz;
      _end := nullif(_item ->> 'sales_end', '')::timestamptz;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'Invalid ticket types';
    END;
    IF char_length(_name) NOT BETWEEN 1 AND 80 OR char_length(coalesce(_desc, '')) > 300
       OR coalesce(_price, 1) NOT BETWEEN 1 AND 10000000 OR coalesce(_cap, 1) NOT BETWEEN 1 AND 100000 OR _max NOT BETWEEN 1 AND 10
       OR (_start IS NOT NULL AND _end IS NOT NULL AND _start >= _end)
       OR (_e.series_template AND (_start IS NOT NULL OR _end IS NOT NULL)) THEN
      RAISE EXCEPTION 'Invalid ticket types';
    END IF;
    _id := nullif(_item ->> 'id', '')::uuid;
    IF _id IS NOT NULL THEN
      PERFORM 1 FROM public.event_ticket_types WHERE id = _id AND event_id = p_event AND archived_at IS NULL FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Invalid ticket types'; END IF;
      IF _cap IS NOT NULL AND _cap < public.ticket_type_booked(_id) THEN RAISE EXCEPTION 'Ticket capacity is below the places booked'; END IF;
      UPDATE public.event_ticket_types SET position = _pos, name = _name, description = _desc, price_pence = _price, capacity = _cap,
        counts_toward_capacity = coalesce((_item ->> 'counts_toward_capacity')::boolean, true),
        members_only = coalesce((_item ->> 'members_only')::boolean, false), max_per_booking = _max,
        sales_start = _start, sales_end = _end, updated_at = now()
      WHERE id = _id;
    ELSE
      INSERT INTO public.event_ticket_types (event_id, position, name, description, price_pence, capacity, counts_toward_capacity,
        members_only, max_per_booking, sales_start, sales_end)
      VALUES (p_event, _pos, _name, _desc, _price, _cap, coalesce((_item ->> 'counts_toward_capacity')::boolean, true),
        coalesce((_item ->> 'members_only')::boolean, false), _max, _start, _end)
      RETURNING id INTO _id;
    END IF;
    IF _id = ANY (_keep) THEN RAISE EXCEPTION 'Invalid ticket types'; END IF;
    _keep := _keep || _id;
    _pos := _pos + 1;
  END LOOP;
  UPDATE public.event_ticket_types t SET archived_at = now(), updated_at = now()
  WHERE t.event_id = p_event AND t.archived_at IS NULL AND NOT (t.id = ANY (_keep))
    AND (EXISTS (SELECT 1 FROM public.registration_tickets x WHERE x.ticket_type_id = t.id)
      OR EXISTS (SELECT 1 FROM public.registration_people p WHERE p.ticket_type_id = t.id));
  DELETE FROM public.event_ticket_types t WHERE t.event_id = p_event AND t.archived_at IS NULL AND NOT (t.id = ANY (_keep));
  -- The first ticket types on an event that already has bookings: those bookings become "General admission".
  IF NOT _had AND cardinality(_keep) > 0 AND EXISTS (SELECT 1 FROM public.event_registrations r WHERE r.event_id = p_event
      AND NOT EXISTS (SELECT 1 FROM public.registration_tickets x WHERE x.registration_id = r.id)) THEN
    INSERT INTO public.event_ticket_types (event_id, position, name, max_per_booking)
    VALUES (p_event, least(_pos, 49), 'General admission', _e.max_places) RETURNING id INTO _ga;
    INSERT INTO public.registration_tickets (registration_id, ticket_type_id, quantity)
    SELECT r.id, _ga, r.places FROM public.event_registrations r WHERE r.event_id = p_event
      AND NOT EXISTS (SELECT 1 FROM public.registration_tickets x WHERE x.registration_id = r.id);
    UPDATE public.registration_people p SET ticket_type_id = _ga FROM public.event_registrations r
    WHERE r.id = p.registration_id AND r.event_id = p_event AND p.ticket_type_id IS NULL;
  END IF;
  -- A series template only changes through series operations (events_series_guard).
  _prev := public.series_op_begin();
  UPDATE public.events SET collect_names = p_collect_names WHERE id = p_event AND collect_names IS DISTINCT FROM p_collect_names;
  PERFORM public.series_op_end(_prev);
  RETURN public.get_event_ticket_settings(p_event);
END $$;

-- New occurrences take the template's "collect names" ...
CREATE FUNCTION public.events_series_collect_names() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.series_id IS NOT NULL AND NOT NEW.series_template THEN
    SELECT t.collect_names INTO NEW.collect_names
    FROM public.event_series s JOIN public.events t ON t.id = s.media_event_id
    WHERE s.id = NEW.series_id;
    NEW.collect_names := coalesce(NEW.collect_names, false);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER events_series_collect_names BEFORE INSERT ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.events_series_collect_names();

-- ... and a copy of its live ticket types.
CREATE FUNCTION public.events_copy_series_tickets() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.series_id IS NOT NULL AND NOT NEW.series_template THEN
    INSERT INTO public.event_ticket_types (event_id, position, name, description, price_pence, capacity, counts_toward_capacity,
      members_only, max_per_booking)
    SELECT NEW.id, t.position, t.name, t.description, t.price_pence, t.capacity, t.counts_toward_capacity, t.members_only,
      t.max_per_booking
    FROM public.event_ticket_types t JOIN public.event_series s ON s.media_event_id = t.event_id
    WHERE s.id = NEW.series_id AND t.archived_at IS NULL;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER events_copy_series_tickets AFTER INSERT ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.events_copy_series_tickets();

-- As in 20261231090000, plus per_person.
CREATE OR REPLACE FUNCTION public.events_copy_series_questions() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.series_id IS NOT NULL AND NOT NEW.series_template THEN
    INSERT INTO public.event_questions (event_id, position, type, label, help, required, options, allow_other, per_person)
    SELECT NEW.id, q.position, q.type, q.label, q.help, q.required, q.options, q.allow_other, q.per_person
    FROM public.event_questions q JOIN public.event_series s ON s.media_event_id = q.event_id
    WHERE s.id = NEW.series_id AND q.archived_at IS NULL;
  END IF;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.events_series_collect_names(), public.events_copy_series_tickets(), public.events_copy_series_questions()
FROM PUBLIC, anon, authenticated;
