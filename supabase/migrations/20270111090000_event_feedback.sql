-- Event feedback (post-event emails part 2; decisions 2026-12-12):
-- * Who answers: people checked in at the event (status 'attended': members, guests, walk-ins). Members in the app (the
--   event page) or through the thank-you email's signed link; guests and walk-ins through that link (no sign-in).
-- * When: from the end of the event until 14 days after it; answers can be changed until then.
-- * The form: three fixed questions on every event (a 1–5 rating, required; "What did you enjoy most?" and "What could we
--   do better?", optional text; labelled in the app in the person's language), plus the organisers' own questions
--   (event_feedback_questions: the registration form's types, at most 20; answered ones are archived, not deleted).
-- * Names: the attendee chooses ("Share my name with the organisers", off by default). Organisers (is_event_organiser:
--   the branch's Branch Managers, the region's Regional Directors, National Coordinators with MFA) see every response,
--   the name only when shared; never the registration a response belongs to.
-- * One response per registration (event_feedback.registration_id), deleted with it.
-- RLS stays on; the new tables have no client access (RPCs only). Guests reach theirs through service-role functions
-- (guest_feedback_*) behind the signed link.

-- ---------------------------------------------------------------------------------------------------------------
-- Tables

CREATE TABLE public.event_feedback_questions (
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
  CONSTRAINT event_feedback_questions_choices CHECK (
    (type IN ('single_choice', 'multiple_choice') AND jsonb_array_length(options) BETWEEN 1 AND 30)
    OR (type NOT IN ('single_choice', 'multiple_choice') AND options = '[]'::jsonb AND NOT allow_other))
);
CREATE INDEX event_feedback_questions_event_idx ON public.event_feedback_questions (event_id, position) WHERE archived_at IS NULL;
ALTER TABLE public.event_feedback_questions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_feedback_questions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.event_feedback_questions TO service_role;

CREATE TABLE public.event_feedback (
  registration_id uuid PRIMARY KEY REFERENCES public.event_registrations(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  enjoyed text CHECK (enjoyed IS NULL OR char_length(enjoyed) BETWEEN 1 AND 2000),
  improve text CHECK (improve IS NULL OR char_length(improve) BETWEEN 1 AND 2000),
  -- The organisers' questions: { "<question id>": value } (values as in registration answers).
  answers jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(answers) = 'object'),
  share_name boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX event_feedback_event_idx ON public.event_feedback (event_id);
ALTER TABLE public.event_feedback ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_feedback FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.event_feedback TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- The organisers' questions

CREATE FUNCTION public.event_feedback_questions_json(_event uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'position', q.position, 'type', q.type, 'label', q.label,
    'help', q.help, 'required', q.required, 'options', q.options, 'allow_other', q.allow_other)
    ORDER BY q.position, q.created_at, q.id), '[]'::jsonb)
  FROM public.event_feedback_questions q WHERE q.event_id = _event AND q.archived_at IS NULL
$$;

-- The event's extra feedback questions, for those who manage the event (to edit them).
CREATE FUNCTION public.get_event_feedback_questions(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_accepted_privacy_notice() OR NOT public.can_manage_event(p_event) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  RETURN public.event_feedback_questions_json(p_event);
END $$;

-- Saves the whole list in this order (as set_event_questions): items with an id update that question, items without
-- one are new, questions left out are deleted, or archived when they already have answers (which keep their type).
CREATE FUNCTION public.set_event_feedback_questions(p_event uuid, p_questions jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _item jsonb; _pos integer := 0; _id uuid; _keep uuid[] := '{}'; _type text; _label text;
  _help text; _options jsonb; _other boolean; _old public.event_feedback_questions; _opt jsonb;
BEGIN
  PERFORM public.require_privacy_accepted();
  SELECT * INTO _e FROM public.events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND OR _e.deleted_at IS NOT NULL OR _e.past_record OR _e.category = 'meeting' OR NOT public.can_manage_event(p_event) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  IF p_questions IS NULL OR jsonb_typeof(p_questions) <> 'array' OR jsonb_array_length(p_questions) > 20 THEN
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
      SELECT * INTO _old FROM public.event_feedback_questions WHERE id = _id AND event_id = p_event AND archived_at IS NULL FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Invalid questions'; END IF;
      IF _old.type <> _type AND EXISTS (SELECT 1 FROM public.event_feedback f WHERE f.event_id = p_event AND f.answers ? _id::text) THEN
        RAISE EXCEPTION 'A question with answers cannot change type';
      END IF;
      UPDATE public.event_feedback_questions SET position = _pos, type = _type, label = _label, help = _help,
        required = coalesce((_item->>'required')::boolean, false), options = _options, allow_other = _other, updated_at = now()
      WHERE id = _id;
    ELSE
      INSERT INTO public.event_feedback_questions (event_id, position, type, label, help, required, options, allow_other)
      VALUES (p_event, _pos, _type, _label, _help, coalesce((_item->>'required')::boolean, false), _options, _other)
      RETURNING id INTO _id;
    END IF;
    IF _id = ANY (_keep) THEN RAISE EXCEPTION 'Invalid questions'; END IF;
    _keep := _keep || _id;
    _pos := _pos + 1;
  END LOOP;
  UPDATE public.event_feedback_questions q SET archived_at = now(), updated_at = now()
  WHERE q.event_id = p_event AND q.archived_at IS NULL AND NOT (q.id = ANY (_keep))
    AND EXISTS (SELECT 1 FROM public.event_feedback f WHERE f.event_id = p_event AND f.answers ? q.id::text);
  DELETE FROM public.event_feedback_questions q
  WHERE q.event_id = p_event AND q.archived_at IS NULL AND NOT (q.id = ANY (_keep));
  RETURN public.event_feedback_questions_json(p_event);
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Answering

-- Checks one answer set against the event's active feedback questions (as registration_answers_clean).
CREATE FUNCTION public.event_feedback_answers_clean(_event uuid, _answers jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _q public.event_feedback_questions; _v jsonb; _out jsonb := '{}'::jsonb; _s text; _choices jsonb; _other text; _key text;
BEGIN
  _answers := coalesce(_answers, '{}'::jsonb);
  IF jsonb_typeof(_answers) <> 'object' THEN RAISE EXCEPTION 'Invalid answer'; END IF;
  FOR _key IN SELECT jsonb_object_keys(_answers) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.event_feedback_questions WHERE id::text = _key AND event_id = _event AND archived_at IS NULL) THEN
      RAISE EXCEPTION 'Invalid answer';
    END IF;
  END LOOP;
  FOR _q IN SELECT * FROM public.event_feedback_questions WHERE event_id = _event AND archived_at IS NULL ORDER BY position LOOP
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

-- The feedback form for one registration: whether it can be answered now, the event, the extra questions and the
-- response so far. state: 'open' | 'not_yet' (the event has not ended) | 'closed' (14 days after the end, or the event
-- was cancelled or removed) | 'not_eligible' (not checked in, or an event without feedback: meetings, past records).
CREATE FUNCTION public.event_feedback_form(_registration uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _r public.event_registrations; _e public.events; _end timestamptz; _state text; _f public.event_feedback;
BEGIN
  SELECT * INTO _r FROM public.event_registrations WHERE id = _registration;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO _e FROM public.events WHERE id = _r.event_id;
  _end := public.event_ends(_e);
  _state := CASE
    WHEN _r.status <> 'attended' OR _e.past_record OR _e.category = 'meeting' OR _e.series_template THEN 'not_eligible'
    WHEN _e.deleted_at IS NOT NULL OR _e.status <> 'published' OR _end IS NULL OR now() >= _end + interval '14 days' THEN 'closed'
    WHEN now() < _end THEN 'not_yet'
    ELSE 'open' END;
  SELECT * INTO _f FROM public.event_feedback WHERE registration_id = _registration;
  RETURN jsonb_build_object(
    'state', _state,
    'closes_at', CASE WHEN _end IS NULL THEN NULL ELSE _end + interval '14 days' END,
    'event', jsonb_build_object('id', _e.id, 'title', _e.title, 'all_day', _e.all_day, 'start_at', _e.start_at,
      'end_at', _e.end_at, 'start_date', _e.start_date, 'end_date', _e.end_date),
    'questions', CASE WHEN _state = 'not_eligible' THEN '[]'::jsonb ELSE public.event_feedback_questions_json(_e.id) END,
    'response', CASE WHEN _f.registration_id IS NULL THEN NULL ELSE jsonb_build_object('rating', _f.rating,
      'enjoyed', _f.enjoyed, 'improve', _f.improve, 'answers', _f.answers, 'share_name', _f.share_name,
      'updated_at', _f.updated_at) END);
END $$;

-- Saves (or replaces) one registration's response while the form is open. p_feedback: { rating: 1–5, enjoyed, improve,
-- answers: { <question id>: value }, share_name }.
CREATE FUNCTION public.event_feedback_save(_registration uuid, p_feedback jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _r public.event_registrations; _form jsonb; _rating integer; _enjoyed text; _improve text; _answers jsonb;
BEGIN
  SELECT * INTO _r FROM public.event_registrations WHERE id = _registration;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not allowed'; END IF;
  PERFORM 1 FROM public.events WHERE id = _r.event_id FOR SHARE;
  _form := public.event_feedback_form(_registration);
  IF _form->>'state' = 'not_eligible' THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF _form->>'state' <> 'open' THEN RAISE EXCEPTION 'Feedback is closed'; END IF;
  IF p_feedback IS NULL OR jsonb_typeof(p_feedback) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_feedback) k WHERE k NOT IN ('rating', 'enjoyed', 'improve', 'answers', 'share_name'))
     OR jsonb_typeof(p_feedback->'rating') IS DISTINCT FROM 'number'
     OR (p_feedback ? 'enjoyed' AND jsonb_typeof(p_feedback->'enjoyed') NOT IN ('string', 'null'))
     OR (p_feedback ? 'improve' AND jsonb_typeof(p_feedback->'improve') NOT IN ('string', 'null'))
     OR (p_feedback ? 'share_name' AND jsonb_typeof(p_feedback->'share_name') <> 'boolean') THEN
    RAISE EXCEPTION 'Invalid answer';
  END IF;
  IF (p_feedback->>'rating')::numeric NOT IN (1, 2, 3, 4, 5) THEN RAISE EXCEPTION 'Please give a rating from 1 to 5'; END IF;
  _rating := (p_feedback->>'rating')::numeric::integer;
  _enjoyed := nullif(btrim(coalesce(p_feedback->>'enjoyed', '')), '');
  _improve := nullif(btrim(coalesce(p_feedback->>'improve', '')), '');
  IF char_length(coalesce(_enjoyed, '')) > 2000 OR char_length(coalesce(_improve, '')) > 2000 THEN RAISE EXCEPTION 'Invalid answer'; END IF;
  _answers := public.event_feedback_answers_clean(_r.event_id, p_feedback->'answers');
  INSERT INTO public.event_feedback AS f (registration_id, event_id, rating, enjoyed, improve, answers, share_name)
  VALUES (_registration, _r.event_id, _rating, _enjoyed, _improve, _answers, coalesce((p_feedback->>'share_name')::boolean, false))
  ON CONFLICT (registration_id) DO UPDATE SET rating = EXCLUDED.rating, enjoyed = EXCLUDED.enjoyed, improve = EXCLUDED.improve,
    -- Answers to questions archived since stay; answers to active questions are replaced.
    answers = EXCLUDED.answers || (SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) FROM jsonb_each(f.answers) x(k, v)
      WHERE EXISTS (SELECT 1 FROM public.event_feedback_questions q WHERE q.id::text = k AND q.archived_at IS NOT NULL)),
    share_name = EXCLUDED.share_name, updated_at = now();
  RETURN public.event_feedback_form(_registration);
END $$;

-- Members: their own feedback form for an event (their checked-in registration), and saving it.
CREATE FUNCTION public.get_my_event_feedback(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _reg uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_accepted_privacy_notice() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT id INTO _reg FROM public.event_registrations WHERE event_id = p_event AND user_id = auth.uid() AND status = 'attended';
  IF _reg IS NULL THEN RETURN jsonb_build_object('state', 'not_eligible'); END IF;
  RETURN public.event_feedback_form(_reg);
END $$;

CREATE FUNCTION public.submit_my_event_feedback(p_event uuid, p_feedback jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _reg uuid;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND status = 'active' AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  SELECT id INTO _reg FROM public.event_registrations WHERE event_id = p_event AND user_id = auth.uid() AND status = 'attended';
  IF _reg IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN public.event_feedback_save(_reg, p_feedback);
END $$;

-- Guests, walk-ins and members through the thank-you email's signed link (server code, after checking the signature).
CREATE FUNCTION public.guest_feedback_form(p_registration uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.event_feedback_form(p_registration)
$$;

CREATE FUNCTION public.guest_feedback_submit(p_registration uuid, p_feedback jsonb) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT public.event_feedback_save(p_registration, p_feedback)
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Results for the organisers

-- Every response (newest change first) with the rating summary, the questions (archived ones too, while answers to them
-- remain) and the name only when the person chose to share it. Never the registration or the person's id.
CREATE FUNCTION public.get_event_feedback(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_accepted_privacy_notice() OR NOT public.is_event_organiser(p_event) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  RETURN jsonb_build_object(
    'count', (SELECT count(*) FROM public.event_feedback WHERE event_id = p_event),
    'average', (SELECT round(avg(rating)::numeric, 2) FROM public.event_feedback WHERE event_id = p_event),
    'ratings', (SELECT jsonb_object_agg(n, (SELECT count(*) FROM public.event_feedback f WHERE f.event_id = p_event AND f.rating = n))
      FROM generate_series(1, 5) n),
    'questions', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'type', q.type, 'label', q.label,
        'options', q.options, 'archived', q.archived_at IS NOT NULL) ORDER BY q.archived_at NULLS FIRST, q.position, q.created_at), '[]'::jsonb)
      FROM public.event_feedback_questions q WHERE q.event_id = p_event
        AND (q.archived_at IS NULL OR EXISTS (SELECT 1 FROM public.event_feedback f WHERE f.event_id = p_event AND f.answers ? q.id::text))),
    'responses', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'rating', f.rating, 'enjoyed', f.enjoyed, 'improve', f.improve, 'answers', f.answers,
        'name', CASE WHEN f.share_name THEN coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(g.full_name), '')) END,
        'date', (f.updated_at AT TIME ZONE 'Europe/London')::date) ORDER BY f.updated_at DESC), '[]'::jsonb)
      FROM public.event_feedback f
      JOIN public.event_registrations r ON r.id = f.registration_id
      LEFT JOIN public.profiles p ON p.id = r.user_id AND p.deleted_at IS NULL
      LEFT JOIN public.event_guests g ON g.registration_id = r.id
      WHERE f.event_id = p_event));
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Grants

REVOKE ALL ON FUNCTION public.event_feedback_questions_json(uuid), public.event_feedback_answers_clean(uuid, jsonb),
  public.event_feedback_form(uuid), public.event_feedback_save(uuid, jsonb),
  public.guest_feedback_form(uuid), public.guest_feedback_submit(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guest_feedback_form(uuid), public.guest_feedback_submit(uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.get_event_feedback_questions(uuid), public.set_event_feedback_questions(uuid, jsonb),
  public.get_my_event_feedback(uuid), public.submit_my_event_feedback(uuid, jsonb), public.get_event_feedback(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_event_feedback_questions(uuid), public.set_event_feedback_questions(uuid, jsonb),
  public.get_my_event_feedback(uuid), public.submit_my_event_feedback(uuid, jsonb), public.get_event_feedback(uuid)
  TO authenticated;
