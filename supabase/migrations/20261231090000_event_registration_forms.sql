-- Event registration forms (PR A of the registration forms / mailing list plan; docs/registration-forms.md):
-- * event_questions: the questions an event asks besides name and email (nine types, required, help text, options with
--   an optional "Other", order). A question that already has answers is archived instead of deleted, and cannot change
--   type. Occurrences of a recurring event copy the series template's questions when they are created.
-- * registration_answers: one row per registration and question; deleted with the registration (kept as long as it).
-- * Who sees registrations and answers (the organisers):
--     branch event   -> the Branch Managers of that branch (no longer the region's Regional Director);
--     region event   -> the Regional Directors of that region;
--     national event -> National Coordinators (aal2).
--   Everyone sees their own registration and answers. Everyone else who can see the event gets counts only.
-- * event_attendee_shares: a branch event's Branch Manager shares the attendee list with chosen volunteers or trustees of
--   the branch: they see the list and answers and do check-in. It ends by itself 7 days after the event ends (or when
--   the person leaves the branch or role). Rows are never deleted while the event exists (the audit: who gave and
--   removed access, when); the person gets an in-app notice.
-- RLS stays on; the new tables have no client access (RPCs only).

-- ---------------------------------------------------------------------------------------------------------------
-- Tables

CREATE TABLE public.event_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position BETWEEN 0 AND 99),
  type text NOT NULL CHECK (type IN ('short_text', 'long_text', 'single_choice', 'multiple_choice', 'checkbox', 'number',
    'phone', 'email', 'date')),
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 300),
  help text CHECK (help IS NULL OR char_length(help) BETWEEN 1 AND 500),
  required boolean NOT NULL DEFAULT false,
  options jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(options) = 'array'),
  allow_other boolean NOT NULL DEFAULT false,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT event_questions_choices CHECK (
    (type IN ('single_choice', 'multiple_choice') AND jsonb_array_length(options) BETWEEN 1 AND 30)
    OR (type NOT IN ('single_choice', 'multiple_choice') AND options = '[]'::jsonb AND NOT allow_other))
);
CREATE INDEX event_questions_event_idx ON public.event_questions (event_id, position) WHERE archived_at IS NULL;
ALTER TABLE public.event_questions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_questions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.event_questions TO service_role;

CREATE TABLE public.registration_answers (
  registration_id uuid NOT NULL REFERENCES public.event_registrations(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES public.event_questions(id) ON DELETE CASCADE,
  value jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (registration_id, question_id)
);
CREATE INDEX registration_answers_question_idx ON public.registration_answers (question_id);
ALTER TABLE public.registration_answers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.registration_answers FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.registration_answers TO service_role;

CREATE TABLE public.event_attendee_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  granted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  revoked_at timestamptz
);
CREATE UNIQUE INDEX event_attendee_shares_active_key ON public.event_attendee_shares (event_id, user_id) WHERE revoked_at IS NULL;
CREATE INDEX event_attendee_shares_user_idx ON public.event_attendee_shares (user_id) WHERE revoked_at IS NULL;
CREATE INDEX event_attendee_shares_granted_by_idx ON public.event_attendee_shares (granted_by);
CREATE INDEX event_attendee_shares_revoked_by_idx ON public.event_attendee_shares (revoked_by);
ALTER TABLE public.event_attendee_shares ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_attendee_shares FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.event_attendee_shares TO service_role;

ALTER TABLE public.notifications DROP CONSTRAINT notifications_entity_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_entity_type_check CHECK (entity_type = ANY (ARRAY['task', 'meeting',
  'task_request', 'meeting_request', 'review', 'digest', 'volunteer_application', 'email_budget', 'media_upload_request',
  'media_download_request', 'event', 'user', 'contact_message', 'conversation', 'message_report']));

-- ---------------------------------------------------------------------------------------------------------------
-- Access

-- The organisers of an event, who see its registrations and answers: the branch's Branch Managers (branch events), the
-- region's Regional Directors (region events), National Coordinators with MFA (national events).
CREATE FUNCTION public.is_event_organiser(_event uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.events e
    WHERE e.id = _event AND e.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.status = 'active' AND p.deleted_at IS NULL)
      AND ((e.scope = 'branch' AND public.has_role(auth.uid(), 'branch_manager') AND e.branch_id = public.get_user_branch(auth.uid()))
        OR (e.scope = 'region' AND EXISTS (SELECT 1 FROM public.user_roles r
          WHERE r.user_id = auth.uid() AND r.role = 'regional_director' AND r.region_id = e.region_id))
        OR (e.scope = 'national' AND public.is_nc())))
$$;

-- An active share for this person: not removed, until 7 days after the event ends (a share of an event without an
-- end yet lasts until removed), and only while they are an active volunteer or trustee of the event's branch.
CREATE FUNCTION public.attendee_share_active(_event uuid, _user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.event_attendee_shares s JOIN public.events e ON e.id = s.event_id
    WHERE s.event_id = _event AND s.user_id = _user AND s.revoked_at IS NULL
      AND e.deleted_at IS NULL AND e.scope = 'branch'
      AND coalesce(public.event_ends(e) + interval '7 days' > now(), true)
      AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _user AND p.status = 'active' AND p.deleted_at IS NULL
        AND p.branch_id = e.branch_id)
      AND public.has_any_role(_user, ARRAY['volunteer', 'trustee']::public.app_role[]))
$$;

-- Organisers and people the list is shared with: the attendee list, answers and check-in.
CREATE FUNCTION public.can_view_attendees(_event uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND public.session_ok() AND public.has_accepted_privacy_notice()
    AND (public.is_event_organiser(_event) OR public.attendee_share_active(_event, auth.uid()))
$$;

-- Sharing is for a branch event's Branch Managers.
CREATE FUNCTION public.can_share_attendees(_event uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_event_organiser(_event) AND EXISTS (SELECT 1 FROM public.events WHERE id = _event AND scope = 'branch')
$$;

-- Direct reads of registrations: own rows (unchanged) and the organisers' rows (was every scope manager).
DROP POLICY event_registrations_read_managed ON public.event_registrations;
CREATE POLICY event_registrations_read_managed ON public.event_registrations FOR SELECT TO authenticated
  USING (public.is_event_organiser(event_id));

-- ---------------------------------------------------------------------------------------------------------------
-- Questions

CREATE FUNCTION public.event_question_json(_q public.event_questions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object('id', _q.id, 'position', _q.position, 'type', _q.type, 'label', _q.label, 'help', _q.help,
    'required', _q.required, 'options', _q.options, 'allow_other', _q.allow_other)
$$;

CREATE FUNCTION public.event_questions_json(_event uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(public.event_question_json(q) ORDER BY q.position, q.created_at, q.id), '[]'::jsonb)
  FROM public.event_questions q WHERE q.event_id = _event AND q.archived_at IS NULL
$$;

-- The questions of an event the caller can see (members), for its registration form and for editing it.
CREATE FUNCTION public.get_event_questions(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_accepted_privacy_notice()
    OR NOT (public.can_view_event(p_event) OR public.can_manage_event(p_event)) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  RETURN public.event_questions_json(p_event);
END $$;

-- Saves the whole list in this order. Items with an id update that question; items without one are new; questions left
-- out are deleted, or archived when they already have answers. A question with answers keeps its type.
CREATE FUNCTION public.set_event_questions(p_event uuid, p_questions jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _item jsonb; _pos integer := 0; _id uuid; _keep uuid[] := '{}'; _type text; _label text;
  _help text; _options jsonb; _other boolean; _old public.event_questions; _opt jsonb;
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
      UPDATE public.event_questions SET position = _pos, type = _type, label = _label, help = _help,
        required = coalesce((_item->>'required')::boolean, false), options = _options, allow_other = _other, updated_at = now()
      WHERE id = _id;
    ELSE
      INSERT INTO public.event_questions (event_id, position, type, label, help, required, options, allow_other)
      VALUES (p_event, _pos, _type, _label, _help, coalesce((_item->>'required')::boolean, false), _options, _other)
      RETURNING id INTO _id;
    END IF;
    IF _id = ANY (_keep) THEN RAISE EXCEPTION 'Invalid questions'; END IF;
    _keep := _keep || _id;
    _pos := _pos + 1;
  END LOOP;
  UPDATE public.event_questions q SET archived_at = now(), updated_at = now()
  WHERE q.event_id = p_event AND q.archived_at IS NULL AND NOT (q.id = ANY (_keep))
    AND EXISTS (SELECT 1 FROM public.registration_answers a WHERE a.question_id = q.id);
  DELETE FROM public.event_questions q
  WHERE q.event_id = p_event AND q.archived_at IS NULL AND NOT (q.id = ANY (_keep));
  RETURN public.event_questions_json(p_event);
END $$;

-- Events whose questions the caller can copy (events they manage that ask questions), newest first.
CREATE FUNCTION public.list_question_source_events(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_accepted_privacy_notice() OR NOT public.session_ok() THEN RETURN '[]'::jsonb; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'starts_at', x.starts, 'count', x.n)
      ORDER BY x.starts DESC NULLS LAST, x.id), '[]'::jsonb)
    FROM (SELECT e.id, e.title, public.event_starts(e) AS starts,
        (SELECT count(*) FROM public.event_questions q WHERE q.event_id = e.id AND q.archived_at IS NULL)::integer AS n
      FROM public.events e
      WHERE e.deleted_at IS NULL AND NOT e.past_record
        AND EXISTS (SELECT 1 FROM public.event_questions q WHERE q.event_id = e.id AND q.archived_at IS NULL)
        AND public.can_manage_event(e.id)
      ORDER BY public.event_starts(e) DESC NULLS LAST, e.id
      LIMIT least(greatest(coalesce(p_limit, 50), 1), 100)) x);
END $$;

-- A new occurrence of a recurring event asks the series' questions (kept on its template row, event_series.media_event_id).
CREATE FUNCTION public.events_copy_series_questions() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.series_id IS NOT NULL AND NOT NEW.series_template THEN
    INSERT INTO public.event_questions (event_id, position, type, label, help, required, options, allow_other)
    SELECT NEW.id, q.position, q.type, q.label, q.help, q.required, q.options, q.allow_other
    FROM public.event_questions q JOIN public.event_series s ON s.media_event_id = q.event_id
    WHERE s.id = NEW.series_id AND q.archived_at IS NULL;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER events_copy_series_questions AFTER INSERT ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.events_copy_series_questions();

-- Public events: the single-event read also carries its questions (the guest registration form).
CREATE OR REPLACE FUNCTION public.get_public_event(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.public_event_json(e) || jsonb_build_object('questions', public.event_questions_json(e.id))
  FROM public.events e WHERE e.id = p_id AND public.is_public_event(e)
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Answers

-- Checks and normalises answers ({"<question id>": value}) against the event's current questions. Values:
-- short_text / long_text / phone / email: a string; number: a JSON number; date: "YYYY-MM-DD"; checkbox: true/false;
-- single_choice: one of the options, or {"other": "..."} when "Other" is allowed; multiple_choice:
-- {"choices": [options...], "other": "..." or null}. Empty optional answers are left out; a required checkbox must be
-- ticked. Raises 'Please answer every required question' or 'Invalid answer'.
CREATE FUNCTION public.registration_answers_clean(_event uuid, _answers jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _q public.event_questions; _v jsonb; _out jsonb := '{}'::jsonb; _s text; _choices jsonb; _other text; _key text;
BEGIN
  _answers := coalesce(_answers, '{}'::jsonb);
  IF jsonb_typeof(_answers) <> 'object' THEN RAISE EXCEPTION 'Invalid answer'; END IF;
  FOR _key IN SELECT jsonb_object_keys(_answers) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.event_questions WHERE id::text = _key AND event_id = _event AND archived_at IS NULL) THEN
      RAISE EXCEPTION 'Invalid answer';
    END IF;
  END LOOP;
  FOR _q IN SELECT * FROM public.event_questions WHERE event_id = _event AND archived_at IS NULL ORDER BY position LOOP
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

-- Replaces a registration's answers with the (already cleaned) answers.
CREATE FUNCTION public.registration_answers_save(_registration uuid, _clean jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM public.registration_answers a WHERE a.registration_id = _registration
    AND NOT (coalesce(_clean, '{}'::jsonb) ? a.question_id::text)
    AND EXISTS (SELECT 1 FROM public.event_questions q WHERE q.id = a.question_id AND q.archived_at IS NULL);
  INSERT INTO public.registration_answers (registration_id, question_id, value)
  SELECT _registration, k::uuid, v FROM jsonb_each(coalesce(_clean, '{}'::jsonb)) x(k, v)
  ON CONFLICT (registration_id, question_id) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
    WHERE public.registration_answers.value IS DISTINCT FROM EXCLUDED.value;
END $$;

CREATE FUNCTION public.registration_answers_json(_registration uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_object_agg(a.question_id, a.value), '{}'::jsonb)
  FROM public.registration_answers a WHERE a.registration_id = _registration
$$;

-- Member registration: as in 20261123130000_require_privacy_accepted.sql, plus the answers (checked before anything is
-- written; saved for a new or renewed registration; an existing active registration is returned unchanged).
DROP FUNCTION public.register_for_event(uuid, boolean);
CREATE FUNCTION public.register_for_event(p_event_id uuid, p_show_name boolean DEFAULT true, p_answers jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _uid uuid := auth.uid(); _e public.events; _r public.event_registrations; _existing boolean; _status text; _clean jsonb;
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
  _status := CASE WHEN _e.capacity IS NULL OR (SELECT seats FROM public.registration_counts(p_event_id)) < _e.capacity
             THEN 'registered' ELSE 'waitlisted' END;
  IF _existing THEN
    UPDATE public.event_registrations SET status = _status, registered_at = clock_timestamp(), cancelled_at = NULL,
      show_name = _r.show_name AND coalesce(p_show_name, true), notice = NULL, notice_seen_at = NULL,
      attendance_marked_by = NULL, attendance_marked_at = NULL
    WHERE id = _r.id RETURNING * INTO _r;
  ELSE
    INSERT INTO public.event_registrations (event_id, user_id, status, show_name)
    VALUES (p_event_id, _uid, _status, coalesce(p_show_name, true)) RETURNING * INTO _r;
  END IF;
  PERFORM public.registration_answers_save(_r.id, _clean);
  RETURN public.registration_result(_r);
END $$;

-- Guest registration: as in 20261130090100_public_events_v2_functions.sql, plus the answers (saved with the pending
-- registration; replaced when the guest registers again).
DROP FUNCTION public.guest_register(uuid, text, text, text, integer, boolean);
CREATE FUNCTION public.guest_register(p_event uuid, p_name text, p_email text, p_phone text, p_places integer, p_keep_informed boolean,
  p_answers jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _email text := lower(btrim(coalesce(p_email, ''))); _name text := btrim(coalesce(p_name, ''));
  _phone text := nullif(btrim(coalesce(p_phone, '')), ''); _r public.event_registrations; _id uuid; _clean jsonb;
BEGIN
  IF char_length(_name) NOT BETWEEN 1 AND 120 OR char_length(_email) > 254 OR _email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     OR char_length(coalesce(_phone, '')) > 40 THEN RAISE EXCEPTION 'Invalid guest details'; END IF;
  SELECT * INTO _e FROM public.events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND OR NOT public.guest_event_open(_e) THEN RAISE EXCEPTION 'Registration is closed'; END IF;
  IF coalesce(p_places, 0) NOT BETWEEN 1 AND _e.max_places THEN RAISE EXCEPTION 'Invalid number of places'; END IF;
  _clean := public.registration_answers_clean(p_event, p_answers);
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
    UPDATE public.event_registrations SET status = 'pending', places = p_places, registered_at = clock_timestamp(), cancelled_at = NULL,
      attendance_marked_by = NULL, attendance_marked_at = NULL WHERE id = _r.id;
    UPDATE public.event_guests SET full_name = _name, phone = _phone, keep_informed = coalesce(p_keep_informed, false), confirmed_at = NULL,
      updated_at = now() WHERE registration_id = _r.id;
    _id := _r.id;
  ELSE
    INSERT INTO public.event_registrations (event_id, user_id, status, show_name, places, guest)
    VALUES (p_event, NULL, 'pending', false, p_places, true) RETURNING id INTO _id;
    INSERT INTO public.event_guests (registration_id, event_id, full_name, email, phone, keep_informed)
    VALUES (_id, p_event, _name, _email, _phone, coalesce(p_keep_informed, false));
  END IF;
  PERFORM public.registration_answers_save(_id, _clean);
  PERFORM public.enqueue_email('guest_confirm', _id, NULL, p_event, '{}'::jsonb);
  RETURN jsonb_build_object('registration_id', _id, 'action', 'confirm_sent');
END $$;

-- A member's own answers for an event (their registration), and changing them until the event starts.
CREATE FUNCTION public.get_my_registration_answers(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _r public.event_registrations;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_accepted_privacy_notice() THEN RETURN NULL; END IF;
  SELECT * INTO _r FROM public.event_registrations WHERE event_id = p_event AND user_id = auth.uid();
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('registration_id', _r.id, 'questions', public.event_questions_json(p_event),
    'answers', public.registration_answers_json(_r.id));
END $$;

CREATE FUNCTION public.set_my_registration_answers(p_event uuid, p_answers jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _r public.event_registrations;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _e FROM public.events WHERE id = p_event FOR UPDATE;
  SELECT * INTO _r FROM public.event_registrations WHERE event_id = p_event AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND OR _r.status NOT IN ('registered', 'waitlisted') OR _e.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF coalesce(public.event_starts(_e) <= now(), false) THEN RAISE EXCEPTION 'Event has started'; END IF;
  PERFORM public.registration_answers_save(_r.id, public.registration_answers_clean(p_event, p_answers));
  RETURN public.get_my_registration_answers(p_event);
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Attendee list (organisers and shared people)

-- Everything the attendees page needs: who the caller is to this list, the questions (archived ones too, while they have
-- answers), and every registration (not pending) with its answers.
CREATE FUNCTION public.get_event_attendee_list(p_event uuid) RETURNS jsonb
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
    'check_in_open', coalesce(public.event_starts(_e) <= now(), false),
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

-- The existing list reads (as in 20261130090100), now for organisers and shared people (get_event_attendees) and
-- organisers (get_event_registrations).
CREATE OR REPLACE FUNCTION public.get_event_attendees(p_event_id uuid)
RETURNS TABLE(registration_id uuid, kind text, user_id uuid, full_name text, email text, phone text, places integer, status text,
  registered_at timestamptz, cancelled_at timestamptz, checked_in_at timestamptz, checked_in_by_name text, waitlist_position integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _e FROM public.events WHERE events.id = p_event_id;
  IF NOT FOUND OR _e.series_template OR NOT public.can_view_attendees(p_event_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN QUERY
    SELECT r.id, CASE WHEN r.guest THEN 'guest' ELSE 'member' END, r.user_id, coalesce(p.full_name, g.full_name),
      coalesce(p.email, g.email), coalesce(p.phone, g.phone), r.places, r.status, r.registered_at, r.cancelled_at,
      CASE WHEN r.status = 'attended' THEN r.attendance_marked_at END, CASE WHEN r.status = 'attended' THEN m.full_name END,
      public.registration_position(r)
    FROM public.event_registrations r
    LEFT JOIN public.profiles p ON p.id = r.user_id
    LEFT JOIN public.event_guests g ON g.registration_id = r.id
    LEFT JOIN public.profiles m ON m.id = r.attendance_marked_by
    WHERE r.event_id = p_event_id AND r.status <> 'pending'
    ORDER BY CASE r.status WHEN 'registered' THEN 0 WHEN 'attended' THEN 0 WHEN 'no_show' THEN 0 WHEN 'waitlisted' THEN 1 ELSE 2 END,
      r.registered_at, r.id;
END $$;

CREATE OR REPLACE FUNCTION public.get_event_registrations(p_event_id uuid)
RETURNS TABLE(id uuid, user_id uuid, full_name text, email text, status text, show_name boolean, registered_at timestamptz,
  cancelled_at timestamptz, attendance_marked_at timestamptz, attendance_marked_by_name text, waitlist_position integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _e FROM public.events WHERE events.id = p_event_id;
  IF NOT FOUND OR _e.series_template OR NOT public.is_event_organiser(p_event_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN QUERY
    SELECT r.id, r.user_id, coalesce(p.full_name, g.full_name), coalesce(p.email, g.email), r.status, r.show_name, r.registered_at,
      r.cancelled_at, r.attendance_marked_at, m.full_name, public.registration_position(r)
    FROM public.event_registrations r
    LEFT JOIN public.profiles p ON p.id = r.user_id
    LEFT JOIN public.event_guests g ON g.registration_id = r.id
    LEFT JOIN public.profiles m ON m.id = r.attendance_marked_by
    WHERE r.event_id = p_event_id AND r.status <> 'pending'
    ORDER BY CASE r.status WHEN 'registered' THEN 0 WHEN 'attended' THEN 0 WHEN 'no_show' THEN 0 WHEN 'waitlisted' THEN 1 ELSE 2 END,
      r.registered_at, r.id;
END $$;

-- Check-in (as in 20261130090100): organisers and shared people, once the event has started.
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
  IF coalesce(public.event_starts(_e) > now(), true) THEN RAISE EXCEPTION 'Event has not started'; END IF;
  SELECT * INTO _r FROM public.event_registrations WHERE id = p_registration_id FOR UPDATE;
  IF _r.status NOT IN ('registered', 'attended', 'no_show') THEN RAISE EXCEPTION 'Invalid attendance status'; END IF;
  UPDATE public.event_registrations SET status = p_status,
    attendance_marked_by = CASE WHEN p_status = 'registered' THEN NULL ELSE _uid END,
    attendance_marked_at = CASE WHEN p_status = 'registered' THEN NULL ELSE now() END
  WHERE id = _r.id;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Sharing (branch events, by the branch's Branch Managers)

CREATE FUNCTION public.attendee_shares_json(_event uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', s.user_id, 'name', p.full_name,
      'role', CASE WHEN public.has_role(s.user_id, 'trustee') THEN 'trustee' ELSE 'volunteer' END,
      'granted_at', s.granted_at, 'granted_by_name', gp.full_name,
      'ends_at', public.event_ends(e) + interval '7 days') ORDER BY p.full_name, s.user_id), '[]'::jsonb)
  FROM public.event_attendee_shares s
  JOIN public.events e ON e.id = s.event_id
  JOIN public.profiles p ON p.id = s.user_id
  LEFT JOIN public.profiles gp ON gp.id = s.granted_by AND gp.deleted_at IS NULL
  WHERE s.event_id = _event AND public.attendee_share_active(_event, s.user_id)
$$;

-- Who has access (active shares).
CREATE FUNCTION public.list_attendee_shares(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_accepted_privacy_notice() OR NOT public.can_share_attendees(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN public.attendee_shares_json(p_event);
END $$;

-- People the list can be shared with: active volunteers and trustees of the event's branch, not already sharing.
CREATE FUNCTION public.list_attendee_share_candidates(p_event uuid, p_search text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid; _q text := lower(btrim(coalesce(p_search, '')));
BEGIN
  IF NOT public.has_accepted_privacy_notice() OR NOT public.can_share_attendees(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT branch_id INTO _branch FROM public.events WHERE id = p_event;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.full_name, 'role', x.role) ORDER BY x.full_name, x.id),
      '[]'::jsonb)
    FROM (SELECT p.id, p.full_name, CASE WHEN public.has_role(p.id, 'trustee') THEN 'trustee' ELSE 'volunteer' END AS role
      FROM public.profiles p
      WHERE p.branch_id = _branch AND p.status = 'active' AND p.deleted_at IS NULL AND p.id <> auth.uid()
        AND public.has_any_role(p.id, ARRAY['volunteer', 'trustee']::public.app_role[])
        AND NOT public.has_any_role(p.id, ARRAY['branch_manager', 'regional_director', 'national_coordinator']::public.app_role[])
        AND NOT public.attendee_share_active(p_event, p.id)
        AND (_q = '' OR position(_q IN lower(p.full_name)) > 0)
      ORDER BY p.full_name, p.id LIMIT 50) x);
END $$;

CREATE FUNCTION public.share_attendee_list(p_event uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM id FROM public.profiles WHERE id = auth.uid() FOR UPDATE;
  SELECT * INTO _e FROM public.events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND OR _e.series_template OR NOT public.can_share_attendees(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF coalesce(public.event_ends(_e) + interval '7 days' <= now(), false) THEN RAISE EXCEPTION 'Sharing has ended for this event'; END IF;
  IF p_user IS NULL OR p_user = auth.uid() OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_user AND p.status = 'active'
      AND p.deleted_at IS NULL AND p.branch_id = _e.branch_id)
    OR NOT public.has_any_role(p_user, ARRAY['volunteer', 'trustee']::public.app_role[])
    OR public.has_any_role(p_user, ARRAY['branch_manager', 'regional_director', 'national_coordinator']::public.app_role[]) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  IF NOT public.attendee_share_active(p_event, p_user) THEN
    -- An older share that lapsed (role or branch change) is closed before the new one.
    UPDATE public.event_attendee_shares SET revoked_at = now(), revoked_by = auth.uid()
    WHERE event_id = p_event AND user_id = p_user AND revoked_at IS NULL;
    INSERT INTO public.event_attendee_shares (event_id, user_id, granted_by) VALUES (p_event, p_user, auth.uid());
    PERFORM public.notify(p_user, 'attendee_list_shared', 'event', p_event, _e.title, '/events/' || p_event || '/attendees');
  END IF;
  RETURN public.attendee_shares_json(p_event);
END $$;

CREATE FUNCTION public.unshare_attendee_list(p_event uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM id FROM public.events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND OR NOT public.can_share_attendees(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  UPDATE public.event_attendee_shares SET revoked_at = now(), revoked_by = auth.uid()
  WHERE event_id = p_event AND user_id = p_user AND revoked_at IS NULL;
  -- The notice about the access goes with it.
  DELETE FROM public.notifications WHERE user_id = p_user AND kind = 'attendee_list_shared' AND entity_id = p_event AND read_at IS NULL;
  RETURN public.attendee_shares_json(p_event);
END $$;

-- The share history of an event (the audit): every share and removal, for its organisers.
CREATE FUNCTION public.list_attendee_share_history(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_accepted_privacy_notice() OR NOT public.is_event_organiser(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', s.user_id, 'name', CASE WHEN p.deleted_at IS NULL THEN p.full_name END,
      'granted_at', s.granted_at, 'granted_by_name', CASE WHEN g.deleted_at IS NULL THEN g.full_name END,
      'revoked_at', s.revoked_at, 'revoked_by_name', CASE WHEN r.deleted_at IS NULL THEN r.full_name END)
      ORDER BY s.granted_at DESC, s.id), '[]'::jsonb)
    FROM public.event_attendee_shares s
    LEFT JOIN public.profiles p ON p.id = s.user_id
    LEFT JOIN public.profiles g ON g.id = s.granted_by
    LEFT JOIN public.profiles r ON r.id = s.revoked_by
    WHERE s.event_id = p_event);
END $$;

-- The notice: in the app only (never emailed, never pushed).
CREATE OR REPLACE FUNCTION public.notification_email_mode(_kind text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN _kind IN ('task_assigned', 'task_group_created', 'meeting_invited', 'review_waiting', 'task_note_mention',
      'contact_message_received', 'contact_message_reply', 'message_reported') THEN 'immediate'
    WHEN _kind = 'task_reminder' THEN 'own'
    WHEN _kind = 'attendee_list_shared' THEN 'none'
    ELSE 'digest' END
$function$;

-- ---------------------------------------------------------------------------------------------------------------
-- Grants

REVOKE ALL ON FUNCTION public.attendee_share_active(uuid, uuid), public.event_question_json(public.event_questions),
  public.event_questions_json(uuid), public.events_copy_series_questions(), public.registration_answers_clean(uuid, jsonb),
  public.registration_answers_save(uuid, jsonb), public.registration_answers_json(uuid), public.attendee_shares_json(uuid),
  public.notification_email_mode(text)
FROM PUBLIC, anon, authenticated;

-- RLS helpers (the registrations read policy calls is_event_organiser).
REVOKE ALL ON FUNCTION public.is_event_organiser(uuid), public.can_view_attendees(uuid), public.can_share_attendees(uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_event_organiser(uuid), public.can_view_attendees(uuid), public.can_share_attendees(uuid)
TO authenticated;

REVOKE ALL ON FUNCTION public.get_event_questions(uuid), public.set_event_questions(uuid, jsonb),
  public.list_question_source_events(integer), public.register_for_event(uuid, boolean, jsonb),
  public.get_my_registration_answers(uuid), public.set_my_registration_answers(uuid, jsonb), public.get_event_attendee_list(uuid),
  public.list_attendee_shares(uuid), public.list_attendee_share_candidates(uuid, text), public.share_attendee_list(uuid, uuid),
  public.unshare_attendee_list(uuid, uuid), public.list_attendee_share_history(uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_event_questions(uuid), public.set_event_questions(uuid, jsonb),
  public.list_question_source_events(integer), public.register_for_event(uuid, boolean, jsonb),
  public.get_my_registration_answers(uuid), public.set_my_registration_answers(uuid, jsonb), public.get_event_attendee_list(uuid),
  public.list_attendee_shares(uuid), public.list_attendee_share_candidates(uuid, text), public.share_attendee_list(uuid, uuid),
  public.unshare_attendee_list(uuid, uuid), public.list_attendee_share_history(uuid)
TO authenticated;

-- Guests: the server only (service role), as before.
REVOKE ALL ON FUNCTION public.guest_register(uuid, text, text, text, integer, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guest_register(uuid, text, text, text, integer, boolean, jsonb) TO service_role;
