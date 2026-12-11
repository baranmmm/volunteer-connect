-- Mailing list: Branch Managers have full control of their branch's list (the user's decision, 2026-12-11). On top of
-- 20270101090000_mailing_list.sql, applied in the same run:
-- * Tags: any name (the blocked-word list is removed).
-- * Segments filter on everything stored about a contact: tags, how and when they joined, the branches they follow, the
--   public events they registered for or attended (any branch), and their answers to event questions
--   (answers: [{question_id, value | contains}], all must match; value "__other__" = answered "Other").
-- * A contact's counts, history and answers cover every public event, not only the branch's own.
-- * Edit a contact's name; remove a contact from the branch's list (their branch and the branch's tags on them).
-- * The contact list returns up to 5000 rows a page (export).

-- ---------------------------------------------------------------------------------------------------------------
-- Tags: any name

CREATE OR REPLACE FUNCTION public.mailing_tag_name(_branch uuid, _name text, _except uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _n text := regexp_replace(btrim(coalesce(_name, '')), '\s+', ' ', 'g');
BEGIN
  IF char_length(_n) NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'Invalid tag name'; END IF;
  IF EXISTS (SELECT 1 FROM public.mailing_tags WHERE branch_id = _branch AND lower(name) = lower(_n) AND id IS DISTINCT FROM _except) THEN
    RAISE EXCEPTION 'A tag with this name already exists';
  END IF;
  RETURN _n;
END $$;

DROP FUNCTION public.mailing_tag_name_blocked(text);

-- ---------------------------------------------------------------------------------------------------------------
-- Answers

-- Whether a stored answer matches a filter condition: {"value": x} (equal, one of the chosen options, or "__other__"
-- for an "Other" answer) or {"contains": "text"} (case-insensitive, in text answers, "Other" texts and options).
CREATE FUNCTION public.mailing_answer_matches(_v jsonb, _c jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN _c ? 'contains' THEN position(lower(_c ->> 'contains') IN lower(CASE jsonb_typeof(_v)
      WHEN 'string' THEN _v #>> '{}'
      WHEN 'object' THEN coalesce(_v ->> 'other', '') || ' '
        || coalesce((SELECT string_agg(x, ' ') FROM jsonb_array_elements_text(coalesce(_v -> 'choices', '[]'::jsonb)) x), '')
      ELSE _v::text END)) > 0
    WHEN _c ? 'value' THEN CASE
      WHEN _c ->> 'value' = '__other__' THEN jsonb_typeof(_v) = 'object' AND nullif(btrim(coalesce(_v ->> 'other', '')), '') IS NOT NULL
      ELSE _v = _c -> 'value' OR (jsonb_typeof(_v) = 'object' AND jsonb_typeof(_c -> 'value') = 'string'
        AND coalesce(_v -> 'choices', '[]'::jsonb) ? (_c ->> 'value')) END
    ELSE true END
$$;

-- The answers of the registrations made with a contact's email (registered, waitlisted, attended or no-show).
CREATE FUNCTION public.mailing_contact_answers(_email text) RETURNS TABLE (event_id uuid, question_id uuid, value jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT r.event_id, a.question_id, a.value
  FROM public.registration_answers a JOIN public.event_registrations r ON r.id = a.registration_id
  LEFT JOIN public.event_guests g ON g.registration_id = r.id AND r.guest
  LEFT JOIN public.profiles p ON p.id = r.user_id AND NOT r.guest AND p.deleted_at IS NULL
  WHERE lower(btrim(coalesce(g.email, p.email))) = _email AND r.status IN ('registered', 'waitlisted', 'attended', 'no_show')
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Segments

-- As in 20270101090000_mailing_list.sql, plus branches_any (follows any of these branches) and answers; events may
-- be any public event.
CREATE OR REPLACE FUNCTION public.mailing_filter_clean(_branch uuid, _f jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _in jsonb := coalesce(_f, '{}'::jsonb); _out jsonb := '{}'::jsonb; _k text; _ids uuid[]; _src text[]; _d date; _n integer;
  _c jsonb; _answers jsonb := '[]'::jsonb;
BEGIN
  IF jsonb_typeof(_in) <> 'object' THEN RAISE EXCEPTION 'Invalid segment'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(_in) k WHERE k NOT IN ('tags_any', 'tags_none', 'sources', 'joined_after',
      'joined_before', 'attended_events', 'registered_events', 'min_attended', 'attended_since', 'branches_any', 'answers')) THEN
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
    AND (NOT _f ? 'answers' OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(_f -> 'answers') c
      WHERE NOT EXISTS (SELECT 1 FROM public.mailing_contact_answers(s.email) a
        WHERE a.question_id = (c ->> 'question_id')::uuid AND public.mailing_answer_matches(a.value, c))))
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Contacts

CREATE OR REPLACE FUNCTION public.mailing_contact_json(_s public.subscribers, _branch uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', _s.id, 'email', _s.email, 'full_name', _s.full_name, 'source', _s.source,
    'joined_at', _s.confirmed_at,
    'registered', (SELECT count(*) FROM public.subscriber_events se JOIN public.events e ON e.id = se.event_id
      WHERE se.subscriber_id = _s.id AND e.deleted_at IS NULL),
    'attended', (SELECT count(*) FROM public.subscriber_events se JOIN public.events e ON e.id = se.event_id
      WHERE se.subscriber_id = _s.id AND se.attended AND e.deleted_at IS NULL),
    'last_attended', (SELECT max(public.event_starts(e)) FROM public.subscriber_events se JOIN public.events e ON e.id = se.event_id
      WHERE se.subscriber_id = _s.id AND se.attended AND e.deleted_at IS NULL),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id)
      FROM public.subscriber_branches sb JOIN public.branches b ON b.id = sb.branch_id
      WHERE sb.subscriber_id = _s.id AND b.deleted_at IS NULL), '[]'::jsonb),
    'tags', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) ORDER BY lower(t.name))
      FROM public.subscriber_tags st JOIN public.mailing_tags t ON t.id = st.tag_id
      WHERE st.subscriber_id = _s.id AND t.branch_id = _branch), '[]'::jsonb))
$$;

-- Contacts who follow the caller's branch; up to 5000 a page (export).
CREATE OR REPLACE FUNCTION public.get_mailing_contacts(p_search text DEFAULT NULL, p_filter jsonb DEFAULT NULL, p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid := public.mailing_branch(); _f jsonb; _q text := lower(btrim(coalesce(p_search, '')));
BEGIN
  IF _branch IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  _f := public.mailing_filter_clean(_branch, p_filter);
  RETURN (WITH m AS (
      SELECT s.* FROM public.subscribers s WHERE s.id IN (SELECT public.mailing_segment_ids(_branch, _f))
        AND (_q = '' OR position(_q IN s.email) > 0 OR position(_q IN lower(coalesce(s.full_name, ''))) > 0)),
    page AS (SELECT m.* FROM m ORDER BY m.confirmed_at DESC, m.id
      LIMIT least(greatest(coalesce(p_limit, 50), 1), 5000) OFFSET greatest(coalesce(p_offset, 0), 0))
    SELECT jsonb_build_object('total', (SELECT count(*) FROM m),
      'contacts', coalesce((SELECT jsonb_agg(public.mailing_contact_json(page::public.subscribers, _branch) ORDER BY page.confirmed_at DESC, page.id)
        FROM page), '[]'::jsonb)));
END $$;

-- One contact: every public event they registered for or attended, with their answers, and who added each tag.
CREATE OR REPLACE FUNCTION public.get_mailing_contact(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid := public.mailing_branch(); _s public.subscribers;
BEGIN
  IF _branch IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO _s FROM public.subscribers s WHERE s.id = p_id AND s.id IN (SELECT public.mailing_segment_ids(_branch, '{}'::jsonb));
  IF NOT FOUND THEN RAISE EXCEPTION 'Contact not found'; END IF;
  RETURN public.mailing_contact_json(_s, _branch) || jsonb_build_object(
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('event_id', e.id, 'title', e.title, 'starts_at', public.event_starts(e),
        'branch', b.name, 'attended', se.attended,
        'answers', coalesce((SELECT jsonb_agg(jsonb_build_object('question_id', q.id, 'label', q.label, 'type', q.type, 'value', a.value)
            ORDER BY q.position, q.id)
          FROM public.mailing_contact_answers(_s.email) a JOIN public.event_questions q ON q.id = a.question_id
          WHERE a.event_id = e.id), '[]'::jsonb))
        ORDER BY public.event_starts(e) DESC NULLS LAST, e.id)
      FROM public.subscriber_events se JOIN public.events e ON e.id = se.event_id LEFT JOIN public.branches b ON b.id = e.branch_id
      WHERE se.subscriber_id = _s.id AND e.deleted_at IS NULL), '[]'::jsonb),
    'tag_history', coalesce((SELECT jsonb_agg(jsonb_build_object('tag_id', t.id, 'name', t.name, 'added_at', st.added_at,
        'added_by', p.full_name) ORDER BY st.added_at, t.id)
      FROM public.subscriber_tags st JOIN public.mailing_tags t ON t.id = st.tag_id LEFT JOIN public.profiles p ON p.id = st.added_by
      WHERE st.subscriber_id = _s.id AND t.branch_id = _branch), '[]'::jsonb));
END $$;

-- Edits a contact's name (empty = no name).
CREATE FUNCTION public.update_mailing_contact(p_id uuid, p_full_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid; _name text := nullif(regexp_replace(btrim(coalesce(p_full_name, '')), '\s+', ' ', 'g'), ''); _s public.subscribers;
BEGIN
  PERFORM public.require_privacy_accepted();
  _branch := public.mailing_branch();
  IF _branch IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF char_length(coalesce(_name, '')) > 120 THEN RAISE EXCEPTION 'Invalid subscriber details'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mailing_segment_ids(_branch, '{}'::jsonb) i WHERE i = p_id) THEN RAISE EXCEPTION 'Contact not found'; END IF;
  UPDATE public.subscribers SET full_name = _name, updated_at = now() WHERE id = p_id RETURNING * INTO _s;
  RETURN public.mailing_contact_json(_s, _branch);
END $$;

-- Removes a contact from the caller's branch list: their branch and the branch's tags on them. They keep following
-- their other branches.
CREATE FUNCTION public.remove_mailing_contact(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid;
BEGIN
  PERFORM public.require_privacy_accepted();
  _branch := public.mailing_branch();
  IF _branch IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mailing_segment_ids(_branch, '{}'::jsonb) i WHERE i = p_id) THEN RAISE EXCEPTION 'Contact not found'; END IF;
  DELETE FROM public.subscriber_tags st USING public.mailing_tags t WHERE st.tag_id = t.id AND t.branch_id = _branch AND st.subscriber_id = p_id;
  DELETE FROM public.subscriber_branches WHERE subscriber_id = p_id AND branch_id = _branch;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Grants

REVOKE ALL ON FUNCTION public.mailing_answer_matches(jsonb, jsonb), public.mailing_contact_answers(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_mailing_contact(uuid, text), public.remove_mailing_contact(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_mailing_contact(uuid, text), public.remove_mailing_contact(uuid) TO authenticated;
