-- Optional meeting place (location / online link). Meetings only; events are unchanged.
--
-- "Where" (location_type: in_person / online) stays required. The location (in person) and the online link (online) may be
-- empty: the app then shows "Location to be confirmed" / "Link will be shared before the meeting" and no Join button.
-- A link, when given, must still be https://; in-person meetings keep online_url NULL as before.
-- * meetings_place: relaxed the same way.
-- * meeting_fields (create_meeting, update_meeting, series, request approval, every meeting save): no place required.
-- * validate_event: a meeting's calendar entry no longer needs a place (other events keep every rule).
-- * update_meeting / events_to_meeting: the "meeting updated" notice says what was added when the place was empty
--   before (payload.change = 'location_added' | 'link_added').
-- Read-only preview: scripts/place-contact/preview.sql.

ALTER TABLE public.meetings DROP CONSTRAINT meetings_place;
ALTER TABLE public.meetings ADD CONSTRAINT meetings_place CHECK (
  (location_type = 'in_person' AND online_url IS NULL)
  OR (location_type = 'online' AND (online_url IS NULL OR online_url ~ '^https://[^[:space:]]+$')));

-- What a save added to an empty place: {"change": "location_added" | "link_added"} or {}.
CREATE FUNCTION public.meeting_place_added(_old public.meetings, _new public.meetings) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN _new.location_type = 'online' AND _new.online_url IS NOT NULL
      AND (_old.location_type IS DISTINCT FROM 'online' OR _old.online_url IS NULL) THEN jsonb_build_object('change', 'link_added')
    WHEN _new.location_type = 'in_person' AND nullif(btrim(coalesce(_new.location, '')), '') IS NOT NULL
      AND (_old.location_type IS DISTINCT FROM 'in_person' OR nullif(btrim(coalesce(_old.location, '')), '') IS NULL)
      THEN jsonb_build_object('change', 'location_added')
    ELSE '{}'::jsonb END
$$;
REVOKE ALL ON FUNCTION public.meeting_place_added(public.meetings, public.meetings) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.meeting_fields(_m meetings, p jsonb)
 RETURNS meetings
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p ? 'title' THEN _m.title := btrim(coalesce(p->>'title', '')); END IF;
  IF p ? 'description' THEN _m.description := nullif(btrim(coalesce(p->>'description', '')), ''); END IF;
  IF p ? 'starts_at' THEN _m.starts_at := (p->>'starts_at')::timestamptz; END IF;
  IF p ? 'ends_at' THEN _m.ends_at := (p->>'ends_at')::timestamptz; END IF;
  IF p ? 'location_type' THEN _m.location_type := p->>'location_type'; END IF;
  IF p ? 'location' THEN _m.location := nullif(btrim(coalesce(p->>'location', '')), ''); END IF;
  IF p ? 'online_url' THEN _m.online_url := nullif(btrim(coalesce(p->>'online_url', '')), ''); END IF;
  IF p ? 'audience' THEN _m.audience := nullif(btrim(coalesce(p->>'audience', '')), ''); END IF;
  IF _m.location_type = 'online' THEN _m.location := NULL; ELSE _m.online_url := NULL; END IF;
  IF char_length(coalesce(_m.title, '')) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Title is required'; END IF;
  IF _m.starts_at IS NULL OR _m.ends_at IS NULL OR _m.ends_at <= _m.starts_at OR _m.ends_at > _m.starts_at + interval '7 days' THEN
    RAISE EXCEPTION 'End must be after start';
  END IF;
  IF _m.location_type NOT IN ('in_person', 'online') THEN RAISE EXCEPTION 'Not allowed'; END IF;
  -- The place is optional (20261227090000): "Location to be confirmed" / "Link will be shared before the meeting".
  -- A link, when given, must still be https.
  IF _m.location_type = 'online' AND _m.online_url IS NOT NULL AND _m.online_url !~ '^https://[^[:space:]]+$' THEN
    RAISE EXCEPTION 'Online link must start with https://';
  END IF;
  IF _m.scope <> 'branch' THEN
    _m.audience := NULL;
  ELSIF _m.audience IS NULL THEN
    RAISE EXCEPTION 'Choose who the meeting is for';
  ELSIF _m.audience NOT IN ('all', 'core') THEN
    RAISE EXCEPTION 'Not allowed';
  ELSIF _m.audience = 'core' AND NOT public.core_eligible(auth.uid(), _m.branch_id) THEN
    RAISE EXCEPTION 'Only the Core team can hold a Core team only meeting';
  END IF;
  RETURN _m;
END $function$;

CREATE OR REPLACE FUNCTION public.validate_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE _today date := (now() AT TIME ZONE 'Europe/London')::date; _times_changed boolean; _meeting boolean := NEW.category = 'meeting';
BEGIN
 IF _meeting THEN
  -- A meeting's calendar entry: members only, never registration, always with times; the place may be empty
  -- (20261227090000: the meeting shows "Location to be confirmed" / "Link will be shared before the meeting").
  IF coalesce(NEW.organizer, '') = '' THEN
   NEW.organizer := coalesce((SELECT full_name FROM public.profiles WHERE id = NEW.created_by), 'Meeting');
  END IF;
  NEW.audience := 'members'; NEW.registration_enabled := false; NEW.capacity := NULL; NEW.all_day := false; NEW.is_external := false;
  NEW.status := CASE WHEN NEW.status = 'cancelled' THEN 'cancelled' ELSE 'published' END;
  IF NEW.series_id IS NOT NULL OR NEW.series_template THEN RAISE EXCEPTION 'Recurring meetings are created from the meeting form'; END IF;
  IF NEW.start_at IS NULL OR NEW.end_at IS NULL OR NEW.end_at <= NEW.start_at OR NEW.end_at > NEW.start_at + interval '7 days' THEN
   RAISE EXCEPTION 'End must be after start';
  END IF;
 END IF;
 -- Past-event records are created only by create_past_event (or the service role: the import) and stay records.
 IF TG_OP = 'UPDATE' THEN
  NEW.past_record := OLD.past_record;
 ELSIF NEW.past_record AND current_user <> 'service_role' AND coalesce(current_setting('app.past_event', true), '') <> 'on' THEN
  RAISE EXCEPTION 'Not allowed';
 END IF;
 IF NEW.past_record THEN
  IF _meeting OR NEW.series_id IS NOT NULL OR NEW.series_template THEN RAISE EXCEPTION 'Invalid event values'; END IF;
  NEW.audience := 'public'; NEW.registration_enabled := false; NEW.capacity := NULL; NEW.all_day := true; NEW.location_tba := false;
  NEW.status := 'published'; NEW.max_places := 1;
  NEW.end_date := coalesce(NEW.end_date, NEW.start_date);
  IF NEW.start_date IS NULL OR NEW.start_date < date '1990-01-01' OR NEW.end_date > _today OR NEW.end_date < NEW.start_date THEN
   RAISE EXCEPTION 'Past event date must be in the past';
  END IF;
 END IF;
 IF _meeting OR NEW.location_type IS DISTINCT FROM 'in_person' THEN NEW.location_tba := false; END IF;
 IF NEW.location_tba THEN NEW.location := ''; END IF;
 IF NEW.title IS NULL OR length(trim(NEW.title))=0 OR length(NEW.title)>200 OR NEW.organizer IS NULL OR length(NEW.organizer)>200 THEN RAISE EXCEPTION 'Event title and organizer are required'; END IF;
 IF NEW.category IS NULL OR NEW.category NOT IN ('dialogue','dinner','interfaith','community','education','other','meeting') OR NEW.scope IS NULL OR NEW.scope NOT IN ('branch','region','national') OR NEW.audience IS NULL OR NEW.audience NOT IN ('public','members') OR NEW.status IS NULL OR NEW.status NOT IN ('draft','published','cancelled') OR NEW.all_day IS NULL OR NEW.location_type IS NULL OR NEW.location_type NOT IN ('in_person','online') THEN RAISE EXCEPTION 'Invalid event values'; END IF;
 -- All-day events are London calendar dates; timed events are instants. Never keep both.
 IF NEW.all_day THEN NEW.start_at:=NULL; NEW.end_at:=NULL; ELSE NEW.start_date:=NULL; NEW.end_date:=NULL; END IF;
 IF NEW.location_type='in_person' THEN NEW.online_url:=NULL; END IF;
 NEW.online_url := nullif(btrim(coalesce(NEW.online_url,'')),'');
 IF NEW.online_url IS NOT NULL AND (length(NEW.online_url)>2000 OR NEW.online_url !~ '^https://[^\s/?#]+\.[^\s]*$') THEN RAISE EXCEPTION 'Online meeting link must use https'; END IF;
 IF (NEW.start_at IS NOT NULL AND NOT isfinite(NEW.start_at)) OR (NEW.end_at IS NOT NULL AND (NOT isfinite(NEW.end_at) OR NEW.end_at<NEW.start_at)) OR (NEW.end_date IS NOT NULL AND NEW.start_date IS NOT NULL AND NEW.end_date<NEW.start_date) OR (NEW.end_date IS NOT NULL AND NEW.start_date IS NULL) OR (NEW.capacity IS NOT NULL AND NEW.capacity<1) THEN RAISE EXCEPTION 'Invalid event dates or capacity'; END IF;
 _times_changed := TG_OP='INSERT' OR ROW(NEW.all_day,NEW.start_at,NEW.end_at,NEW.start_date,NEW.end_date,NEW.status) IS DISTINCT FROM ROW(OLD.all_day,OLD.start_at,OLD.end_at,OLD.start_date,OLD.end_date,OLD.status);
 IF _times_changed AND NEW.start_at IS NOT NULL AND NEW.end_at IS NOT NULL AND NEW.end_at<=NEW.start_at THEN RAISE EXCEPTION 'Event end must be after start'; END IF;
 IF NEW.status='published' THEN
  IF NEW.all_day AND NEW.start_date IS NOT NULL THEN NEW.end_date:=coalesce(NEW.end_date,NEW.start_date); END IF;
  IF TG_OP='INSERT' OR ROW(NEW.title,NEW.all_day,NEW.start_at,NEW.end_at,NEW.start_date,NEW.end_date,NEW.location,NEW.location_type,NEW.online_url,NEW.category,NEW.scope,NEW.branch_id,NEW.region_id,NEW.status,NEW.location_tba) IS DISTINCT FROM ROW(OLD.title,OLD.all_day,OLD.start_at,OLD.end_at,OLD.start_date,OLD.end_date,OLD.location,OLD.location_type,OLD.online_url,OLD.category,OLD.scope,OLD.branch_id,OLD.region_id,OLD.status,OLD.location_tba) THEN
   -- Date and time are always required; an in-person place may be "To be announced"; past records need no place.
   IF (NEW.all_day AND NEW.start_date IS NULL) OR (NOT NEW.all_day AND (NEW.start_at IS NULL OR NEW.end_at IS NULL))
      OR (NOT _meeting AND NEW.location_type='in_person' AND length(trim(NEW.location))=0 AND NOT NEW.location_tba AND NOT NEW.past_record)
      OR (NOT _meeting AND NEW.location_type='online' AND NEW.online_url IS NULL) THEN RAISE EXCEPTION 'Required publish fields missing'; END IF;
  END IF;
  -- Meetings may be recorded after they took place, and past-event records are; other events may not be published in the past.
  IF NOT _meeting AND NOT NEW.past_record AND _times_changed AND ((NEW.all_day AND NEW.end_date<_today) OR (NOT NEW.all_day AND NEW.end_at<now())) THEN RAISE EXCEPTION 'Published event cannot end in the past'; END IF;
  -- A public event needs a cover image (its first image, or the series' first image) to be published. Checked when it
  -- becomes published or public; direct service-role writes (seed data, the import) are trusted.
  IF NEW.audience='public' AND NOT _meeting AND NOT NEW.past_record AND NOT NEW.series_template AND current_user <> 'service_role'
     AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'published' OR OLD.audience IS DISTINCT FROM 'public')
     AND public.public_event_image_path(NEW) IS NULL THEN RAISE EXCEPTION 'Public events need a cover image'; END IF;
 END IF;
 IF (NEW.scope='branch' AND NOT EXISTS(SELECT 1 FROM branches WHERE id=NEW.branch_id AND region_id=NEW.region_id)) OR (NEW.scope='region' AND (NEW.branch_id IS NOT NULL OR NEW.region_id IS NULL))
    OR (NEW.scope='national' AND (NEW.branch_id IS NOT NULL OR NEW.region_id IS NOT NULL)) THEN RAISE EXCEPTION 'Invalid event scope'; END IF;
 IF TG_OP='INSERT' AND NEW.branch_id IS NOT NULL AND EXISTS(SELECT 1 FROM branches WHERE id=NEW.branch_id AND deleted_at IS NOT NULL) THEN RAISE EXCEPTION 'Branch not found'; END IF;
 NEW.title:=trim(NEW.title); NEW.organizer:=trim(NEW.organizer); NEW.updated_at:=now(); RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.update_meeting(p_id uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _old public.meetings; _m public.meetings; _new uuid[] := '{}'; _u uuid; _payload jsonb;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM public.work_actor();
  _old := public.meeting_locked(p_id);
  IF NOT public.can_edit_meeting(p_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  _m := public.meeting_fields(_old, p);
  UPDATE public.meetings SET title = _m.title, description = _m.description, starts_at = _m.starts_at, ends_at = _m.ends_at,
    location_type = _m.location_type, location = _m.location, online_url = _m.online_url, audience = _m.audience WHERE id = p_id;
  IF p ? 'invitee_ids' THEN _new := public.meeting_set_invitees(_m, public.json_uuid_array(p->'invitee_ids')); END IF;
  PERFORM public.meeting_core_switch_check(_old, _m);
  IF (_m.starts_at, _m.ends_at, _m.location_type, coalesce(_m.location, ''), coalesce(_m.online_url, ''))
     IS DISTINCT FROM (_old.starts_at, _old.ends_at, _old.location_type, coalesce(_old.location, ''), coalesce(_old.online_url, '')) THEN
    _payload := jsonb_build_object('starts_at', _m.starts_at) || public.meeting_place_added(_old, _m);
    FOR _u IN SELECT user_id FROM public.meeting_invitees WHERE meeting_id = p_id AND NOT (user_id = ANY (_new))
        AND public.meeting_open_to(p_id, user_id) LOOP
      PERFORM public.notify(_u, 'meeting_changed', 'meeting', p_id, _m.title, '/meetings/' || p_id, _payload);
    END LOOP;
  END IF;
  RETURN p_id;
END $function$;

CREATE OR REPLACE FUNCTION public.events_to_meeting()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _m public.meetings; _n public.meetings; _u uuid; _status text; _payload jsonb;
BEGIN
  IF NEW.category <> 'meeting' OR public.meeting_sync_active() THEN RETURN NULL; END IF;
  SELECT * INTO _m FROM public.meetings WHERE event_id = NEW.id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  _status := CASE WHEN NEW.status = 'cancelled' THEN 'cancelled' WHEN _m.status = 'cancelled' THEN 'scheduled' ELSE _m.status END;
  IF ROW(NEW.title, nullif(NEW.description, ''), NEW.start_at, NEW.end_at, NEW.location_type, nullif(btrim(NEW.location), ''), NEW.online_url, _status)
     IS NOT DISTINCT FROM ROW(_m.title, _m.description, _m.starts_at, _m.ends_at, _m.location_type, _m.location, _m.online_url, _m.status) THEN
    RETURN NULL;
  END IF;
  PERFORM public.meeting_sync(true);
  UPDATE public.meetings SET title = NEW.title, description = nullif(NEW.description, ''), starts_at = NEW.start_at, ends_at = NEW.end_at,
    location_type = NEW.location_type, location = CASE WHEN NEW.location_type = 'online' THEN NULL ELSE nullif(btrim(NEW.location), '') END,
    online_url = NEW.online_url, status = _status
  WHERE id = _m.id;
  PERFORM public.meeting_sync(false);
  IF _status = 'cancelled' AND _m.status <> 'cancelled' THEN
    FOR _u IN SELECT user_id FROM public.meeting_invitees WHERE meeting_id = _m.id AND public.meeting_open_to(_m.id, user_id) LOOP
      PERFORM public.notify(_u, 'meeting_cancelled', 'meeting', _m.id, NEW.title, '/meetings/' || _m.id, jsonb_build_object('starts_at', NEW.start_at));
    END LOOP;
  ELSIF ROW(NEW.start_at, NEW.end_at, NEW.location_type, coalesce(btrim(NEW.location), ''), coalesce(NEW.online_url, ''))
     IS DISTINCT FROM ROW(_m.starts_at, _m.ends_at, _m.location_type, coalesce(_m.location, ''), coalesce(_m.online_url, '')) THEN
    SELECT * INTO _n FROM public.meetings WHERE id = _m.id;
    _payload := jsonb_build_object('starts_at', NEW.start_at) || public.meeting_place_added(_m, _n);
    FOR _u IN SELECT user_id FROM public.meeting_invitees WHERE meeting_id = _m.id AND public.meeting_open_to(_m.id, user_id) LOOP
      PERFORM public.notify(_u, 'meeting_changed', 'meeting', _m.id, NEW.title, '/meetings/' || _m.id, _payload);
    END LOOP;
  END IF;
  RETURN NULL;
END $function$;
