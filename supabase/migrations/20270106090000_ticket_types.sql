-- Ticket types (registration improvements, phase 1 item 4).
-- * event_ticket_types: per event, a name and description, a display-only price (pence; NULL = free, no online
--   payment), an optional own capacity, "counts toward event capacity" (e.g. an infant ticket does not), members
--   only or everyone (members-only types never reach the guest form), a max per booking and an optional sales window.
--   Types with bookings are archived, never deleted; a type's capacity can never go below the places booked on it.
-- * registration_tickets: the quantity of each type in a booking; registrations.places stays the booking's total.
--   An event without ticket types works as before (its bookings count as "General admission"). When an organiser adds
--   the first type to an event with bookings, a free "General admission" type is created in the same call and the
--   existing bookings are attached to it.
-- * events.collect_names (default off): when on, a booking names every place (registration_people) and answers the
--   questions marked per_person for each person; when off, per-person questions are not asked.
-- * Capacity: a booking needs room in each of its types and in the event (counting types only); otherwise the whole
--   booking waits. The waitlist stays first come, first served.
-- * Group check-in: event_registrations.arrived_places (and registration_people.arrived_at when names were collected);
--   check_in_places sets how many arrived, and the rest can arrive later with the same QR code.
-- * Mailing list segments: ticket_types (booked any of these types).
-- New tables: RLS on, no client grants; every read and write goes through the functions below.

-- ---------------------------------------------------------------------------------------------------------------
-- Schema

ALTER TABLE public.events ADD COLUMN collect_names boolean NOT NULL DEFAULT false;
ALTER TABLE public.event_questions ADD COLUMN per_person boolean NOT NULL DEFAULT false;
ALTER TABLE public.event_registrations ADD COLUMN arrived_places integer
  CONSTRAINT event_registrations_arrived_places_check CHECK (arrived_places IS NULL OR arrived_places BETWEEN 0 AND 10);

CREATE TABLE public.event_ticket_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position BETWEEN 0 AND 49),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  description text CHECK (description IS NULL OR char_length(description) BETWEEN 1 AND 300),
  price_pence integer CHECK (price_pence IS NULL OR price_pence BETWEEN 1 AND 10000000),
  capacity integer CHECK (capacity IS NULL OR capacity BETWEEN 1 AND 100000),
  counts_toward_capacity boolean NOT NULL DEFAULT true,
  members_only boolean NOT NULL DEFAULT false,
  max_per_booking integer NOT NULL DEFAULT 10 CHECK (max_per_booking BETWEEN 1 AND 10),
  sales_start timestamptz,
  sales_end timestamptz,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT event_ticket_types_sales_window CHECK (sales_start IS NULL OR sales_end IS NULL OR sales_start < sales_end)
);
CREATE INDEX event_ticket_types_event_idx ON public.event_ticket_types (event_id, position) WHERE archived_at IS NULL;
ALTER TABLE public.event_ticket_types ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_ticket_types FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.event_ticket_types TO service_role;

CREATE TABLE public.registration_tickets (
  registration_id uuid NOT NULL REFERENCES public.event_registrations(id) ON DELETE CASCADE,
  ticket_type_id uuid NOT NULL REFERENCES public.event_ticket_types(id) ON DELETE CASCADE,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 10),
  PRIMARY KEY (registration_id, ticket_type_id)
);
CREATE INDEX registration_tickets_type_idx ON public.registration_tickets (ticket_type_id);
ALTER TABLE public.registration_tickets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.registration_tickets FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.registration_tickets TO service_role;

CREATE TABLE public.registration_people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id uuid NOT NULL REFERENCES public.event_registrations(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 10),
  full_name text NOT NULL CHECK (char_length(btrim(full_name)) BETWEEN 1 AND 120),
  ticket_type_id uuid REFERENCES public.event_ticket_types(id) ON DELETE CASCADE,
  answers jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(answers) = 'object'),
  arrived_at timestamptz,
  arrived_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  UNIQUE (registration_id, position)
);
CREATE INDEX registration_people_type_idx ON public.registration_people (ticket_type_id);
ALTER TABLE public.registration_people ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.registration_people FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.registration_people TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Counting

-- The places of a booking that count toward the event's capacity (all of them without ticket lines).
CREATE FUNCTION public.registration_counting_places(_r public.event_registrations) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.registration_tickets x WHERE x.registration_id = _r.id)
    THEN (SELECT coalesce(sum(x.quantity) FILTER (WHERE t.counts_toward_capacity), 0)::integer
          FROM public.registration_tickets x JOIN public.event_ticket_types t ON t.id = x.ticket_type_id
          WHERE x.registration_id = _r.id)
    ELSE _r.places END
$$;

-- As before, with seats = the counting places of the bookings holding a place.
CREATE OR REPLACE FUNCTION public.registration_counts(_event uuid)
RETURNS TABLE(seats integer, waitlisted integer, cancelled integer, attended integer, no_show integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(public.registration_counting_places(r)) FILTER (WHERE r.status IN ('registered', 'attended', 'no_show')), 0)::integer,
         count(*) FILTER (WHERE r.status = 'waitlisted')::integer,
         count(*) FILTER (WHERE r.status = 'cancelled')::integer,
         count(*) FILTER (WHERE r.status = 'attended')::integer,
         count(*) FILTER (WHERE r.status = 'no_show')::integer
  FROM public.event_registrations r WHERE r.event_id = _event
$$;

-- Places booked on a ticket type by bookings holding a place, leaving out one booking (or none).
CREATE FUNCTION public.ticket_type_booked(_type uuid, _except uuid DEFAULT NULL) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(x.quantity), 0)::integer FROM public.registration_tickets x
  JOIN public.event_registrations r ON r.id = x.registration_id
  WHERE x.ticket_type_id = _type AND r.status IN ('registered', 'attended', 'no_show') AND r.id IS DISTINCT FROM _except
$$;

-- Whether a booking (its ticket choice, or its places without ticket types) fits beside the bookings already holding
-- a place, leaving out its own row: room in the event (counting places only) and in each of its ticket types. Decided
-- before the row is written, as status changes send emails.
CREATE FUNCTION public.booking_fits(_e public.events, _except uuid, _tickets jsonb, _places integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (_e.capacity IS NULL
      OR (SELECT coalesce(sum(public.registration_counting_places(o)), 0) FROM public.event_registrations o
          WHERE o.event_id = _e.id AND o.id IS DISTINCT FROM _except AND o.status IN ('registered', 'attended', 'no_show'))
        + CASE WHEN _tickets IS NULL THEN _places
            ELSE (SELECT coalesce(sum(v::integer) FILTER (WHERE t.counts_toward_capacity), 0)
                  FROM jsonb_each_text(_tickets) x(k, v) JOIN public.event_ticket_types t ON t.id = k::uuid) END
        <= _e.capacity)
    AND NOT EXISTS (SELECT 1 FROM jsonb_each_text(coalesce(_tickets, '{}'::jsonb)) x(k, v)
      JOIN public.event_ticket_types t ON t.id = k::uuid
      WHERE t.capacity IS NOT NULL AND public.ticket_type_booked(t.id, _except) + v::integer > t.capacity)
$$;

-- A stored booking's ticket choice ({"<type id>": quantity}), or NULL without ticket lines.
CREATE FUNCTION public.registration_ticket_choice(_registration uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_object_agg(x.ticket_type_id::text, x.quantity) FROM public.registration_tickets x WHERE x.registration_id = _registration
$$;

-- Whether a stored booking fits (the waitlist and guest confirmation).
CREATE FUNCTION public.registration_fits(_r public.event_registrations, _e public.events) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.booking_fits(_e, _r.id, public.registration_ticket_choice(_r.id), _r.places)
$$;

-- The ticket lines of a booking for display: [{ticket_type_id, name, price_pence, quantity}] in the type order.
CREATE FUNCTION public.registration_tickets_json(_registration uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('ticket_type_id', t.id, 'name', t.name, 'price_pence', t.price_pence,
      'quantity', x.quantity) ORDER BY t.position, t.created_at), '[]'::jsonb)
  FROM public.registration_tickets x JOIN public.event_ticket_types t ON t.id = x.ticket_type_id
  WHERE x.registration_id = _registration
$$;

-- The named people of a booking: [{id, position, full_name, ticket_type_id, answers, arrived_at}].
CREATE FUNCTION public.registration_people_json(_registration uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'position', p.position, 'full_name', p.full_name,
      'ticket_type_id', p.ticket_type_id, 'answers', p.answers, 'arrived_at', p.arrived_at) ORDER BY p.position), '[]'::jsonb)
  FROM public.registration_people p WHERE p.registration_id = _registration
$$;

-- A ticket type as JSON (booked = places held on it; for organisers and the forms).
CREATE FUNCTION public.ticket_type_json(_t public.event_ticket_types) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', _t.id, 'position', _t.position, 'name', _t.name, 'description', _t.description,
    'price_pence', _t.price_pence, 'capacity', _t.capacity, 'counts_toward_capacity', _t.counts_toward_capacity,
    'members_only', _t.members_only, 'max_per_booking', _t.max_per_booking, 'sales_start', _t.sales_start,
    'sales_end', _t.sales_end, 'archived', _t.archived_at IS NOT NULL, 'booked', public.ticket_type_booked(_t.id),
    'spots_left', CASE WHEN _t.capacity IS NULL THEN NULL ELSE greatest(_t.capacity - public.ticket_type_booked(_t.id), 0) END,
    'on_sale', (_t.sales_start IS NULL OR _t.sales_start <= now()) AND (_t.sales_end IS NULL OR _t.sales_end > now()))
$$;

-- Whether the signed-in user may book members-only ticket types (volunteers and above).
CREATE FUNCTION public.can_book_members_tickets(_uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _uid IS NOT NULL AND (public.is_member(_uid) OR public.has_role(_uid, 'national_coordinator'))
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Answers: booking questions and per-person questions are checked apart

-- As registration_answers_clean (20261231090000), for one kind of question: the booking's (per_person false) or one
-- person's (per_person true).
CREATE FUNCTION public.registration_answers_clean(_event uuid, _answers jsonb, _per_person boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _q public.event_questions; _v jsonb; _out jsonb := '{}'::jsonb; _s text; _choices jsonb; _other text; _key text;
BEGIN
  _answers := coalesce(_answers, '{}'::jsonb);
  IF jsonb_typeof(_answers) <> 'object' THEN RAISE EXCEPTION 'Invalid answer'; END IF;
  FOR _key IN SELECT jsonb_object_keys(_answers) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.event_questions WHERE id::text = _key AND event_id = _event AND archived_at IS NULL
        AND per_person = _per_person) THEN
      RAISE EXCEPTION 'Invalid answer';
    END IF;
  END LOOP;
  FOR _q IN SELECT * FROM public.event_questions WHERE event_id = _event AND archived_at IS NULL AND per_person = _per_person
      ORDER BY position LOOP
    _v := _answers->(_q.id::text);
    IF _v IS NULL OR jsonb_typeof(_v) = 'null' OR (jsonb_typeof(_v) = 'string' AND btrim(_v #>> '{}') = '') THEN
      IF _q.required THEN RAISE EXCEPTION 'Please answer every required question'; END IF;
      CONTINUE;
    END IF;
    CASE _q.type
      WHEN 'short_text', 'long_text', 'phone', 'email', 'date' THEN
        IF jsonb_typeof(_v) <> 'string' THEN RAISE EXCEPTION 'Invalid answer'; END IF;
        _s := btrim(_v #>> '{}');
        IF (_q.type = 'short_text' AND char_length(_s) > 300) OR (_q.type = 'long_text' AND char_length(_s) > 2000)
          OR (_q.type = 'phone' AND _s !~ '^\+?[0-9 ()-]{5,40}$')
          OR (_q.type = 'email' AND (char_length(_s) > 254 OR _s !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'))
          OR (_q.type = 'date' AND _s !~ '^\d{4}-\d{2}-\d{2}$') THEN
          RAISE EXCEPTION 'Invalid answer';
        END IF;
        IF _q.type = 'date' THEN
          BEGIN
            PERFORM _s::date;
          EXCEPTION WHEN others THEN
            RAISE EXCEPTION 'Invalid answer';
          END;
        END IF;
        IF _q.type = 'email' THEN _s := lower(_s); END IF;
        _v := to_jsonb(_s);
      WHEN 'number' THEN
        IF jsonb_typeof(_v) <> 'number' OR abs((_v #>> '{}')::numeric) > 1e9 THEN RAISE EXCEPTION 'Invalid answer'; END IF;
      WHEN 'checkbox' THEN
        IF jsonb_typeof(_v) <> 'boolean' THEN RAISE EXCEPTION 'Invalid answer'; END IF;
        IF _q.required AND NOT (_v #>> '{}')::boolean THEN RAISE EXCEPTION 'Please answer every required question'; END IF;
      WHEN 'single_choice' THEN
        IF jsonb_typeof(_v) = 'string' THEN
          IF NOT _q.options @> jsonb_build_array(_v) THEN RAISE EXCEPTION 'Invalid answer'; END IF;
        ELSIF jsonb_typeof(_v) = 'object' AND _q.allow_other AND jsonb_typeof(_v->'other') = 'string'
          AND char_length(btrim(_v->>'other')) BETWEEN 1 AND 300 AND (SELECT count(*) FROM jsonb_object_keys(_v)) = 1 THEN
          _v := jsonb_build_object('other', btrim(_v->>'other'));
        ELSE
          RAISE EXCEPTION 'Invalid answer';
        END IF;
      WHEN 'multiple_choice' THEN
        IF jsonb_typeof(_v) <> 'object' THEN RAISE EXCEPTION 'Invalid answer'; END IF;
        _choices := coalesce(_v->'choices', '[]'::jsonb);
        _other := nullif(btrim(coalesce(_v->>'other', '')), '');
        IF jsonb_typeof(_choices) <> 'array' OR NOT (_q.options @> _choices)
          OR (SELECT count(*) FROM jsonb_object_keys(_v) k WHERE k NOT IN ('choices', 'other')) > 0
          OR (_other IS NOT NULL AND (NOT _q.allow_other OR char_length(_other) > 300)) THEN
          RAISE EXCEPTION 'Invalid answer';
        END IF;
        SELECT coalesce(jsonb_agg(o ORDER BY i), '[]'::jsonb) INTO _choices
        FROM jsonb_array_elements(_q.options) WITH ORDINALITY x(o, i) WHERE _choices @> jsonb_build_array(o);
        IF jsonb_array_length(_choices) = 0 AND _other IS NULL THEN
          IF _q.required THEN RAISE EXCEPTION 'Please answer every required question'; END IF;
          CONTINUE;
        END IF;
        _v := jsonb_build_object('choices', _choices, 'other', _other);
    END CASE;
    _out := _out || jsonb_build_object(_q.id::text, _v);
  END LOOP;
  RETURN _out;
END $$;

-- The booking's answers (as before; per-person questions are answered per person, or not asked).
CREATE OR REPLACE FUNCTION public.registration_answers_clean(_event uuid, _answers jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.registration_answers_clean(_event, _answers, false)
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- A booking's tickets and people

-- The ticket choice of a booking ({"<type id>": quantity}), checked: NULL for an event without ticket types (the
-- choice must then be empty). Every type is the event's, not archived, on sale, within its max per booking and
-- members-only types only for members; the total is 1 to the event's max places per booking.
CREATE FUNCTION public.registration_tickets_clean(_e public.events, _tickets jsonb, _members boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _out jsonb := '{}'::jsonb; _k text; _v jsonb; _t public.event_ticket_types; _n integer; _total integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.event_ticket_types WHERE event_id = _e.id AND archived_at IS NULL) THEN
    IF _tickets IS NOT NULL AND jsonb_typeof(_tickets) <> 'null' AND _tickets <> '{}'::jsonb THEN RAISE EXCEPTION 'Invalid tickets'; END IF;
    RETURN NULL;
  END IF;
  IF _tickets IS NULL OR jsonb_typeof(_tickets) <> 'object' THEN RAISE EXCEPTION 'Please choose your tickets'; END IF;
  FOR _k, _v IN SELECT key, value FROM jsonb_each(_tickets) LOOP
    IF _k !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR jsonb_typeof(_v) <> 'number'
       OR (_v #>> '{}') !~ '^\d{1,2}$' THEN
      RAISE EXCEPTION 'Invalid tickets';
    END IF;
    _n := (_v #>> '{}')::integer;
    CONTINUE WHEN _n = 0;
    SELECT * INTO _t FROM public.event_ticket_types WHERE id = _k::uuid AND event_id = _e.id AND archived_at IS NULL;
    IF NOT FOUND OR (_t.members_only AND NOT _members) THEN RAISE EXCEPTION 'Invalid tickets'; END IF;
    IF NOT ((_t.sales_start IS NULL OR _t.sales_start <= now()) AND (_t.sales_end IS NULL OR _t.sales_end > now())) THEN
      RAISE EXCEPTION 'Ticket sales are closed';
    END IF;
    IF _n > _t.max_per_booking THEN RAISE EXCEPTION 'Too many tickets of one type'; END IF;
    _out := _out || jsonb_build_object(_t.id::text, _n);
    _total := _total + _n;
  END LOOP;
  IF _total = 0 THEN RAISE EXCEPTION 'Please choose your tickets'; END IF;
  IF _total > _e.max_places THEN RAISE EXCEPTION 'Invalid number of places'; END IF;
  RETURN _out;
END $$;

-- The people of a booking, checked: '[]' unless the event collects names; then one entry per place
-- ([{name, ticket_type_id, answers}]), whose ticket types add up to the ticket choice, and the per-person answers.
CREATE FUNCTION public.registration_people_clean(_e public.events, _tickets jsonb, _places integer, _people jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _out jsonb := '[]'::jsonb; _p jsonb; _i integer := 0; _name text; _type text; _counts jsonb := '{}'::jsonb;
BEGIN
  IF NOT _e.collect_names THEN
    IF _people IS NOT NULL AND jsonb_typeof(_people) <> 'null' AND _people <> '[]'::jsonb THEN RAISE EXCEPTION 'Invalid people'; END IF;
    RETURN '[]'::jsonb;
  END IF;
  IF _people IS NULL OR jsonb_typeof(_people) <> 'array' OR jsonb_array_length(_people) <> _places THEN
    RAISE EXCEPTION 'Please name every person';
  END IF;
  FOR _p IN SELECT value FROM jsonb_array_elements(_people) LOOP
    _i := _i + 1;
    IF jsonb_typeof(_p) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(_p) k WHERE k NOT IN ('name', 'ticket_type_id', 'answers')) THEN
      RAISE EXCEPTION 'Invalid people';
    END IF;
    _name := btrim(coalesce(_p ->> 'name', ''));
    IF char_length(_name) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'Please name every person'; END IF;
    _type := nullif(_p ->> 'ticket_type_id', '');
    IF (_tickets IS NULL) <> (_type IS NULL) OR (_type IS NOT NULL AND NOT _tickets ? lower(_type)) THEN
      RAISE EXCEPTION 'Invalid people';
    END IF;
    IF _type IS NOT NULL THEN
      _type := lower(_type);
      _counts := _counts || jsonb_build_object(_type, coalesce((_counts ->> _type)::integer, 0) + 1);
    END IF;
    _out := _out || jsonb_build_array(jsonb_build_object('position', _i, 'full_name', _name, 'ticket_type_id', _type,
      'answers', public.registration_answers_clean(_e.id, _p -> 'answers', true)));
  END LOOP;
  IF _tickets IS NOT NULL AND _counts <> _tickets THEN RAISE EXCEPTION 'Invalid people'; END IF;
  RETURN _out;
END $$;

-- Stores a booking's tickets and people (replacing earlier ones) and its total places.
CREATE FUNCTION public.registration_booking_save(_registration uuid, _tickets jsonb, _people jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM public.registration_tickets WHERE registration_id = _registration;
  DELETE FROM public.registration_people WHERE registration_id = _registration;
  IF _tickets IS NOT NULL THEN
    INSERT INTO public.registration_tickets (registration_id, ticket_type_id, quantity)
    SELECT _registration, k::uuid, v::integer FROM jsonb_each_text(_tickets) x(k, v);
    UPDATE public.event_registrations SET places = (SELECT sum(v::integer) FROM jsonb_each_text(_tickets) x(k, v))
    WHERE id = _registration;
  END IF;
  INSERT INTO public.registration_people (registration_id, position, full_name, ticket_type_id, answers)
  SELECT _registration, (p ->> 'position')::integer, p ->> 'full_name', (p ->> 'ticket_type_id')::uuid, p -> 'answers'
  FROM jsonb_array_elements(coalesce(_people, '[]'::jsonb)) p;
END $$;

-- The total places of a checked ticket choice (NULL without ticket types).
CREATE FUNCTION public.ticket_total(_tickets jsonb) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN _tickets IS NULL THEN NULL ELSE (SELECT sum(v::integer)::integer FROM jsonb_each_text(_tickets) x(k, v)) END
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Booking (members and guests), guest confirmation and the waitlist: as before, with tickets and people

DROP FUNCTION public.register_for_event(uuid, boolean, jsonb);
CREATE FUNCTION public.register_for_event(p_event_id uuid, p_show_name boolean DEFAULT true, p_answers jsonb DEFAULT NULL,
  p_tickets jsonb DEFAULT NULL, p_people jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _uid uuid := auth.uid(); _e public.events; _r public.event_registrations; _existing boolean; _status text; _clean jsonb;
  _tickets jsonb; _people jsonb; _places integer;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  PERFORM id FROM public.profiles WHERE id = _uid FOR UPDATE;
  SELECT * INTO _e FROM public.events WHERE id = p_event_id FOR UPDATE;
  IF NOT FOUND OR _e.series_template OR NOT public.can_view_event(p_event_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO _r FROM public.event_registrations WHERE event_id = p_event_id AND user_id = _uid FOR UPDATE;
  _existing := FOUND;
  IF _existing AND _r.status <> 'cancelled' THEN RETURN public.registration_result(_r); END IF;  -- idempotent
  IF _e.status <> 'published' OR NOT _e.registration_enabled
     OR EXISTS (SELECT 1 FROM public.event_deletion_jobs WHERE event_id = p_event_id) THEN RAISE EXCEPTION 'Registration is closed'; END IF;
  IF coalesce(public.event_ends(_e) <= now(), true) THEN RAISE EXCEPTION 'Event has ended'; END IF;
  _clean := public.registration_answers_clean(p_event_id, p_answers);
  _tickets := public.registration_tickets_clean(_e, p_tickets, public.can_book_members_tickets(_uid));
  _places := coalesce(public.ticket_total(_tickets), 1);
  _people := public.registration_people_clean(_e, _tickets, _places, p_people);
  _status := CASE WHEN public.booking_fits(_e, CASE WHEN _existing THEN _r.id END, _tickets, _places)
             THEN 'registered' ELSE 'waitlisted' END;
  IF _existing THEN
    UPDATE public.event_registrations SET status = _status, registered_at = clock_timestamp(), cancelled_at = NULL,
      show_name = _r.show_name AND coalesce(p_show_name, true), notice = NULL, notice_seen_at = NULL,
      attendance_marked_by = NULL, attendance_marked_at = NULL, arrived_places = NULL, places = _places
    WHERE id = _r.id RETURNING * INTO _r;
  ELSE
    INSERT INTO public.event_registrations (event_id, user_id, status, show_name, places)
    VALUES (p_event_id, _uid, _status, coalesce(p_show_name, true), _places) RETURNING * INTO _r;
  END IF;
  PERFORM public.registration_answers_save(_r.id, _clean);
  PERFORM public.registration_booking_save(_r.id, _tickets, _people);
  RETURN public.registration_result(_r);
END $$;
REVOKE ALL ON FUNCTION public.register_for_event(uuid, boolean, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_for_event(uuid, boolean, jsonb, jsonb, jsonb) TO authenticated;

-- Guest registration: as in 20270101090000_mailing_list.sql, plus tickets and people.
DROP FUNCTION public.guest_register(uuid, text, text, text, integer, boolean, jsonb, uuid);
CREATE FUNCTION public.guest_register(p_event uuid, p_name text, p_email text, p_phone text, p_places integer, p_keep_informed boolean,
  p_answers jsonb DEFAULT NULL, p_keep_informed_branch uuid DEFAULT NULL, p_tickets jsonb DEFAULT NULL, p_people jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _email text := lower(btrim(coalesce(p_email, ''))); _name text := btrim(coalesce(p_name, ''));
  _phone text := nullif(btrim(coalesce(p_phone, '')), ''); _r public.event_registrations; _id uuid; _clean jsonb; _branch uuid;
  _tickets jsonb; _people jsonb; _places integer;
BEGIN
  IF char_length(_name) NOT BETWEEN 1 AND 120 OR char_length(_email) > 254 OR _email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     OR char_length(coalesce(_phone, '')) > 40 THEN RAISE EXCEPTION 'Invalid guest details'; END IF;
  SELECT * INTO _e FROM public.events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND OR NOT public.guest_event_open(_e) THEN RAISE EXCEPTION 'Registration is closed'; END IF;
  -- Guests never book members-only ticket types; with ticket types the places are the tickets' total.
  _tickets := public.registration_tickets_clean(_e, p_tickets, false);
  _places := coalesce(public.ticket_total(_tickets), p_places);
  IF coalesce(_places, 0) NOT BETWEEN 1 AND _e.max_places THEN RAISE EXCEPTION 'Invalid number of places'; END IF;
  IF coalesce(p_keep_informed, false) AND _e.scope = 'national' THEN
    IF p_keep_informed_branch IS NULL THEN RAISE EXCEPTION 'Please choose a branch'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_keep_informed_branch AND deleted_at IS NULL) THEN
      RAISE EXCEPTION 'Branch not found';
    END IF;
    _branch := p_keep_informed_branch;
  END IF;
  _clean := public.registration_answers_clean(p_event, p_answers);
  _people := public.registration_people_clean(_e, _tickets, _places, p_people);
  IF (SELECT count(*) FROM public.email_outbox o JOIN public.event_guests g ON g.registration_id = o.registration_id
      WHERE g.email = _email AND o.created_at > now() - interval '1 hour') >= 3 THEN
    RETURN jsonb_build_object('registration_id', NULL, 'action', 'throttled');
  END IF;
  SELECT r.* INTO _r FROM public.event_registrations r JOIN public.event_guests g ON g.registration_id = r.id
  WHERE g.event_id = p_event AND g.email = _email FOR UPDATE OF r;
  IF FOUND AND _r.status IN ('registered', 'waitlisted', 'attended', 'no_show') THEN
    -- Already registered: send the confirmation (with the cancel link) again; the answers are not changed.
    IF _r.status IN ('registered', 'waitlisted') THEN
      PERFORM public.enqueue_email('registration_confirmed', _r.id, NULL, p_event, jsonb_build_object('status', _r.status, 'resent', true));
    END IF;
    RETURN jsonb_build_object('registration_id', _r.id, 'action', 'already');
  ELSIF FOUND THEN
    UPDATE public.event_registrations SET status = 'pending', places = _places, registered_at = clock_timestamp(), cancelled_at = NULL,
      attendance_marked_by = NULL, attendance_marked_at = NULL, arrived_places = NULL WHERE id = _r.id;
    UPDATE public.event_guests SET full_name = _name, phone = _phone, keep_informed = coalesce(p_keep_informed, false),
      keep_informed_branch_id = _branch, confirmed_at = NULL, updated_at = now() WHERE registration_id = _r.id;
    _id := _r.id;
  ELSE
    INSERT INTO public.event_registrations (event_id, user_id, status, show_name, places, guest)
    VALUES (p_event, NULL, 'pending', false, _places, true) RETURNING id INTO _id;
    INSERT INTO public.event_guests (registration_id, event_id, full_name, email, phone, keep_informed, keep_informed_branch_id)
    VALUES (_id, p_event, _name, _email, _phone, coalesce(p_keep_informed, false), _branch);
  END IF;
  PERFORM public.registration_answers_save(_id, _clean);
  PERFORM public.registration_booking_save(_id, _tickets, _people);
  PERFORM public.enqueue_email('guest_confirm', _id, NULL, p_event, '{}'::jsonb);
  RETURN jsonb_build_object('registration_id', _id, 'action', 'confirm_sent');
END $$;
REVOKE ALL ON FUNCTION public.guest_register(uuid, text, text, text, integer, boolean, jsonb, uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guest_register(uuid, text, text, text, integer, boolean, jsonb, uuid, jsonb, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.guest_confirm(p_registration uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _event uuid; _e public.events; _r public.event_registrations; _g public.event_guests; _status text; _sub uuid; _branches uuid[];
BEGIN
  SELECT event_id INTO _event FROM public.event_registrations WHERE id = p_registration AND guest;
  IF NOT FOUND THEN RAISE EXCEPTION 'Link is no longer valid'; END IF;
  SELECT * INTO _e FROM public.events WHERE id = _event FOR UPDATE;
  SELECT * INTO _r FROM public.event_registrations WHERE id = p_registration FOR UPDATE;
  SELECT * INTO _g FROM public.event_guests WHERE registration_id = p_registration FOR UPDATE;
  IF _r.status <> 'pending' THEN
    RETURN public.registration_result(_r) || jsonb_build_object('event_id', _event);
  END IF;
  IF _r.registered_at < now() - interval '48 hours' THEN RAISE EXCEPTION 'Link is no longer valid'; END IF;
  IF NOT public.guest_event_open(_e) THEN RAISE EXCEPTION 'Registration is closed'; END IF;
  UPDATE public.event_guests SET confirmed_at = now(), updated_at = now() WHERE registration_id = p_registration;
  _status := CASE WHEN public.registration_fits(_r, _e) THEN 'registered' ELSE 'waitlisted' END;
  UPDATE public.event_registrations SET status = _status, registered_at = clock_timestamp() WHERE id = p_registration RETURNING * INTO _r;
  _branches := public.keep_informed_branches(_e, _g.keep_informed_branch_id);
  IF _g.keep_informed AND cardinality(_branches) > 0 THEN
    INSERT INTO public.subscribers AS s (email, full_name, consent_at, source, confirmed_at)
    VALUES (_g.email, _g.full_name, _g.updated_at, 'event_registration', now())
    ON CONFLICT (email) DO UPDATE SET confirmed_at = coalesce(s.confirmed_at, now()), unsubscribed_at = NULL,
      consent_at = CASE WHEN s.unsubscribed_at IS NOT NULL OR s.confirmed_at IS NULL THEN excluded.consent_at ELSE s.consent_at END,
      full_name = coalesce(s.full_name, excluded.full_name), updated_at = now()
    RETURNING id INTO _sub;
    INSERT INTO public.subscriber_branches (subscriber_id, branch_id) SELECT _sub, b FROM unnest(_branches) b ON CONFLICT DO NOTHING;
    PERFORM public.subscriber_history_backfill(_sub);
  END IF;
  RETURN public.registration_result(_r) || jsonb_build_object('event_id', _event);
END $$;

CREATE OR REPLACE FUNCTION public.promote_waitlist(_event uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _n integer := 0; _r public.event_registrations;
BEGIN
  SELECT * INTO _e FROM public.events WHERE id = _event;
  IF NOT FOUND OR _e.deleted_at IS NOT NULL OR _e.status <> 'published' OR _e.series_template
     OR coalesce(public.event_starts(_e) <= now(), true) THEN RETURN 0; END IF;
  LOOP
    SELECT * INTO _r FROM public.event_registrations WHERE event_id = _event AND status = 'waitlisted'
      ORDER BY registered_at, id LIMIT 1 FOR UPDATE;
    EXIT WHEN NOT FOUND;
    -- First come, first served: the first waiting booking must fit (event and its ticket types) before any later one.
    EXIT WHEN NOT public.registration_fits(_r, _e);
    UPDATE public.event_registrations SET status = 'registered',
      notice = CASE WHEN guest THEN NULL ELSE 'promoted' END, notice_seen_at = NULL WHERE id = _r.id;
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $$;

-- Check-in of a whole booking (as in 20270105090000), now recording every place as arrived.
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
    attendance_marked_at = CASE WHEN p_status = 'registered' THEN NULL ELSE now() END,
    arrived_places = CASE WHEN p_status = 'attended' THEN _r.places END
  WHERE id = _r.id;
  -- Checking a whole booking in marks every named person arrived; undo and no-show clear them.
  UPDATE public.registration_people SET arrived_at = CASE WHEN p_status = 'attended' THEN coalesce(arrived_at, now()) END,
    arrived_by = CASE WHEN p_status = 'attended' THEN coalesce(arrived_by, _uid) END
  WHERE registration_id = _r.id;
END $$;

-- Group check-in: how many of a booking's places arrived (default all), or which named people. 0 undoes the
-- check-in; the remaining places can arrive later with the same QR code. Same rights and window as mark_attendance.
CREATE FUNCTION public.check_in_places(p_registration uuid, p_places integer DEFAULT NULL, p_people uuid[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _uid uuid := auth.uid(); _event uuid; _e public.events; _r public.event_registrations; _n integer;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  PERFORM id FROM public.profiles WHERE id = _uid FOR UPDATE;
  SELECT event_id INTO _event FROM public.event_registrations WHERE id = p_registration;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO _e FROM public.events WHERE id = _event FOR UPDATE;
  IF _e.deleted_at IS NOT NULL OR NOT public.can_view_attendees(_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF coalesce(public.check_in_opens(_e) > now(), true) THEN RAISE EXCEPTION 'Event has not started'; END IF;
  SELECT * INTO _r FROM public.event_registrations WHERE id = p_registration FOR UPDATE;
  IF _r.status NOT IN ('registered', 'attended', 'no_show') THEN RAISE EXCEPTION 'Invalid attendance status'; END IF;
  IF p_people IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM unnest(p_people) i WHERE NOT EXISTS (SELECT 1 FROM public.registration_people p
        WHERE p.id = i AND p.registration_id = _r.id)) THEN
      RAISE EXCEPTION 'Invalid people';
    END IF;
    UPDATE public.registration_people SET
      arrived_at = CASE WHEN id = ANY (p_people) THEN coalesce(arrived_at, now()) END,
      arrived_by = CASE WHEN id = ANY (p_people) THEN coalesce(arrived_by, _uid) END
    WHERE registration_id = _r.id;
    _n := (SELECT count(*) FROM public.registration_people WHERE registration_id = _r.id AND arrived_at IS NOT NULL);
  ELSE
    _n := coalesce(p_places, _r.places);
    IF _n NOT BETWEEN 0 AND _r.places THEN RAISE EXCEPTION 'Invalid number of places'; END IF;
  END IF;
  UPDATE public.event_registrations SET
    status = CASE WHEN _n > 0 THEN 'attended' ELSE 'registered' END,
    arrived_places = CASE WHEN _n > 0 THEN _n END,
    attendance_marked_by = CASE WHEN _n > 0 THEN _uid END,
    attendance_marked_at = CASE WHEN _n = 0 THEN NULL WHEN _r.status = 'attended' THEN _r.attendance_marked_at ELSE now() END
  WHERE id = _r.id RETURNING * INTO _r;
  RETURN jsonb_build_object('registration_id', _r.id, 'status', _r.status, 'places', _r.places, 'arrived_places', _r.arrived_places,
    'people', public.registration_people_json(_r.id));
END $$;
REVOKE ALL ON FUNCTION public.check_in_places(uuid, integer, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_in_places(uuid, integer, uuid[]) TO authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Organisers: ticket types and "Collect each person's name"

-- The event's ticket settings for its editors (archived types only while they still hold bookings).
CREATE FUNCTION public.get_event_ticket_settings(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events;
BEGIN
  SELECT * INTO _e FROM public.events WHERE id = p_event;
  IF NOT FOUND OR NOT public.can_manage_event(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN jsonb_build_object('collect_names', _e.collect_names, 'max_places', _e.max_places,
    'types', (SELECT coalesce(jsonb_agg(public.ticket_type_json(t) ORDER BY t.archived_at IS NOT NULL, t.position, t.created_at), '[]'::jsonb)
      FROM public.event_ticket_types t WHERE t.event_id = p_event
        AND (t.archived_at IS NULL OR EXISTS (SELECT 1 FROM public.registration_tickets x WHERE x.ticket_type_id = t.id))));
END $$;

-- Saves the ticket types (the full list, in order; an id keeps a type, types left out are archived when booked,
-- else deleted) and the "collect names" setting. A capacity can never go below the places already booked on that type.
-- The first type added to an event with bookings brings a free "General admission" type holding those bookings.
CREATE FUNCTION public.set_event_ticket_settings(p_event uuid, p_collect_names boolean, p_types jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _item jsonb; _pos integer := 0; _id uuid; _keep uuid[] := '{}'; _name text; _desc text;
  _price integer; _cap integer; _max integer; _start timestamptz; _end timestamptz; _had boolean; _ga uuid;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM id FROM public.profiles WHERE id = auth.uid() FOR UPDATE;
  SELECT * INTO _e FROM public.events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND OR _e.deleted_at IS NOT NULL OR _e.past_record OR _e.series_template OR NOT public.can_manage_event(p_event) THEN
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
       OR (_start IS NOT NULL AND _end IS NOT NULL AND _start >= _end) THEN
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
  UPDATE public.events SET collect_names = p_collect_names WHERE id = p_event AND collect_names IS DISTINCT FROM p_collect_names;
  RETURN public.get_event_ticket_settings(p_event);
END $$;

-- What a signed-in member may book: the event's ticket types on show to them (members-only types for members only),
-- with places left and sale state, the "collect names" setting and the per-person questions.
CREATE FUNCTION public.get_event_ticket_options(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _uid uuid := auth.uid(); _e public.events;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _e FROM public.events WHERE id = p_event;
  IF NOT FOUND OR _e.series_template OR NOT public.can_view_event(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN public.ticket_options_json(_e, public.can_book_members_tickets(_uid));
END $$;

-- The same for the guest form (service role): public types only, of a public event open to guests.
CREATE FUNCTION public.guest_event_ticket_options(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events;
BEGIN
  SELECT * INTO _e FROM public.events WHERE id = p_event;
  IF NOT FOUND OR NOT public.is_public_event(_e) OR _e.status <> 'published' THEN RETURN NULL; END IF;
  RETURN public.ticket_options_json(_e, false);
END $$;

CREATE FUNCTION public.ticket_options_json(_e public.events, _members boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('collect_names', _e.collect_names, 'max_places', _e.max_places,
    'types', (SELECT coalesce(jsonb_agg(public.ticket_type_json(t) - 'booked' ORDER BY t.position, t.created_at), '[]'::jsonb)
      FROM public.event_ticket_types t WHERE t.event_id = _e.id AND t.archived_at IS NULL AND (_members OR NOT t.members_only)),
    'person_questions', (SELECT coalesce(jsonb_agg(public.event_question_json(q) ORDER BY q.position), '[]'::jsonb)
      FROM public.event_questions q WHERE q.event_id = _e.id AND q.archived_at IS NULL AND q.per_person AND _e.collect_names))
$$;

REVOKE ALL ON FUNCTION public.get_event_ticket_settings(uuid), public.set_event_ticket_settings(uuid, boolean, jsonb),
  public.get_event_ticket_options(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_event_ticket_settings(uuid), public.set_event_ticket_settings(uuid, boolean, jsonb),
  public.get_event_ticket_options(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.guest_event_ticket_options(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guest_event_ticket_options(uuid) TO service_role;
-- Internal helpers: only the functions above call them.
REVOKE ALL ON FUNCTION public.registration_counting_places(public.event_registrations), public.ticket_type_booked(uuid, uuid),
  public.booking_fits(public.events, uuid, jsonb, integer), public.registration_ticket_choice(uuid),
  public.registration_fits(public.event_registrations, public.events), public.registration_tickets_json(uuid),
  public.registration_people_json(uuid), public.ticket_type_json(public.event_ticket_types), public.can_book_members_tickets(uuid),
  public.registration_answers_clean(uuid, jsonb, boolean), public.registration_tickets_clean(public.events, jsonb, boolean),
  public.registration_people_clean(public.events, jsonb, integer, jsonb), public.registration_booking_save(uuid, jsonb, jsonb),
  public.ticket_total(jsonb), public.ticket_options_json(public.events, boolean)
  FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Questions: "Ask for each person" (per_person)

CREATE OR REPLACE FUNCTION public.event_question_json(_q public.event_questions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object('id', _q.id, 'position', _q.position, 'type', _q.type, 'label', _q.label, 'help', _q.help,
    'required', _q.required, 'options', _q.options, 'allow_other', _q.allow_other, 'per_person', _q.per_person)
$$;

CREATE OR REPLACE FUNCTION public.set_event_questions(p_event uuid, p_questions jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _item jsonb; _pos integer := 0; _id uuid; _keep uuid[] := '{}'; _type text; _label text;
  _help text; _options jsonb; _other boolean; _old public.event_questions; _opt jsonb; _per boolean;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM id FROM public.profiles WHERE id = auth.uid() FOR UPDATE;
  SELECT * INTO _e FROM public.events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND OR _e.deleted_at IS NOT NULL OR _e.past_record OR NOT public.can_manage_event(p_event) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  IF p_questions IS NULL OR jsonb_typeof(p_questions) <> 'array' OR jsonb_array_length(p_questions) > 30 THEN
    RAISE EXCEPTION 'Invalid questions';
  END IF;
  FOR _item IN SELECT value FROM jsonb_array_elements(p_questions) LOOP
    IF jsonb_typeof(_item) <> 'object' THEN RAISE EXCEPTION 'Invalid questions'; END IF;
    _type := _item->>'type';
    _label := btrim(coalesce(_item->>'label', ''));
    _help := nullif(btrim(coalesce(_item->>'help', '')), '');
    _other := coalesce((_item->>'allow_other')::boolean, false);
    _per := coalesce((_item->>'per_person')::boolean, false);
    _options := CASE WHEN _type IN ('single_choice', 'multiple_choice') THEN coalesce(_item->'options', '[]'::jsonb) ELSE '[]'::jsonb END;
    IF _type IS NULL OR _type NOT IN ('short_text', 'long_text', 'single_choice', 'multiple_choice', 'checkbox', 'number', 'phone',
        'email', 'date')
      OR char_length(_label) NOT BETWEEN 1 AND 300 OR char_length(coalesce(_help, '')) > 500
      OR jsonb_typeof(_options) <> 'array' THEN
      RAISE EXCEPTION 'Invalid questions';
    END IF;
    IF _type IN ('single_choice', 'multiple_choice') THEN
      IF jsonb_array_length(_options) NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'Invalid questions'; END IF;
      FOR _opt IN SELECT value FROM jsonb_array_elements(_options) LOOP
        IF jsonb_typeof(_opt) <> 'string' OR char_length(btrim(_opt #>> '{}')) NOT BETWEEN 1 AND 100 THEN
          RAISE EXCEPTION 'Invalid questions';
        END IF;
      END LOOP;
      SELECT jsonb_agg(to_jsonb(btrim(v #>> '{}')) ORDER BY o) INTO _options FROM jsonb_array_elements(_options) WITH ORDINALITY x(v, o);
      IF (SELECT count(DISTINCT lower(v #>> '{}')) FROM jsonb_array_elements(_options) v) <> jsonb_array_length(_options) THEN
        RAISE EXCEPTION 'Invalid questions';
      END IF;
    ELSE
      _other := false;
    END IF;
    _id := nullif(_item->>'id', '')::uuid;
    IF _id IS NOT NULL THEN
      SELECT * INTO _old FROM public.event_questions WHERE id = _id AND event_id = p_event AND archived_at IS NULL FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Invalid questions'; END IF;
      IF _old.type <> _type AND EXISTS (SELECT 1 FROM public.registration_answers WHERE question_id = _id) THEN
        RAISE EXCEPTION 'A question with answers cannot change type';
      END IF;
      -- Booking answers and per-person answers are stored apart: a question with answers keeps its kind.
      IF _old.per_person <> _per AND (EXISTS (SELECT 1 FROM public.registration_answers WHERE question_id = _id)
          OR EXISTS (SELECT 1 FROM public.registration_people p JOIN public.event_registrations r ON r.id = p.registration_id
            WHERE r.event_id = p_event AND p.answers ? _id::text)) THEN
        RAISE EXCEPTION 'A question with answers cannot change type';
      END IF;
      UPDATE public.event_questions SET position = _pos, type = _type, label = _label, help = _help,
        required = coalesce((_item->>'required')::boolean, false), options = _options, allow_other = _other, per_person = _per,
        updated_at = now()
      WHERE id = _id;
    ELSE
      INSERT INTO public.event_questions (event_id, position, type, label, help, required, options, allow_other, per_person)
      VALUES (p_event, _pos, _type, _label, _help, coalesce((_item->>'required')::boolean, false), _options, _other, _per)
      RETURNING id INTO _id;
    END IF;
    IF _id = ANY (_keep) THEN RAISE EXCEPTION 'Invalid questions'; END IF;
    _keep := _keep || _id;
    _pos := _pos + 1;
  END LOOP;
  UPDATE public.event_questions q SET archived_at = now(), updated_at = now()
  WHERE q.event_id = p_event AND q.archived_at IS NULL AND NOT (q.id = ANY (_keep))
    AND (EXISTS (SELECT 1 FROM public.registration_answers a WHERE a.question_id = q.id)
      OR EXISTS (SELECT 1 FROM public.registration_people p JOIN public.event_registrations r ON r.id = p.registration_id
        WHERE r.event_id = p_event AND p.answers ? q.id::text));
  DELETE FROM public.event_questions q
  WHERE q.event_id = p_event AND q.archived_at IS NULL AND NOT (q.id = ANY (_keep));
  RETURN public.event_questions_json(p_event);
END $$;


-- ---------------------------------------------------------------------------------------------------------------
-- Reads: tickets, people and arrived places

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
        'arrived_places', r.arrived_places)
        ORDER BY CASE r.status WHEN 'registered' THEN 0 WHEN 'attended' THEN 0 WHEN 'no_show' THEN 0 WHEN 'waitlisted' THEN 1 ELSE 2 END,
          r.registered_at, r.id), '[]'::jsonb)
      FROM public.event_registrations r
      LEFT JOIN public.profiles p ON p.id = r.user_id
      LEFT JOIN public.event_guests g ON g.registration_id = r.id
      LEFT JOIN public.profiles m ON m.id = r.attendance_marked_by
      WHERE r.event_id = p_event AND r.status <> 'pending'));
END $$;

CREATE OR REPLACE FUNCTION public.get_event_registration_summary(p_event_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _uid uuid := auth.uid(); _e public.events; _c record; _mine public.event_registrations; _names boolean;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _e FROM public.events WHERE id = p_event_id;
  IF NOT FOUND OR _e.series_template OR NOT public.can_view_event(p_event_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO _c FROM public.registration_counts(p_event_id);
  SELECT * INTO _mine FROM public.event_registrations WHERE event_id = p_event_id AND user_id = _uid;
  _names := public.registrant_names_visible(p_event_id);
  RETURN jsonb_build_object(
    'capacity', _e.capacity, 'registration_enabled', _e.registration_enabled,
    'registered_count', _c.seats, 'waitlisted_count', _c.waitlisted,
    'spots_left', CASE WHEN _e.capacity IS NULL THEN NULL ELSE greatest(_e.capacity - _c.seats, 0) END,
    'over_capacity', _e.capacity IS NOT NULL AND _c.seats > _e.capacity,
    'my_registration_id', _mine.id, 'my_status', _mine.status, 'my_show_name', coalesce(_mine.show_name, false),
    'my_waitlist_position', CASE WHEN _mine.id IS NULL THEN NULL ELSE public.registration_position(_mine) END,
    'my_places', _mine.places,
    'my_tickets', CASE WHEN _mine.id IS NULL THEN '[]'::jsonb ELSE public.registration_tickets_json(_mine.id) END,
    'my_people', CASE WHEN _mine.id IS NULL THEN '[]'::jsonb ELSE public.registration_people_json(_mine.id) END,
    'names_visible', _names,
    'names', CASE WHEN _names THEN public.registration_public_names(p_event_id) ELSE '[]'::jsonb END);
END $$;

CREATE OR REPLACE FUNCTION public.email_event_context(p_registration uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('registration', jsonb_build_object('id', r.id, 'status', r.status, 'places', r.places, 'guest', r.guest,
      'waitlist_position', public.registration_position(r), 'ics_offset', r.ics_offset,
      'tickets', public.registration_tickets_json(r.id)),
    'event', to_jsonb(e) - 'created_by' - 'deleted_by', 'branch', b.name, 'region', rg.name)
  FROM public.event_registrations r JOIN public.events e ON e.id = r.event_id
  LEFT JOIN public.branches b ON b.id = e.branch_id LEFT JOIN public.regions rg ON rg.id = e.region_id
  WHERE r.id = p_registration
$$;

CREATE OR REPLACE FUNCTION public.guest_registration_view(p_registration uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('registration_id', r.id, 'status', r.status, 'places', r.places, 'full_name', coalesce(g.full_name, p.full_name),
    'waitlist_position', public.registration_position(r), 'tickets', public.registration_tickets_json(r.id),
    'event', CASE WHEN public.is_public_event(e) THEN public.public_event_json(e) END,
    'online_url', CASE WHEN public.is_public_event(e) AND e.status = 'published' AND e.location_type = 'online'
      AND r.status IN ('registered', 'attended', 'no_show') AND (g.confirmed_at IS NOT NULL OR NOT r.guest) THEN e.online_url END)
  FROM public.event_registrations r JOIN public.events e ON e.id = r.event_id
  LEFT JOIN public.event_guests g ON g.registration_id = r.id
  LEFT JOIN public.profiles p ON p.id = r.user_id AND NOT r.guest
  WHERE r.id = p_registration AND (r.guest OR r.user_id IS NOT NULL)
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Mailing list segments: ticket_types (booked any of these ticket types, at public events; as the attendee table)

-- The ticket types booked with a contact's email (registered, waitlisted, attended or no-show).
CREATE FUNCTION public.mailing_contact_ticket_types(_email text) RETURNS TABLE (ticket_type_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT x.ticket_type_id
  FROM public.registration_tickets x JOIN public.event_registrations r ON r.id = x.registration_id
  LEFT JOIN public.event_guests g ON g.registration_id = r.id AND r.guest
  LEFT JOIN public.profiles p ON p.id = r.user_id AND NOT r.guest AND p.deleted_at IS NULL
  WHERE lower(btrim(coalesce(g.email, p.email))) = _email AND r.status IN ('registered', 'waitlisted', 'attended', 'no_show')
$$;
REVOKE ALL ON FUNCTION public.mailing_contact_ticket_types(text) FROM PUBLIC, anon, authenticated;

-- As in 20270101090100, plus ticket_types.
CREATE OR REPLACE FUNCTION public.mailing_filter_clean(_branch uuid, _f jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _in jsonb := coalesce(_f, '{}'::jsonb); _out jsonb := '{}'::jsonb; _k text; _ids uuid[]; _src text[]; _d date; _n integer;
  _c jsonb; _answers jsonb := '[]'::jsonb;
BEGIN
  IF jsonb_typeof(_in) <> 'object' THEN RAISE EXCEPTION 'Invalid segment'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(_in) k WHERE k NOT IN ('tags_any', 'tags_none', 'sources', 'joined_after',
      'joined_before', 'attended_events', 'registered_events', 'min_attended', 'attended_since', 'branches_any', 'answers',
      'ticket_types')) THEN
    RAISE EXCEPTION 'Invalid segment';
  END IF;
  FOREACH _k IN ARRAY ARRAY['tags_any', 'tags_none'] LOOP
    _ids := public.mailing_uuid_array(_in -> _k);
    IF EXISTS (SELECT 1 FROM unnest(_ids) i WHERE NOT EXISTS (SELECT 1 FROM public.mailing_tags t WHERE t.id = i AND t.branch_id = _branch)) THEN
      RAISE EXCEPTION 'Invalid segment';
    END IF;
    IF cardinality(_ids) > 0 THEN _out := _out || jsonb_build_object(_k, (SELECT jsonb_agg(i ORDER BY i) FROM unnest(_ids) i)); END IF;
  END LOOP;
  FOREACH _k IN ARRAY ARRAY['attended_events', 'registered_events'] LOOP
    _ids := public.mailing_uuid_array(_in -> _k);
    IF EXISTS (SELECT 1 FROM unnest(_ids) i WHERE NOT EXISTS (SELECT 1 FROM public.events e
        WHERE e.id = i AND e.audience = 'public' AND e.deleted_at IS NULL)) THEN
      RAISE EXCEPTION 'Invalid segment';
    END IF;
    IF cardinality(_ids) > 0 THEN _out := _out || jsonb_build_object(_k, (SELECT jsonb_agg(i ORDER BY i) FROM unnest(_ids) i)); END IF;
  END LOOP;
  _ids := public.mailing_uuid_array(_in -> 'ticket_types');
  IF cardinality(_ids) > 20 OR EXISTS (SELECT 1 FROM unnest(_ids) i WHERE NOT EXISTS (SELECT 1 FROM public.event_ticket_types t
      JOIN public.events e ON e.id = t.event_id WHERE t.id = i AND e.audience = 'public' AND e.deleted_at IS NULL)) THEN
    RAISE EXCEPTION 'Invalid segment';
  END IF;
  IF cardinality(_ids) > 0 THEN _out := _out || jsonb_build_object('ticket_types', (SELECT jsonb_agg(i ORDER BY i) FROM unnest(_ids) i)); END IF;
  _ids := public.mailing_uuid_array(_in -> 'branches_any');
  IF EXISTS (SELECT 1 FROM unnest(_ids) i WHERE NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = i AND b.deleted_at IS NULL)) THEN
    RAISE EXCEPTION 'Invalid segment';
  END IF;
  IF cardinality(_ids) > 0 THEN _out := _out || jsonb_build_object('branches_any', (SELECT jsonb_agg(i ORDER BY i) FROM unnest(_ids) i)); END IF;
  IF _in ? 'sources' AND jsonb_typeof(_in -> 'sources') <> 'null' THEN
    IF jsonb_typeof(_in -> 'sources') <> 'array'
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(_in -> 'sources') x
         WHERE x NOT IN ('"landing"'::jsonb, '"event_registration"'::jsonb, '"member_registration"'::jsonb)) THEN
      RAISE EXCEPTION 'Invalid segment';
    END IF;
    _src := ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(_in -> 'sources') x ORDER BY x);
    IF cardinality(_src) > 0 THEN _out := _out || jsonb_build_object('sources', to_jsonb(_src)); END IF;
  END IF;
  FOREACH _k IN ARRAY ARRAY['joined_after', 'joined_before', 'attended_since'] LOOP
    _d := public.mailing_date(_in -> _k);
    IF _d IS NOT NULL THEN _out := _out || jsonb_build_object(_k, to_char(_d, 'YYYY-MM-DD')); END IF;
  END LOOP;
  IF _in ? 'min_attended' AND jsonb_typeof(_in -> 'min_attended') <> 'null' THEN
    IF jsonb_typeof(_in -> 'min_attended') <> 'number' OR (_in ->> 'min_attended') !~ '^\d{1,4}$' THEN RAISE EXCEPTION 'Invalid segment'; END IF;
    _n := (_in ->> 'min_attended')::integer;
    IF _n NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Invalid segment'; END IF;
    _out := _out || jsonb_build_object('min_attended', _n);
  END IF;
  IF _in ? 'answers' AND jsonb_typeof(_in -> 'answers') <> 'null' THEN
    IF jsonb_typeof(_in -> 'answers') <> 'array' OR jsonb_array_length(_in -> 'answers') > 10 THEN RAISE EXCEPTION 'Invalid segment'; END IF;
    FOR _c IN SELECT x FROM jsonb_array_elements(_in -> 'answers') x LOOP
      IF jsonb_typeof(_c) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(_c) k WHERE k NOT IN ('question_id', 'value', 'contains'))
         OR (_c ? 'value' AND _c ? 'contains')
         OR coalesce(_c ->> 'question_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.event_questions q WHERE q.id = (_c ->> 'question_id')::uuid)
         OR (_c ? 'value' AND (jsonb_typeof(_c -> 'value') NOT IN ('string', 'number', 'boolean') OR char_length(_c ->> 'value') > 200))
         OR (_c ? 'contains' AND (jsonb_typeof(_c -> 'contains') <> 'string' OR char_length(btrim(_c ->> 'contains')) NOT BETWEEN 1 AND 200)) THEN
        RAISE EXCEPTION 'Invalid segment';
      END IF;
      _answers := _answers || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('question_id', lower(_c ->> 'question_id'),
        'value', _c -> 'value', 'contains', CASE WHEN _c ? 'contains' THEN btrim(_c ->> 'contains') END)));
    END LOOP;
    IF jsonb_array_length(_answers) > 0 THEN _out := _out || jsonb_build_object('answers', _answers); END IF;
  END IF;
  RETURN _out;
END $$;

CREATE OR REPLACE FUNCTION public.mailing_segment_ids(_branch uuid, _f jsonb) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id FROM public.subscribers s
  WHERE s.confirmed_at IS NOT NULL AND s.unsubscribed_at IS NULL
    AND EXISTS (SELECT 1 FROM public.subscriber_branches sb WHERE sb.subscriber_id = s.id AND sb.branch_id = _branch)
    AND (NOT _f ? 'branches_any' OR EXISTS (SELECT 1 FROM public.subscriber_branches sb
      WHERE sb.subscriber_id = s.id AND sb.branch_id IN (SELECT x::uuid FROM jsonb_array_elements_text(_f -> 'branches_any') x)))
    AND (NOT _f ? 'tags_any' OR EXISTS (SELECT 1 FROM public.subscriber_tags st
      WHERE st.subscriber_id = s.id AND st.tag_id IN (SELECT x::uuid FROM jsonb_array_elements_text(_f -> 'tags_any') x)))
    AND (NOT _f ? 'tags_none' OR NOT EXISTS (SELECT 1 FROM public.subscriber_tags st
      WHERE st.subscriber_id = s.id AND st.tag_id IN (SELECT x::uuid FROM jsonb_array_elements_text(_f -> 'tags_none') x)))
    AND (NOT _f ? 'sources' OR s.source IN (SELECT jsonb_array_elements_text(_f -> 'sources')))
    AND (NOT _f ? 'joined_after' OR (s.confirmed_at AT TIME ZONE 'Europe/London')::date >= (_f ->> 'joined_after')::date)
    AND (NOT _f ? 'joined_before' OR (s.confirmed_at AT TIME ZONE 'Europe/London')::date <= (_f ->> 'joined_before')::date)
    AND (NOT _f ? 'attended_events' OR EXISTS (SELECT 1 FROM public.subscriber_events se WHERE se.subscriber_id = s.id AND se.attended
      AND se.event_id IN (SELECT x::uuid FROM jsonb_array_elements_text(_f -> 'attended_events') x)))
    AND (NOT _f ? 'registered_events' OR EXISTS (SELECT 1 FROM public.subscriber_events se WHERE se.subscriber_id = s.id
      AND se.event_id IN (SELECT x::uuid FROM jsonb_array_elements_text(_f -> 'registered_events') x)))
    AND (NOT _f ? 'min_attended' OR (SELECT count(*) FROM public.subscriber_events se JOIN public.events e ON e.id = se.event_id
      WHERE se.subscriber_id = s.id AND se.attended AND e.deleted_at IS NULL) >= (_f ->> 'min_attended')::integer)
    AND (NOT _f ? 'attended_since' OR EXISTS (SELECT 1 FROM public.subscriber_events se JOIN public.events e ON e.id = se.event_id
      WHERE se.subscriber_id = s.id AND se.attended AND e.deleted_at IS NULL
        AND public.event_starts(e) >= ((_f ->> 'attended_since')::date::timestamp AT TIME ZONE 'Europe/London')))
    AND (NOT _f ? 'ticket_types' OR EXISTS (SELECT 1 FROM public.mailing_contact_ticket_types(s.email) t
      WHERE t.ticket_type_id IN (SELECT x::uuid FROM jsonb_array_elements_text(_f -> 'ticket_types') x)))
    AND (NOT _f ? 'answers' OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(_f -> 'answers') c
      WHERE NOT EXISTS (SELECT 1 FROM public.mailing_contact_answers(s.email) a
        WHERE a.question_id = (c ->> 'question_id')::uuid AND public.mailing_answer_matches(a.value, c))))
$$;
