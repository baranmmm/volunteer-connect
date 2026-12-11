-- Mailing list (PR D of the registration forms / mailing list plan, approved 2026-12-11 with changes c, d, e, f, g):
-- * The existing "Get event updates" subscribers become the mailing list (consent, double opt-in and unsubscribes carry
--   over unchanged).
-- * No "any branch": every subscriber follows one or more specific branches (subscriber_branches, from
--   subscribers.branch_id, which is dropped). The migration stops if a subscriber who has not unsubscribed has no branch.
--   "Keep me informed" on a guest registration follows the event's branch (a branch event), every branch of its region
--   (a region event), or the branch the guest picks (a national event: event_guests.keep_informed_branch_id).
-- * Members can tick "Keep me informed" when they register (keep_me_informed): their email is already verified, so they
--   are confirmed at once (source 'member_registration').
-- * Attendance history (subscriber_events): the public events a subscriber registered for or attended, matched by email
--   (guest or member registrations), kept while they stay subscribed (also after guest registrations are purged).
--   Backfilled for current subscribers.
-- * Tags (mailing_tags per branch, subscriber_tags with who added them). Tag names are checked against a blocked-word
--   list (EN/TR): no grouping by religion, ethnicity or nationality.
-- * Segments (mailing_segments per branch): a saved filter on tags, how people joined, when they joined, and the
--   branch's events they registered for or attended. Never on answers.
-- * Who: the mailing list (contacts, tags, segments, segment sends) is for the branch's Branch Managers only, about
--   contacts who follow their branch, and only the history of their branch's events. Regional Directors and National
--   Coordinators see counts per branch. No sharing.
-- * Unsubscribe also deletes the contact's branches, tags and attendance history (only the address stays as "do not
--   email").
-- * Sending (Brevo free plan): announcements send at most email_announcement_daily_limit() = 150 a London day, inside
--   the app's 280, so confirmations and reminders always have room; the rest waits for the following days. A send
--   shows its estimate (days, last day, whether that is before the event) and its progress (event_announcements:
--   recipients, sent, skipped, failed; waiting = the rest). A test send goes to the sender only (5 an hour).
-- RLS stays on; the new tables have no client access (RPCs only).

-- ---------------------------------------------------------------------------------------------------------------
-- Guard: subscribers without a branch ("any branch")

DO $$
DECLARE _n integer;
BEGIN
  SELECT count(*) INTO _n FROM public.subscribers WHERE branch_id IS NULL AND unsubscribed_at IS NULL;
  RAISE NOTICE 'mailing list: % subscriber(s) without a branch ("any branch")', _n;
  IF _n > 0 THEN
    RAISE EXCEPTION 'Stopped: % subscriber(s) chose "any branch"; ask the user before migrating them', _n;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Tables

CREATE TABLE public.subscriber_branches (
  subscriber_id uuid NOT NULL REFERENCES public.subscribers(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subscriber_id, branch_id)
);
CREATE INDEX subscriber_branches_branch_idx ON public.subscriber_branches (branch_id);

INSERT INTO public.subscriber_branches (subscriber_id, branch_id, created_at)
SELECT id, branch_id, coalesce(confirmed_at, created_at) FROM public.subscribers
WHERE branch_id IS NOT NULL AND unsubscribed_at IS NULL;

ALTER TABLE public.subscribers DROP COLUMN branch_id;  -- with subscribers_active_idx
CREATE INDEX subscribers_active_idx ON public.subscribers (confirmed_at) WHERE confirmed_at IS NOT NULL AND unsubscribed_at IS NULL;
ALTER TABLE public.subscribers DROP CONSTRAINT subscribers_source_check;
ALTER TABLE public.subscribers ADD CONSTRAINT subscribers_source_check
  CHECK (source IN ('landing', 'event_registration', 'member_registration'));

-- A guest's branch for "Keep me informed" at a national event.
ALTER TABLE public.event_guests ADD COLUMN keep_informed_branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL;
CREATE INDEX event_guests_keep_informed_branch_idx ON public.event_guests (keep_informed_branch_id) WHERE keep_informed_branch_id IS NOT NULL;

CREATE TABLE public.subscriber_events (
  subscriber_id uuid NOT NULL REFERENCES public.subscribers(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  registered_at timestamptz NOT NULL,
  attended boolean NOT NULL DEFAULT false,
  PRIMARY KEY (subscriber_id, event_id)
);
CREATE INDEX subscriber_events_event_idx ON public.subscriber_events (event_id);

CREATE TABLE public.mailing_tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 40),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX mailing_tags_branch_name_key ON public.mailing_tags (branch_id, lower(name));
CREATE INDEX mailing_tags_created_by_idx ON public.mailing_tags (created_by);

CREATE TABLE public.subscriber_tags (
  subscriber_id uuid NOT NULL REFERENCES public.subscribers(id) ON DELETE CASCADE,
  tag_id uuid NOT NULL REFERENCES public.mailing_tags(id) ON DELETE CASCADE,
  added_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subscriber_id, tag_id)
);
CREATE INDEX subscriber_tags_tag_idx ON public.subscriber_tags (tag_id);
CREATE INDEX subscriber_tags_added_by_idx ON public.subscriber_tags (added_by);

CREATE TABLE public.mailing_segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 80),
  filter jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(filter) = 'object'),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX mailing_segments_branch_name_key ON public.mailing_segments (branch_id, lower(name));
CREATE INDEX mailing_segments_created_by_idx ON public.mailing_segments (created_by);
CREATE INDEX mailing_segments_updated_by_idx ON public.mailing_segments (updated_by);

-- The send log: a segment send (target 'segment', the segment's name and filter as sent) and its progress.
ALTER TABLE public.event_announcements DROP CONSTRAINT event_announcements_target_check;
ALTER TABLE public.event_announcements
  ADD CONSTRAINT event_announcements_target_check CHECK (target IN ('all', 'region', 'branch', 'segment')),
  ADD COLUMN segment_id uuid REFERENCES public.mailing_segments(id) ON DELETE SET NULL,
  ADD COLUMN segment_name text CHECK (segment_name IS NULL OR char_length(segment_name) <= 80),
  ADD COLUMN filter jsonb,
  ADD COLUMN sent integer NOT NULL DEFAULT 0,
  ADD COLUMN skipped integer NOT NULL DEFAULT 0,
  ADD COLUMN failed integer NOT NULL DEFAULT 0;
CREATE INDEX event_announcements_segment_idx ON public.event_announcements (segment_id) WHERE segment_id IS NOT NULL;

ALTER TABLE public.email_outbox ADD COLUMN announcement_id uuid REFERENCES public.event_announcements(id) ON DELETE SET NULL;
CREATE INDEX email_outbox_announcement_idx ON public.email_outbox (announcement_id) WHERE announcement_id IS NOT NULL;

-- Earlier announcements: their emails were queued in the same transaction (same created_at).
UPDATE public.email_outbox o SET announcement_id = a.id FROM public.event_announcements a
WHERE o.template = 'event_announcement' AND o.event_id = a.event_id AND o.created_at = a.created_at AND o.announcement_id IS NULL;
UPDATE public.event_announcements a SET
  sent = (SELECT count(*) FROM public.email_outbox o WHERE o.announcement_id = a.id AND o.status = 'sent'),
  skipped = (SELECT count(*) FROM public.email_outbox o WHERE o.announcement_id = a.id AND o.status IN ('skipped', 'cancelled')),
  failed = (SELECT count(*) FROM public.email_outbox o WHERE o.announcement_id = a.id AND o.status = 'failed');

ALTER TABLE public.subscriber_branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriber_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mailing_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriber_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mailing_segments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscriber_branches, public.subscriber_events, public.mailing_tags, public.subscriber_tags, public.mailing_segments
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.subscriber_branches, public.subscriber_events, public.mailing_tags, public.subscriber_tags, public.mailing_segments
  TO service_role;
CREATE POLICY subscriber_branches_service ON public.subscriber_branches FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY subscriber_events_service ON public.subscriber_events FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY mailing_tags_service ON public.mailing_tags FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY subscriber_tags_service ON public.subscriber_tags FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY mailing_segments_service ON public.mailing_segments FOR ALL TO service_role USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------------------------------------------------------
-- Access and helpers

-- The caller's branch when they may use the mailing list: an active Branch Manager of a branch that exists, with the
-- current privacy notice confirmed. NULL otherwise.
CREATE FUNCTION public.mailing_branch() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.branch_id FROM public.profiles p
  WHERE p.id = auth.uid() AND p.status = 'active' AND p.deleted_at IS NULL AND p.branch_id IS NOT NULL
    AND public.has_role(auth.uid(), 'branch_manager') AND public.session_ok() AND public.has_accepted_privacy_notice()
    AND EXISTS (SELECT 1 FROM public.branches b WHERE b.id = p.branch_id AND b.deleted_at IS NULL)
$$;

-- Tag names that would group people by religion, ethnicity or nationality (EN/TR). Whole words, or words starting with
-- a stem. Case (also of Turkish letters), dotted/dotless i (chr(775) is the combining dot) and circumflexes are ignored.
CREATE FUNCTION public.mailing_tag_name_blocked(_name text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  WITH w AS (
    SELECT unnest(regexp_split_to_array(
      replace(lower(translate(coalesce(_name, ''), 'İŞĞÜÖÇÂÎÛıâîû', 'işğüöçaiuiaiu')), chr(775), ''),
      '[[:space:][:punct:]]+')) AS word)
  SELECT EXISTS (SELECT 1 FROM w WHERE w.word <> '' AND (
    w.word = ANY (ARRAY[
      -- religion and belief
      'religion', 'religions', 'religious', 'faith', 'faiths', 'belief', 'beliefs', 'jew', 'jews', 'orthodox', 'sunni', 'shia',
      'shiite', 'alevi', 'alevis', 'alawite', 'sufi', 'ahmadi', 'mosque', 'church', 'synagogue', 'temple', 'gurdwara', 'halal',
      'kosher', 'hijab', 'din', 'dini', 'dinler', 'inanç', 'deist', 'sünni', 'şii', 'cami', 'camii', 'kilise', 'sinagog', 'helal',
      'koşer', 'tesettür',
      -- race and ethnicity
      'race', 'races', 'black', 'white', 'asian', 'african', 'caribbean', 'arab', 'arabs', 'hispanic', 'latino', 'latina',
      'gypsy', 'kurd', 'kurds', 'kurdish', 'turk', 'turks', 'turkish', 'persian', 'armenian', 'irk', 'irki', 'türk', 'türkler',
      'kürt', 'kürtler', 'arap', 'araplar', 'ermeni', 'rum', 'süryani', 'yezidi', 'azeri', 'çerkez', 'laz', 'zaza',
      -- nationality
      'british', 'english', 'scottish', 'welsh', 'irish', 'syrian', 'iraqi', 'iranian', 'afghan', 'pakistani', 'indian',
      'bangladeshi', 'somali', 'nigerian', 'polish', 'romanian', 'bulgarian', 'albanian', 'ukrainian', 'russian', 'chinese',
      'american', 'european', 'foreign', 'foreigner', 'foreigners', 'suriyeli', 'afgan', 'iranli', 'irakli', 'yabanci'])
    OR EXISTS (SELECT 1 FROM unnest(ARRAY[
      'relig', 'muslim', 'moslem', 'islam', 'christian', 'cathol', 'protestant', 'judai', 'jewish', 'hindu', 'sikh', 'buddh',
      'atheis', 'agnostic', 'ethnic', 'racis', 'racial', 'nationalit', 'citizensh', 'immigra', 'migrant', 'refugee',
      'müslüman', 'musluman', 'hristiyan', 'hiristiyan', 'yahudi', 'ateist', 'etnik', 'milliyet', 'uyruk', 'uyruğ',
      'vatandaş', 'mülteci', 'göçmen']) s WHERE left(w.word, char_length(s)) = s)))
$$;

-- A JSON array of uuids (segment filters); anything else is an invalid segment.
CREATE FUNCTION public.mailing_uuid_array(_v jsonb) RETURNS uuid[]
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
BEGIN
  IF _v IS NULL OR jsonb_typeof(_v) = 'null' THEN RETURN '{}'::uuid[]; END IF;
  IF jsonb_typeof(_v) <> 'array' OR jsonb_array_length(_v) > 100
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(_v) x
       WHERE jsonb_typeof(x) <> 'string' OR x #>> '{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'Invalid segment';
  END IF;
  RETURN ARRAY(SELECT DISTINCT (x #>> '{}')::uuid FROM jsonb_array_elements(_v) x);
END $$;

CREATE FUNCTION public.mailing_date(_v jsonb) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
BEGIN
  IF _v IS NULL OR jsonb_typeof(_v) = 'null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(_v) <> 'string' OR _v #>> '{}' !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'Invalid segment'; END IF;
  RETURN (_v #>> '{}')::date;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
  RAISE EXCEPTION 'Invalid segment';
END $$;

-- Checks and normalises a segment filter for a branch. Keys (all optional; empty values are left out):
--   tags_any / tags_none: the branch's tag ids (has any of / has none of);
--   sources: 'landing', 'event_registration', 'member_registration';
--   joined_after / joined_before: "YYYY-MM-DD" (the London date they confirmed);
--   attended_events / registered_events: the branch's public events (attended any of / registered for any of);
--   min_attended: attended at least this many of the branch's events (1-1000);
--   attended_since: "YYYY-MM-DD", attended one of the branch's events that started on or after it.
CREATE FUNCTION public.mailing_filter_clean(_branch uuid, _f jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _in jsonb := coalesce(_f, '{}'::jsonb); _out jsonb := '{}'::jsonb; _k text; _ids uuid[]; _src text[]; _d date; _n integer;
BEGIN
  IF jsonb_typeof(_in) <> 'object' THEN RAISE EXCEPTION 'Invalid segment'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(_in) k WHERE k NOT IN ('tags_any', 'tags_none', 'sources', 'joined_after',
      'joined_before', 'attended_events', 'registered_events', 'min_attended', 'attended_since')) THEN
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
        WHERE e.id = i AND e.scope = 'branch' AND e.branch_id = _branch AND e.audience = 'public' AND e.deleted_at IS NULL)) THEN
      RAISE EXCEPTION 'Invalid segment';
    END IF;
    IF cardinality(_ids) > 0 THEN _out := _out || jsonb_build_object(_k, (SELECT jsonb_agg(i ORDER BY i) FROM unnest(_ids) i)); END IF;
  END LOOP;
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
  RETURN _out;
END $$;

-- The confirmed contacts of a branch that match a cleaned filter.
CREATE FUNCTION public.mailing_segment_ids(_branch uuid, _f jsonb) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id FROM public.subscribers s
  WHERE s.confirmed_at IS NOT NULL AND s.unsubscribed_at IS NULL
    AND EXISTS (SELECT 1 FROM public.subscriber_branches sb WHERE sb.subscriber_id = s.id AND sb.branch_id = _branch)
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
      WHERE se.subscriber_id = s.id AND se.attended AND e.branch_id = _branch AND e.deleted_at IS NULL) >= (_f ->> 'min_attended')::integer)
    AND (NOT _f ? 'attended_since' OR EXISTS (SELECT 1 FROM public.subscriber_events se JOIN public.events e ON e.id = se.event_id
      WHERE se.subscriber_id = s.id AND se.attended AND e.branch_id = _branch AND e.deleted_at IS NULL
        AND public.event_starts(e) >= ((_f ->> 'attended_since')::date::timestamp AT TIME ZONE 'Europe/London')))
$$;

-- A contact as their branch's Branch Managers see it: only that branch's tags and events.
CREATE FUNCTION public.mailing_contact_json(_s public.subscribers, _branch uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', _s.id, 'email', _s.email, 'full_name', _s.full_name, 'source', _s.source,
    'joined_at', _s.confirmed_at,
    'registered', (SELECT count(*) FROM public.subscriber_events se JOIN public.events e ON e.id = se.event_id
      WHERE se.subscriber_id = _s.id AND e.branch_id = _branch AND e.deleted_at IS NULL),
    'attended', (SELECT count(*) FROM public.subscriber_events se JOIN public.events e ON e.id = se.event_id
      WHERE se.subscriber_id = _s.id AND se.attended AND e.branch_id = _branch AND e.deleted_at IS NULL),
    'last_attended', (SELECT max(public.event_starts(e)) FROM public.subscriber_events se JOIN public.events e ON e.id = se.event_id
      WHERE se.subscriber_id = _s.id AND se.attended AND e.branch_id = _branch AND e.deleted_at IS NULL),
    'tags', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) ORDER BY lower(t.name))
      FROM public.subscriber_tags st JOIN public.mailing_tags t ON t.id = st.tag_id
      WHERE st.subscriber_id = _s.id AND t.branch_id = _branch), '[]'::jsonb))
$$;

-- The branches "Keep me informed" follows for an event: its branch, every branch of its region, or (national events)
-- the given branch.
CREATE FUNCTION public.keep_informed_branches(_e public.events, _chosen uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT ARRAY(SELECT b.id FROM public.branches b WHERE b.deleted_at IS NULL AND CASE _e.scope
    WHEN 'branch' THEN b.id = _e.branch_id
    WHEN 'region' THEN b.region_id = _e.region_id
    ELSE b.id = _chosen END ORDER BY b.id)
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Attendance history

CREATE FUNCTION public.registration_email(_r public.event_registrations) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT lower(btrim(CASE WHEN _r.guest THEN (SELECT g.email FROM public.event_guests g WHERE g.registration_id = _r.id)
    ELSE (SELECT p.email FROM public.profiles p WHERE p.id = _r.user_id AND p.deleted_at IS NULL) END))
$$;

-- Fills a confirmed subscriber's history from the registrations with their email (public events only).
CREATE FUNCTION public.subscriber_history_backfill(_subscriber uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _email text; _n integer;
BEGIN
  SELECT email INTO _email FROM public.subscribers WHERE id = _subscriber AND confirmed_at IS NOT NULL AND unsubscribed_at IS NULL;
  IF _email IS NULL THEN RETURN 0; END IF;
  INSERT INTO public.subscriber_events AS se (subscriber_id, event_id, registered_at, attended)
  SELECT _subscriber, r.event_id, max(r.registered_at), bool_or(r.status = 'attended')
  FROM public.event_registrations r JOIN public.events e ON e.id = r.event_id
  LEFT JOIN public.event_guests g ON g.registration_id = r.id AND r.guest
  LEFT JOIN public.profiles p ON p.id = r.user_id AND NOT r.guest AND p.deleted_at IS NULL
  WHERE lower(btrim(coalesce(g.email, p.email))) = _email
    AND r.status IN ('registered', 'waitlisted', 'attended', 'no_show') AND e.audience = 'public' AND NOT e.past_record
  GROUP BY r.event_id
  ON CONFLICT (subscriber_id, event_id) DO UPDATE SET attended = se.attended OR excluded.attended;
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $$;

-- Keeps the history current when a registration changes (registered, waitlisted, attended, no-show; a cancellation
-- removes the event).
CREATE FUNCTION public.event_registrations_subscriber_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _sub uuid; _email text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.events e WHERE e.id = NEW.event_id AND e.audience = 'public' AND NOT e.past_record) THEN
    RETURN NULL;
  END IF;
  _email := public.registration_email(NEW);
  IF _email IS NULL THEN RETURN NULL; END IF;
  SELECT id INTO _sub FROM public.subscribers WHERE email = _email AND confirmed_at IS NOT NULL AND unsubscribed_at IS NULL;
  IF _sub IS NULL THEN RETURN NULL; END IF;
  IF NEW.status IN ('registered', 'waitlisted', 'attended', 'no_show') THEN
    INSERT INTO public.subscriber_events AS se (subscriber_id, event_id, registered_at, attended)
    VALUES (_sub, NEW.event_id, NEW.registered_at, NEW.status = 'attended')
    ON CONFLICT (subscriber_id, event_id) DO UPDATE SET attended = excluded.attended, registered_at = excluded.registered_at;
  ELSE
    DELETE FROM public.subscriber_events WHERE subscriber_id = _sub AND event_id = NEW.event_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER event_registrations_subscriber_history AFTER INSERT OR UPDATE OF status ON public.event_registrations
  FOR EACH ROW EXECUTE FUNCTION public.event_registrations_subscriber_history();

SELECT public.subscriber_history_backfill(id) FROM public.subscribers WHERE confirmed_at IS NOT NULL AND unsubscribed_at IS NULL;

-- ---------------------------------------------------------------------------------------------------------------
-- Subscribing (server only, as before) and members

-- "Get event updates" with one or more branches: as in 20261130090100_public_events_v2_functions.sql (double opt-in;
-- the answer never reveals whether the address is subscribed; re-sending throttled to 10 minutes). A new or renewed
-- signup replaces the branches; a confirmed subscriber is left unchanged.
CREATE FUNCTION public.subscriber_signup(p_email text, p_name text, p_branches uuid[], p_source text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _email text := lower(btrim(coalesce(p_email, ''))); _name text := nullif(btrim(coalesce(p_name, '')), ''); _s public.subscribers;
  _branches uuid[] := ARRAY(SELECT DISTINCT b FROM unnest(coalesce(p_branches, '{}'::uuid[])) b WHERE b IS NOT NULL);
BEGIN
  IF char_length(_email) > 254 OR _email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR char_length(coalesce(_name, '')) > 120
     OR p_source IS NULL OR p_source NOT IN ('landing', 'event_registration') THEN RAISE EXCEPTION 'Invalid subscriber details'; END IF;
  IF cardinality(_branches) = 0 THEN RAISE EXCEPTION 'Please choose a branch'; END IF;
  IF cardinality(_branches) > 50 OR EXISTS (SELECT 1 FROM unnest(_branches) b
      WHERE NOT EXISTS (SELECT 1 FROM public.branches WHERE id = b AND deleted_at IS NULL)) THEN
    RAISE EXCEPTION 'Branch not found';
  END IF;
  SELECT * INTO _s FROM public.subscribers WHERE email = _email FOR UPDATE;
  IF FOUND AND _s.confirmed_at IS NOT NULL AND _s.unsubscribed_at IS NULL THEN
    RETURN jsonb_build_object('subscriber_id', _s.id, 'action', 'already');
  END IF;
  IF FOUND AND _s.confirm_sent_at > now() - interval '10 minutes' THEN
    RETURN jsonb_build_object('subscriber_id', _s.id, 'action', 'throttled');
  END IF;
  IF FOUND THEN
    UPDATE public.subscribers SET full_name = _name, consent_at = now(), source = p_source,
      confirmed_at = NULL, unsubscribed_at = NULL, confirm_sent_at = now(), updated_at = now()
    WHERE id = _s.id RETURNING * INTO _s;
    DELETE FROM public.subscriber_branches WHERE subscriber_id = _s.id;
  ELSE
    INSERT INTO public.subscribers (email, full_name, source, confirm_sent_at)
    VALUES (_email, _name, p_source, now()) RETURNING * INTO _s;
  END IF;
  INSERT INTO public.subscriber_branches (subscriber_id, branch_id) SELECT _s.id, b FROM unnest(_branches) b;
  PERFORM public.enqueue_email('subscriber_confirm', NULL, _s.id, NULL, '{}'::jsonb);
  RETURN jsonb_build_object('subscriber_id', _s.id, 'action', 'confirm_sent');
END $$;

-- The one-branch form (the current app): no branch is no longer allowed.
CREATE OR REPLACE FUNCTION public.subscriber_signup(p_email text, p_name text, p_branch uuid, p_source text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_branch IS NULL THEN RAISE EXCEPTION 'Please choose a branch'; END IF;
  RETURN public.subscriber_signup(p_email, p_name, ARRAY[p_branch], p_source);
END $$;

CREATE OR REPLACE FUNCTION public.subscriber_confirm(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _s public.subscribers;
BEGIN
  SELECT * INTO _s FROM public.subscribers WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Link is no longer valid'; END IF;
  IF _s.unsubscribed_at IS NOT NULL THEN RETURN jsonb_build_object('state', 'unsubscribed'); END IF;
  IF _s.confirmed_at IS NULL THEN
    IF _s.confirm_sent_at < now() - interval '7 days' THEN RAISE EXCEPTION 'Link is no longer valid'; END IF;
    UPDATE public.subscribers SET confirmed_at = now(), updated_at = now() WHERE id = p_id;
    PERFORM public.subscriber_history_backfill(p_id);
  END IF;
  RETURN jsonb_build_object('state', 'confirmed');
END $$;

-- Unsubscribe: no more announcements; the name, branches, tags and history are removed, the address stays only as
-- "do not email".
CREATE OR REPLACE FUNCTION public.subscriber_unsubscribe(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.subscribers SET unsubscribed_at = coalesce(unsubscribed_at, now()), full_name = NULL, updated_at = now() WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Link is no longer valid'; END IF;
  UPDATE public.email_outbox SET status = 'cancelled' WHERE subscriber_id = p_id AND status = 'pending';
  DELETE FROM public.subscriber_branches WHERE subscriber_id = p_id;
  DELETE FROM public.subscriber_tags WHERE subscriber_id = p_id;
  DELETE FROM public.subscriber_events WHERE subscriber_id = p_id;
  RETURN jsonb_build_object('state', 'unsubscribed');
END $$;

-- Guest registration: as in 20261231090000_event_registration_forms.sql, plus the branch for "Keep me informed" at a
-- national event (p_keep_informed_branch; ignored for branch and region events).
DROP FUNCTION public.guest_register(uuid, text, text, text, integer, boolean, jsonb);
CREATE FUNCTION public.guest_register(p_event uuid, p_name text, p_email text, p_phone text, p_places integer, p_keep_informed boolean,
  p_answers jsonb DEFAULT NULL, p_keep_informed_branch uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _email text := lower(btrim(coalesce(p_email, ''))); _name text := btrim(coalesce(p_name, ''));
  _phone text := nullif(btrim(coalesce(p_phone, '')), ''); _r public.event_registrations; _id uuid; _clean jsonb; _branch uuid;
BEGIN
  IF char_length(_name) NOT BETWEEN 1 AND 120 OR char_length(_email) > 254 OR _email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     OR char_length(coalesce(_phone, '')) > 40 THEN RAISE EXCEPTION 'Invalid guest details'; END IF;
  SELECT * INTO _e FROM public.events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND OR NOT public.guest_event_open(_e) THEN RAISE EXCEPTION 'Registration is closed'; END IF;
  IF coalesce(p_places, 0) NOT BETWEEN 1 AND _e.max_places THEN RAISE EXCEPTION 'Invalid number of places'; END IF;
  IF coalesce(p_keep_informed, false) AND _e.scope = 'national' THEN
    IF p_keep_informed_branch IS NULL THEN RAISE EXCEPTION 'Please choose a branch'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_keep_informed_branch AND deleted_at IS NULL) THEN
      RAISE EXCEPTION 'Branch not found';
    END IF;
    _branch := p_keep_informed_branch;
  END IF;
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
    UPDATE public.event_guests SET full_name = _name, phone = _phone, keep_informed = coalesce(p_keep_informed, false),
      keep_informed_branch_id = _branch, confirmed_at = NULL, updated_at = now() WHERE registration_id = _r.id;
    _id := _r.id;
  ELSE
    INSERT INTO public.event_registrations (event_id, user_id, status, show_name, places, guest)
    VALUES (p_event, NULL, 'pending', false, p_places, true) RETURNING id INTO _id;
    INSERT INTO public.event_guests (registration_id, event_id, full_name, email, phone, keep_informed, keep_informed_branch_id)
    VALUES (_id, p_event, _name, _email, _phone, coalesce(p_keep_informed, false), _branch);
  END IF;
  PERFORM public.registration_answers_save(_id, _clean);
  PERFORM public.enqueue_email('guest_confirm', _id, NULL, p_event, '{}'::jsonb);
  RETURN jsonb_build_object('registration_id', _id, 'action', 'confirm_sent');
END $$;

-- The guest's email link: as in 20261130090100_public_events_v2_functions.sql; "Keep me informed" now follows the
-- event's branches (keep_informed_branches) and fills the history. A subscriber already confirmed gains the branches.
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
  _status := CASE WHEN _e.capacity IS NULL OR (SELECT seats FROM public.registration_counts(_event)) + _r.places <= _e.capacity
    THEN 'registered' ELSE 'waitlisted' END;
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

-- A member's "Keep me informed" when they register for a public event: confirmed at once (their email is verified),
-- following the event's branches; for a national event, their own branch or the branches they follow.
CREATE FUNCTION public.keep_me_informed(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _p public.profiles; _branches uuid[]; _sub uuid;
BEGIN
  PERFORM public.require_privacy_accepted();
  SELECT * INTO _p FROM public.profiles WHERE id = auth.uid() AND status = 'active' AND deleted_at IS NULL;
  IF NOT FOUND OR _p.email IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO _e FROM public.events WHERE id = p_event;
  IF NOT FOUND OR NOT public.is_public_event(_e) OR _e.past_record THEN RAISE EXCEPTION 'Event not found'; END IF;
  _branches := public.keep_informed_branches(_e, _p.branch_id);
  IF cardinality(_branches) = 0 THEN
    _branches := ARRAY(SELECT f.branch_id FROM public.user_followed_branches f JOIN public.branches b ON b.id = f.branch_id
      WHERE f.user_id = _p.id AND b.deleted_at IS NULL ORDER BY f.branch_id);
  END IF;
  IF cardinality(_branches) = 0 THEN RAISE EXCEPTION 'Please choose a branch'; END IF;
  INSERT INTO public.subscribers AS s (email, full_name, consent_at, source, confirmed_at)
  VALUES (lower(btrim(_p.email)), _p.full_name, now(), 'member_registration', now())
  ON CONFLICT (email) DO UPDATE SET confirmed_at = coalesce(s.confirmed_at, now()), unsubscribed_at = NULL,
    consent_at = CASE WHEN s.unsubscribed_at IS NOT NULL OR s.confirmed_at IS NULL THEN now() ELSE s.consent_at END,
    source = CASE WHEN s.unsubscribed_at IS NOT NULL OR s.confirmed_at IS NULL THEN 'member_registration' ELSE s.source END,
    full_name = coalesce(s.full_name, excluded.full_name), updated_at = now()
  RETURNING id INTO _sub;
  UPDATE public.email_outbox SET status = 'cancelled' WHERE subscriber_id = _sub AND template = 'subscriber_confirm' AND status = 'pending';
  INSERT INTO public.subscriber_branches (subscriber_id, branch_id) SELECT _sub, b FROM unnest(_branches) b ON CONFLICT DO NOTHING;
  PERFORM public.subscriber_history_backfill(_sub);
  RETURN jsonb_build_object('subscribed', true, 'branches', cardinality(_branches));
END $$;

-- Whether the caller gets event updates (for the registration form's tick).
CREATE FUNCTION public.get_my_event_updates() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('subscribed', s.id IS NOT NULL,
    'branches', coalesce((SELECT jsonb_agg(sb.branch_id ORDER BY sb.branch_id) FROM public.subscriber_branches sb WHERE sb.subscriber_id = s.id), '[]'::jsonb))
  FROM public.profiles p
  LEFT JOIN public.subscribers s ON s.email = lower(btrim(p.email)) AND s.confirmed_at IS NOT NULL AND s.unsubscribed_at IS NULL
  WHERE p.id = auth.uid() AND p.deleted_at IS NULL
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Contacts, tags and segments (the branch's Branch Managers)

-- Contacts who follow the caller's branch, newest first; p_search matches email or name; p_filter as a segment.
CREATE FUNCTION public.get_mailing_contacts(p_search text DEFAULT NULL, p_filter jsonb DEFAULT NULL, p_limit integer DEFAULT 50,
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
      LIMIT least(greatest(coalesce(p_limit, 50), 1), 200) OFFSET greatest(coalesce(p_offset, 0), 0))
    SELECT jsonb_build_object('total', (SELECT count(*) FROM m),
      'contacts', coalesce((SELECT jsonb_agg(public.mailing_contact_json(page::public.subscribers, _branch) ORDER BY page.confirmed_at DESC, page.id)
        FROM page), '[]'::jsonb)));
END $$;

-- One contact with the branch's events they registered for or attended, and who added each tag.
CREATE FUNCTION public.get_mailing_contact(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid := public.mailing_branch(); _s public.subscribers;
BEGIN
  IF _branch IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO _s FROM public.subscribers s WHERE s.id = p_id AND s.id IN (SELECT public.mailing_segment_ids(_branch, '{}'::jsonb));
  IF NOT FOUND THEN RAISE EXCEPTION 'Contact not found'; END IF;
  RETURN public.mailing_contact_json(_s, _branch) || jsonb_build_object(
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('event_id', e.id, 'title', e.title, 'starts_at', public.event_starts(e),
        'attended', se.attended) ORDER BY public.event_starts(e) DESC NULLS LAST, e.id)
      FROM public.subscriber_events se JOIN public.events e ON e.id = se.event_id
      WHERE se.subscriber_id = _s.id AND e.branch_id = _branch AND e.deleted_at IS NULL), '[]'::jsonb),
    'tag_history', coalesce((SELECT jsonb_agg(jsonb_build_object('tag_id', t.id, 'name', t.name, 'added_at', st.added_at,
        'added_by', p.full_name) ORDER BY st.added_at, t.id)
      FROM public.subscriber_tags st JOIN public.mailing_tags t ON t.id = st.tag_id LEFT JOIN public.profiles p ON p.id = st.added_by
      WHERE st.subscriber_id = _s.id AND t.branch_id = _branch), '[]'::jsonb));
END $$;

CREATE FUNCTION public.list_mailing_tags() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid := public.mailing_branch();
BEGIN
  IF _branch IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name,
      'contacts', (SELECT count(*) FROM public.subscriber_tags st JOIN public.subscribers s ON s.id = st.subscriber_id
        WHERE st.tag_id = t.id AND s.confirmed_at IS NOT NULL AND s.unsubscribed_at IS NULL)) ORDER BY lower(t.name), t.id)
    FROM public.mailing_tags t WHERE t.branch_id = _branch), '[]'::jsonb);
END $$;

CREATE FUNCTION public.mailing_tag_name(_branch uuid, _name text, _except uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _n text := regexp_replace(btrim(coalesce(_name, '')), '\s+', ' ', 'g');
BEGIN
  IF char_length(_n) NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'Invalid tag name'; END IF;
  IF public.mailing_tag_name_blocked(_n) THEN RAISE EXCEPTION 'This tag name is not allowed'; END IF;
  IF EXISTS (SELECT 1 FROM public.mailing_tags WHERE branch_id = _branch AND lower(name) = lower(_n) AND id IS DISTINCT FROM _except) THEN
    RAISE EXCEPTION 'A tag with this name already exists';
  END IF;
  RETURN _n;
END $$;

CREATE FUNCTION public.create_mailing_tag(p_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid; _t public.mailing_tags;
BEGIN
  PERFORM public.require_privacy_accepted();
  _branch := public.mailing_branch();
  IF _branch IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  PERFORM id FROM public.branches WHERE id = _branch FOR UPDATE;
  IF (SELECT count(*) FROM public.mailing_tags WHERE branch_id = _branch) >= 100 THEN RAISE EXCEPTION 'Too many tags'; END IF;
  INSERT INTO public.mailing_tags (branch_id, name, created_by) VALUES (_branch, public.mailing_tag_name(_branch, p_name, NULL), auth.uid())
  RETURNING * INTO _t;
  RETURN jsonb_build_object('id', _t.id, 'name', _t.name, 'contacts', 0);
END $$;

CREATE FUNCTION public.rename_mailing_tag(p_id uuid, p_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid; _t public.mailing_tags;
BEGIN
  PERFORM public.require_privacy_accepted();
  _branch := public.mailing_branch();
  IF _branch IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  UPDATE public.mailing_tags SET name = public.mailing_tag_name(_branch, p_name, p_id) WHERE id = p_id AND branch_id = _branch RETURNING * INTO _t;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tag not found'; END IF;
  RETURN jsonb_build_object('id', _t.id, 'name', _t.name);
END $$;

-- Deleting a tag removes it from contacts and from saved segments.
CREATE FUNCTION public.delete_mailing_tag(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid;
BEGIN
  PERFORM public.require_privacy_accepted();
  _branch := public.mailing_branch();
  IF _branch IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  DELETE FROM public.mailing_tags WHERE id = p_id AND branch_id = _branch;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tag not found'; END IF;
  UPDATE public.mailing_segments SET filter = (
      SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) FROM (
        SELECT k, CASE WHEN k IN ('tags_any', 'tags_none') THEN (SELECT jsonb_agg(x) FROM jsonb_array_elements(filter -> k) x WHERE x <> to_jsonb(p_id))
          ELSE filter -> k END AS v
        FROM jsonb_object_keys(filter) k) kv WHERE v IS NOT NULL),
    updated_at = now()
  WHERE branch_id = _branch AND (filter -> 'tags_any' ? p_id::text OR filter -> 'tags_none' ? p_id::text);
END $$;

-- Adds or removes a tag on a contact of the caller's branch (who added it is kept).
CREATE FUNCTION public.set_mailing_contact_tag(p_subscriber uuid, p_tag uuid, p_on boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid;
BEGIN
  PERFORM public.require_privacy_accepted();
  _branch := public.mailing_branch();
  IF _branch IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mailing_tags WHERE id = p_tag AND branch_id = _branch) THEN RAISE EXCEPTION 'Tag not found'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mailing_segment_ids(_branch, '{}'::jsonb) i WHERE i = p_subscriber) THEN
    RAISE EXCEPTION 'Contact not found';
  END IF;
  IF coalesce(p_on, false) THEN
    INSERT INTO public.subscriber_tags (subscriber_id, tag_id, added_by) VALUES (p_subscriber, p_tag, auth.uid()) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM public.subscriber_tags WHERE subscriber_id = p_subscriber AND tag_id = p_tag;
  END IF;
END $$;

CREATE FUNCTION public.list_mailing_segments() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid := public.mailing_branch();
BEGIN
  IF _branch IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'filter', g.filter,
      'contacts', (SELECT count(*) FROM public.mailing_segment_ids(_branch, g.filter)), 'updated_at', g.updated_at,
      'updated_by', p.full_name) ORDER BY lower(g.name), g.id)
    FROM public.mailing_segments g LEFT JOIN public.profiles p ON p.id = coalesce(g.updated_by, g.created_by)
    WHERE g.branch_id = _branch), '[]'::jsonb);
END $$;

-- Creates (p_id NULL) or updates a saved segment.
CREATE FUNCTION public.save_mailing_segment(p_id uuid, p_name text, p_filter jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid; _name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'); _f jsonb; _g public.mailing_segments;
BEGIN
  PERFORM public.require_privacy_accepted();
  _branch := public.mailing_branch();
  IF _branch IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF char_length(_name) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'Invalid segment'; END IF;
  _f := public.mailing_filter_clean(_branch, p_filter);
  PERFORM id FROM public.branches WHERE id = _branch FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.mailing_segments WHERE branch_id = _branch AND lower(name) = lower(_name) AND id IS DISTINCT FROM p_id) THEN
    RAISE EXCEPTION 'A segment with this name already exists';
  END IF;
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM public.mailing_segments WHERE branch_id = _branch) >= 50 THEN RAISE EXCEPTION 'Too many segments'; END IF;
    INSERT INTO public.mailing_segments (branch_id, name, filter, created_by, updated_by) VALUES (_branch, _name, _f, auth.uid(), auth.uid())
    RETURNING * INTO _g;
  ELSE
    UPDATE public.mailing_segments SET name = _name, filter = _f, updated_by = auth.uid(), updated_at = now()
    WHERE id = p_id AND branch_id = _branch RETURNING * INTO _g;
    IF NOT FOUND THEN RAISE EXCEPTION 'Segment not found'; END IF;
  END IF;
  RETURN jsonb_build_object('id', _g.id, 'name', _g.name, 'filter', _g.filter,
    'contacts', (SELECT count(*) FROM public.mailing_segment_ids(_branch, _g.filter)));
END $$;

CREATE FUNCTION public.delete_mailing_segment(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid;
BEGIN
  PERFORM public.require_privacy_accepted();
  _branch := public.mailing_branch();
  IF _branch IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  DELETE FROM public.mailing_segments WHERE id = p_id AND branch_id = _branch;
  IF NOT FOUND THEN RAISE EXCEPTION 'Segment not found'; END IF;
END $$;

-- Numbers only, per branch: a Branch Manager their branch, a Regional Director their region's branches, National
-- Coordinators every branch.
CREATE FUNCTION public.get_mailing_counts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid := public.mailing_branch(); _nc boolean := public.is_nc(); _regions uuid[];
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_accepted_privacy_notice()
     OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND status = 'active' AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  _regions := ARRAY(SELECT region_id FROM public.user_roles WHERE user_id = auth.uid() AND role = 'regional_director' AND region_id IS NOT NULL);
  IF _branch IS NULL AND NOT _nc AND cardinality(_regions) = 0 THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', b.id, 'branch', b.name,
      'contacts', (SELECT count(*) FROM public.subscriber_branches sb JOIN public.subscribers s ON s.id = sb.subscriber_id
        WHERE sb.branch_id = b.id AND s.confirmed_at IS NOT NULL AND s.unsubscribed_at IS NULL)) ORDER BY b.name, b.id)
    FROM public.branches b
    WHERE b.deleted_at IS NULL AND (_nc OR b.id = _branch OR b.region_id = ANY (_regions))), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Sending

CREATE FUNCTION public.email_announcement_daily_limit() RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = public AS $$ SELECT 150 $$;

-- How many London days (today included) the announcements waiting now plus p_count more take to send.
CREATE FUNCTION public.announcement_send_days(p_count integer, p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH d AS (SELECT ((p_now AT TIME ZONE 'Europe/London')::date)::timestamp AT TIME ZONE 'Europe/London' AS day_start),
  x AS (SELECT
    greatest(0, least(
      public.email_announcement_daily_limit() - (SELECT count(*) FROM public.email_outbox o, d
        WHERE o.template = 'event_announcement' AND ((o.status = 'sent' AND o.sent_at >= d.day_start) OR o.status = 'sending')),
      public.email_daily_limit() - public.emails_sent_today(p_now))) AS room,
    (SELECT count(*) FROM public.email_outbox o WHERE o.status = 'pending' AND o.template = 'event_announcement')
      + greatest(coalesce(p_count, 0), 0) AS total)
  SELECT (CASE WHEN p_count IS NULL OR p_count <= 0 THEN 0 WHEN total <= room THEN 1
    ELSE 1 + ceil((total - room)::numeric / public.email_announcement_daily_limit()) END)::integer FROM x
$$;

CREATE FUNCTION public.announcement_estimate(_e public.events, _count integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH x AS (SELECT public.announcement_send_days(_count) AS days)
  SELECT jsonb_build_object('days', x.days,
    'last_day', CASE WHEN x.days > 0 THEN (now() AT TIME ZONE 'Europe/London')::date + x.days - 1 END,
    'before_start', x.days = 0 OR (now() AT TIME ZONE 'Europe/London')::date + x.days - 1
      < (public.event_starts(_e) AT TIME ZONE 'Europe/London')::date)
  FROM x
$$;

-- The sender's claim: as in 20261130090100_public_events_v2_functions.sql, plus at most
-- email_announcement_daily_limit() announcements a London day (sent and in-flight count); the rest waits.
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
          OR coalesce(public.event_starts(_e) <= now(), true)) THEN 'not_due'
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

-- Progress of a send: each announcement email that finishes counts once (sent; skipped or cancelled; failed).
CREATE FUNCTION public.email_outbox_announcement_progress() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.event_announcements SET
    sent = sent + (NEW.status = 'sent')::integer,
    skipped = skipped + (NEW.status IN ('skipped', 'cancelled'))::integer,
    failed = failed + (NEW.status = 'failed')::integer
  WHERE id = NEW.announcement_id;
  RETURN NULL;
END $$;
CREATE TRIGGER email_outbox_announcement_progress AFTER UPDATE OF status ON public.email_outbox
  FOR EACH ROW WHEN (NEW.announcement_id IS NOT NULL AND NEW.status IN ('sent', 'skipped', 'cancelled', 'failed')
    AND OLD.status NOT IN ('sent', 'skipped', 'cancelled', 'failed'))
  EXECUTE FUNCTION public.email_outbox_announcement_progress();

-- Queues one announcement email per subscriber (once per subscriber and event) and links it to the send.
CREATE FUNCTION public.announcement_enqueue(_announcement uuid, _event uuid, _subscriber uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid;
BEGIN
  _id := public.enqueue_email('event_announcement', NULL, _subscriber, _event, '{}'::jsonb, 'announce:' || _event || ':' || _subscriber);
  IF _id IS NULL THEN RETURN false; END IF;
  UPDATE public.email_outbox SET announcement_id = _announcement WHERE id = _id;
  RETURN true;
END $$;

-- "Announce to subscribers" (branch, region or everyone), as in 20261130090100_public_events_v2_functions.sql:
-- without "any branch" (subscribers follow branches) and with the send log's progress.
CREATE OR REPLACE FUNCTION public.announce_event(p_event uuid, p_target text, p_branch uuid DEFAULT NULL, p_region uuid DEFAULT NULL,
  p_dry_run boolean DEFAULT false) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _region uuid := p_region; _n integer := 0; _s uuid; _a uuid;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM id FROM public.profiles WHERE id = auth.uid() FOR UPDATE;
  SELECT * INTO _e FROM public.events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_event(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT (public.is_public_event(_e) AND _e.status = 'published' AND NOT _e.past_record AND coalesce(public.event_starts(_e) > now(), false)) THEN
    RAISE EXCEPTION 'Only upcoming public events can be announced';
  END IF;
  IF p_target = 'branch' THEN
    SELECT region_id INTO _region FROM public.branches WHERE id = p_branch AND deleted_at IS NULL;
    IF NOT FOUND OR NOT (public.is_nc() OR public.can_manage_event_scope('branch', p_branch, _region)) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  ELSIF p_target = 'region' THEN
    IF p_region IS NULL OR NOT (public.is_nc() OR public.can_manage_event_scope('region', NULL, p_region)) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  ELSIF p_target = 'all' THEN
    IF NOT public.is_nc() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  ELSE
    RAISE EXCEPTION 'Not allowed';
  END IF;
  IF p_dry_run THEN
    SELECT count(*) INTO _n FROM public.subscribers s
    WHERE s.confirmed_at IS NOT NULL AND s.unsubscribed_at IS NULL
      AND EXISTS (SELECT 1 FROM public.subscriber_branches sb JOIN public.branches b ON b.id = sb.branch_id
        WHERE sb.subscriber_id = s.id AND b.deleted_at IS NULL
          AND (p_target = 'all' OR (p_target = 'branch' AND b.id = p_branch) OR (p_target = 'region' AND b.region_id = p_region)))
      AND NOT EXISTS (SELECT 1 FROM public.email_outbox o WHERE o.dedupe_key = 'announce:' || p_event || ':' || s.id);
    RETURN _n;
  END IF;
  INSERT INTO public.event_announcements (event_id, target, branch_id, region_id, recipients, created_by)
  VALUES (p_event, p_target, CASE WHEN p_target = 'branch' THEN p_branch END, CASE WHEN p_target <> 'all' THEN _region END, 0, auth.uid())
  RETURNING id INTO _a;
  FOR _s IN SELECT s.id FROM public.subscribers s
    WHERE s.confirmed_at IS NOT NULL AND s.unsubscribed_at IS NULL
      AND EXISTS (SELECT 1 FROM public.subscriber_branches sb JOIN public.branches b ON b.id = sb.branch_id
        WHERE sb.subscriber_id = s.id AND b.deleted_at IS NULL
          AND (p_target = 'all' OR (p_target = 'branch' AND b.id = p_branch) OR (p_target = 'region' AND b.region_id = p_region)))
    ORDER BY s.id
  LOOP
    IF public.announcement_enqueue(_a, p_event, _s) THEN _n := _n + 1; END IF;
  END LOOP;
  UPDATE public.event_announcements SET recipients = _n WHERE id = _a;
  RETURN _n;
END $$;

-- A Branch Manager announces an upcoming public event they manage to a segment of their branch's contacts: a saved
-- segment (p_segment) or a filter (p_filter; none = every contact of the branch). p_dry_run only counts and estimates.
-- Returns recipients (new), already (had this event's announcement), days, last_day, before_start.
CREATE FUNCTION public.announce_event_to_segment(p_event uuid, p_segment uuid DEFAULT NULL, p_filter jsonb DEFAULT NULL,
  p_dry_run boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid; _e public.events; _g public.mailing_segments; _f jsonb; _total integer; _new integer; _n integer := 0; _s uuid;
  _a uuid; _est jsonb;
BEGIN
  PERFORM public.require_privacy_accepted();
  _branch := public.mailing_branch();
  IF _branch IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  PERFORM id FROM public.profiles WHERE id = auth.uid() FOR UPDATE;
  SELECT * INTO _e FROM public.events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_event(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT (public.is_public_event(_e) AND _e.status = 'published' AND NOT _e.past_record AND coalesce(public.event_starts(_e) > now(), false)) THEN
    RAISE EXCEPTION 'Only upcoming public events can be announced';
  END IF;
  IF p_segment IS NOT NULL THEN
    SELECT * INTO _g FROM public.mailing_segments WHERE id = p_segment AND branch_id = _branch;
    IF NOT FOUND THEN RAISE EXCEPTION 'Segment not found'; END IF;
    _f := public.mailing_filter_clean(_branch, _g.filter);
  ELSE
    _f := public.mailing_filter_clean(_branch, p_filter);
  END IF;
  SELECT count(*), count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.email_outbox o WHERE o.dedupe_key = 'announce:' || p_event || ':' || i))
  INTO _total, _new FROM public.mailing_segment_ids(_branch, _f) i;
  _est := public.announcement_estimate(_e, _new);
  IF p_dry_run THEN
    RETURN jsonb_build_object('recipients', _new, 'already', _total - _new) || _est;
  END IF;
  INSERT INTO public.event_announcements (event_id, target, branch_id, region_id, segment_id, segment_name, filter, recipients, created_by)
  VALUES (p_event, 'segment', _branch, (SELECT region_id FROM public.branches WHERE id = _branch), _g.id, _g.name, _f, 0, auth.uid())
  RETURNING id INTO _a;
  FOR _s IN SELECT i FROM public.mailing_segment_ids(_branch, _f) i ORDER BY i LOOP
    IF public.announcement_enqueue(_a, p_event, _s) THEN _n := _n + 1; END IF;
  END LOOP;
  UPDATE public.event_announcements SET recipients = _n WHERE id = _a;
  RETURN jsonb_build_object('announcement_id', _a, 'recipients', _n, 'already', _total - _n) || _est;
END $$;

-- A test of an event's announcement to the caller only (marked as a test when rendered), at most 5 an hour.
CREATE FUNCTION public.queue_announcement_test(p_event uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _id uuid;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM id FROM public.profiles WHERE id = auth.uid() FOR UPDATE;
  SELECT * INTO _e FROM public.events WHERE id = p_event;
  IF NOT FOUND OR NOT public.can_manage_event(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT (public.is_public_event(_e) AND _e.status = 'published' AND NOT _e.past_record AND coalesce(public.event_starts(_e) > now(), false)) THEN
    RAISE EXCEPTION 'Only upcoming public events can be announced';
  END IF;
  IF (SELECT count(*) FROM public.email_outbox WHERE user_id = auth.uid() AND template = 'event_announcement_test'
      AND created_at > now() - interval '1 hour') >= 5 THEN
    RAISE EXCEPTION 'Too many test emails, try again later';
  END IF;
  INSERT INTO public.email_outbox (user_id, event_id, template, payload) VALUES (auth.uid(), p_event, 'event_announcement_test', '{}'::jsonb)
  RETURNING id INTO _id;
  RETURN _id;
END $$;

-- The send log of an event: as before, plus the segment and the progress (waiting = not finished yet).
DROP FUNCTION public.get_event_announcements(uuid);
CREATE FUNCTION public.get_event_announcements(p_event uuid)
RETURNS TABLE(id uuid, target text, branch text, region text, segment_name text, recipients integer, sent integer, skipped integer,
  failed integer, waiting integer, created_by_name text, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_event(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN QUERY SELECT a.id, a.target, b.name, r.name, a.segment_name, a.recipients, a.sent, a.skipped, a.failed,
      greatest(a.recipients - a.sent - a.skipped - a.failed, 0), p.full_name, a.created_at
    FROM public.event_announcements a
    LEFT JOIN public.branches b ON b.id = a.branch_id LEFT JOIN public.regions r ON r.id = a.region_id
    LEFT JOIN public.profiles p ON p.id = a.created_by
    WHERE a.event_id = p_event ORDER BY a.created_at DESC, a.id;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Grants

-- Internal: no client may call them.
REVOKE ALL ON FUNCTION public.mailing_branch(), public.mailing_tag_name_blocked(text), public.mailing_uuid_array(jsonb),
  public.mailing_date(jsonb), public.mailing_filter_clean(uuid, jsonb), public.mailing_segment_ids(uuid, jsonb),
  public.mailing_contact_json(public.subscribers, uuid), public.keep_informed_branches(public.events, uuid),
  public.registration_email(public.event_registrations), public.subscriber_history_backfill(uuid),
  public.event_registrations_subscriber_history(), public.mailing_tag_name(uuid, text, uuid),
  public.email_announcement_daily_limit(), public.announcement_estimate(public.events, integer),
  public.email_outbox_announcement_progress(), public.announcement_enqueue(uuid, uuid, uuid),
  public.subscriber_signup(text, text, uuid[], text), public.subscriber_signup(text, text, uuid, text),
  public.subscriber_confirm(uuid), public.subscriber_unsubscribe(uuid), public.guest_confirm(uuid),
  public.guest_register(uuid, text, text, text, integer, boolean, jsonb, uuid), public.claim_email_batch(integer, integer),
  public.announcement_send_days(integer, timestamptz)
FROM PUBLIC, anon, authenticated;

-- Server only (service role), as before.
GRANT EXECUTE ON FUNCTION public.subscriber_signup(text, text, uuid[], text), public.subscriber_signup(text, text, uuid, text),
  public.subscriber_confirm(uuid), public.subscriber_unsubscribe(uuid), public.guest_confirm(uuid),
  public.guest_register(uuid, text, text, text, integer, boolean, jsonb, uuid), public.claim_email_batch(integer, integer),
  public.announcement_send_days(integer, timestamptz)
TO service_role;

-- Signed-in people (each checks who may use it).
REVOKE ALL ON FUNCTION public.keep_me_informed(uuid), public.get_my_event_updates(), public.get_mailing_contacts(text, jsonb, integer, integer),
  public.get_mailing_contact(uuid), public.list_mailing_tags(), public.create_mailing_tag(text), public.rename_mailing_tag(uuid, text),
  public.delete_mailing_tag(uuid), public.set_mailing_contact_tag(uuid, uuid, boolean), public.list_mailing_segments(),
  public.save_mailing_segment(uuid, text, jsonb), public.delete_mailing_segment(uuid), public.get_mailing_counts(),
  public.announce_event(uuid, text, uuid, uuid, boolean), public.announce_event_to_segment(uuid, uuid, jsonb, boolean),
  public.queue_announcement_test(uuid), public.get_event_announcements(uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.keep_me_informed(uuid), public.get_my_event_updates(), public.get_mailing_contacts(text, jsonb, integer, integer),
  public.get_mailing_contact(uuid), public.list_mailing_tags(), public.create_mailing_tag(text), public.rename_mailing_tag(uuid, text),
  public.delete_mailing_tag(uuid), public.set_mailing_contact_tag(uuid, uuid, boolean), public.list_mailing_segments(),
  public.save_mailing_segment(uuid, text, jsonb), public.delete_mailing_segment(uuid), public.get_mailing_counts(),
  public.announce_event(uuid, text, uuid, uuid, boolean), public.announce_event_to_segment(uuid, uuid, jsonb, boolean),
  public.queue_announcement_test(uuid), public.get_event_announcements(uuid)
TO authenticated;
