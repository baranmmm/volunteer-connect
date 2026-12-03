-- Core team and meeting audience (requested by the user, 2026-12-03).
--
-- Some meetings are attended only by part of a branch; the other volunteers must not see their decisions or tasks.
-- Neutral names only ("Core team"); nothing about nationality or ethnicity is recorded.
--
-- 1. Core team flag (profiles.core_team): per person, branch level. Set with set_core_team by the people who manage the
--    person (Branch Manager of the branch, Regional Director of the region: can_manage_user), only for volunteers and
--    trustees with a branch. Audited (user_audit_log 'core_team_change') and the person gets a notice
--    (core_team_changed). It is cleared when the person moves branch or gets a role other than volunteer/trustee.
--    Readable like the rest of the profile row: the person and their managers (profiles RLS); no client writes.
--
-- 2. Meeting audience (meetings.audience): 'all' (All volunteers) or 'core' (Core team only), branch meetings only
--    (region and national meetings keep NULL: the Core team is a branch thing). Required when a branch meeting is
--    created or edited. Existing branch meetings stay NULL and are treated as Core team only until a manager chooses
--    (list_meetings_needing_audience, set_meeting_audience).
--    A Core team only (or undecided) meeting is visible to: the managers of its scope (Branch Manager, Regional
--    Director), every trustee of the branch (as before), and its creator and invitees only while they are "core
--    eligible" in the branch (core_eligible: a Core team volunteer, a trustee, the Branch Manager, the region's RD).
--    Only core-eligible people can be newly invited, and only core-eligible people can create one. Switching a meeting
--    to Core team only is refused while non-core invitees remain (set_meeting_audience lists them and removes them
--    only when asked).
--
-- 3. Tasks and "@all" groups from such a meeting (task or group meeting_id; a decision's tasks carry their meeting) are
--    visible to non-core branch members no more: the branch-member and creator clauses of can_view_task,
--    can_view_task_group and task_viewer need core eligibility. A person directly assigned keeps the task (and its
--    files, notes, reminders and notices) but gets no meeting or decision: task_json and task_group_json leave
--    meeting_id/decision_id out and set team_meeting; get_task leaves meeting_title/decision_text out;
--    list_task_sources leaves those meetings and decisions out. "@all" groups from such a decision only include
--    core-eligible people. Take/Join follow can_view_task.
--    A decision carried into an "All volunteers" meeting (not deleted) opens its tasks to the branch: that carry-over
--    needs p_open_to_all (the app asks for confirmation first).
--
-- 4. Meeting notices (changed, cancelled) go only to invitees who can still see the meeting.
--
-- Every rule is in SECURITY DEFINER functions used by the RLS policies (can_view_meeting, can_view_task,
-- can_view_task_group, can_view_event, can_read_meeting_file, can_read_task_file) and by the RPCs, not in the app.

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Core team flag

ALTER TABLE public.profiles ADD COLUMN core_team boolean NOT NULL DEFAULT false;

-- Cleared on a branch move (the flag belongs to the branch).
CREATE FUNCTION public.core_team_branch_reset() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.core_team AND NEW.branch_id IS DISTINCT FROM OLD.branch_id THEN NEW.core_team := false; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER profiles_core_team_branch_reset BEFORE UPDATE OF branch_id ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.core_team_branch_reset();

-- Cleared when the person gets a role other than volunteer or trustee (follower, Branch Manager, Regional Director).
CREATE FUNCTION public.core_team_role_reset() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.role NOT IN ('volunteer', 'trustee') THEN
    UPDATE public.profiles SET core_team = false WHERE id = NEW.user_id AND core_team;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER user_roles_core_team_reset AFTER INSERT OR UPDATE OF role ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.core_team_role_reset();

-- May _uid see Core team only work of _branch? A Core team volunteer of the branch, a trustee of the branch, the
-- branch's Branch Manager, or the Regional Director of its region. Active people only.
CREATE FUNCTION public.core_eligible(_uid uuid, _branch uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _uid IS NOT NULL AND _branch IS NOT NULL AND public.is_active_person(_uid) AND (
    (public.is_branch_member(_uid, _branch) AND (
      public.has_any_role(_uid, ARRAY['trustee', 'branch_manager']::public.app_role[])
      OR (public.has_role(_uid, 'volunteer') AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _uid AND p.core_team))))
    OR EXISTS (SELECT 1 FROM public.user_roles r JOIN public.branches b ON b.region_id = r.region_id
               WHERE r.user_id = _uid AND r.role = 'regional_director' AND b.id = _branch))
$$;

-- Adds a person to or removes them from their branch's Core team. Managers of the person only; volunteers and
-- trustees with a branch only. Audited; the person gets a notice.
CREATE FUNCTION public.set_core_team(_target uuid, _core boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _actor uuid := auth.uid(); _p public.profiles; _branch_name text;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF _actor IS NULL OR _core IS NULL OR NOT public.session_ok() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _actor AND status = 'active' AND deleted_at IS NULL)
    OR NOT public.has_any_role(_actor, ARRAY['branch_manager', 'regional_director']::public.app_role[]) THEN
    RAISE EXCEPTION 'You cannot manage this user';
  END IF;
  SELECT * INTO _p FROM public.profiles WHERE id = _target AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_user(_actor, _target) THEN RAISE EXCEPTION 'You cannot manage this user'; END IF;
  IF _p.branch_id IS NULL OR NOT public.has_any_role(_target, ARRAY['volunteer', 'trustee']::public.app_role[])
    OR public.has_any_role(_target, ARRAY['follower', 'branch_manager', 'regional_director', 'national_coordinator']::public.app_role[]) THEN
    RAISE EXCEPTION 'Core team is only for volunteers and trustees';
  END IF;
  IF _p.core_team = _core THEN RETURN; END IF;
  UPDATE public.profiles SET core_team = _core WHERE id = _target;
  INSERT INTO public.user_audit_log (actor_id, target_id, action, old_value, new_value)
  VALUES (_actor, _target, 'core_team_change', _p.core_team::text, _core::text);
  SELECT name INTO _branch_name FROM public.branches WHERE id = _p.branch_id;
  PERFORM public.notify(_target, 'core_team_changed', 'user', _target, coalesce(_branch_name, ''), '/dashboard',
    jsonb_build_object('core', _core, 'branch', coalesce(_branch_name, '')));
END $$;

-- The notice is account news, like a role change.
CREATE OR REPLACE FUNCTION public.notification_type(_kind text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN _kind IN ('task_assigned', 'task_group_created', 'task_joined') THEN 'task_assigned'
    WHEN _kind = 'task_note_mention' THEN 'mention'
    WHEN _kind IN ('review_waiting', 'task_request_received', 'meeting_request_received', 'member_joined') THEN 'review'
    WHEN _kind = 'task_status_changed' THEN 'task_status'
    WHEN _kind = 'task_note_added' THEN 'task_note'
    WHEN _kind = 'task_reminder' THEN 'task_reminder'
    WHEN _kind LIKE 'meeting\_%' ESCAPE '\' AND _kind NOT LIKE 'meeting\_request\_%' ESCAPE '\' THEN 'meeting'
    WHEN _kind IN ('task_request_accepted', 'task_request_declined', 'meeting_request_approved', 'meeting_request_declined',
      'volunteer_application_approved', 'volunteer_application_declined',
      'media_upload_approved', 'media_upload_declined', 'media_download_approved', 'media_download_declined',
      'role_changed', 'core_team_changed') THEN 'request_decided'
    WHEN _kind = 'media_photo_nudge' THEN 'media'
    ELSE 'other' END
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Meeting audience

ALTER TABLE public.meetings ADD COLUMN audience text CHECK (audience IN ('all', 'core'));
ALTER TABLE public.meetings ADD CONSTRAINT meetings_audience_scope CHECK (scope = 'branch' OR audience IS NULL);

-- A branch meeting that is Core team only, or not decided yet (NULL counts as Core team only).
CREATE FUNCTION public.meeting_core_only(_m public.meetings) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT _m.scope = 'branch' AND _m.audience IS DISTINCT FROM 'all'
$$;

-- May _uid, as creator or invitee, see this meeting (and get its notices)? Always for All volunteers, region and
-- national meetings; for a Core team only one when core eligible in its branch.
CREATE FUNCTION public.meeting_open_to(_meeting uuid, _uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.meetings m WHERE m.id = _meeting
    AND (NOT public.meeting_core_only(m) OR public.core_eligible(_uid, m.branch_id)))
$$;

CREATE OR REPLACE FUNCTION public.can_view_meeting(_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_active_person(auth.uid()) AND public.session_ok() AND NOT public.is_follower(auth.uid())
    AND EXISTS (SELECT 1 FROM public.meetings m WHERE m.id = _meeting AND m.deleted_at IS NULL AND (
      public.can_manage_event_scope(m.scope, m.branch_id, m.region_id)
      -- A trustee: every meeting of their own branch, read only.
      OR (m.scope = 'branch' AND public.is_trustee(auth.uid()) AND public.is_branch_member(auth.uid(), m.branch_id))
      -- Creator and invitees; for a Core team only meeting while core eligible in the branch.
      OR ((m.created_by = auth.uid() OR EXISTS (SELECT 1 FROM public.meeting_invitees i WHERE i.meeting_id = m.id AND i.user_id = auth.uid()))
          AND (NOT public.meeting_core_only(m) OR public.core_eligible(auth.uid(), m.branch_id)))))
$$;

CREATE OR REPLACE FUNCTION public.can_edit_meeting(_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_active_person(auth.uid()) AND public.session_ok() AND (public.is_member(auth.uid()) OR public.is_nc())
    AND NOT public.is_trustee(auth.uid())
    AND EXISTS (SELECT 1 FROM public.meetings m WHERE m.id = _meeting AND m.deleted_at IS NULL
      AND (public.can_manage_event_scope(m.scope, m.branch_id, m.region_id)
        OR (m.created_by = auth.uid() AND (NOT public.meeting_core_only(m) OR public.core_eligible(auth.uid(), m.branch_id)))))
$$;

-- Fields, now with the audience: required for branch meetings, NULL for region and national ones; only core-eligible
-- people may hold a Core team only meeting.
CREATE OR REPLACE FUNCTION public.meeting_fields(_m public.meetings, p jsonb) RETURNS public.meetings
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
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
  IF _m.location_type = 'online' AND coalesce(_m.online_url, '') !~ '^https://[^[:space:]]+$' THEN RAISE EXCEPTION 'Online link must start with https://'; END IF;
  IF _m.location_type = 'in_person' AND _m.location IS NULL THEN RAISE EXCEPTION 'Location is required'; END IF;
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
END $$;

-- Who may be newly invited: in scope (trustees only by managers, as before) and, for a Core team only meeting, core
-- eligible in the branch.
CREATE FUNCTION public.meeting_new_invitee_ok(_m public.meetings, _user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.meeting_invitee_ok(_m.scope, _m.branch_id, _m.region_id, _user)
    AND (NOT public.meeting_core_only(_m) OR public.core_eligible(_user, _m.branch_id))
$$;

-- Switching a meeting to Core team only: refused while invitees who are not core eligible remain.
CREATE FUNCTION public.meeting_core_switch_check(_old public.meetings, _m public.meetings) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _m.audience = 'core' AND _old.audience IS DISTINCT FROM 'core' AND EXISTS (
      SELECT 1 FROM public.meeting_invitees i WHERE i.meeting_id = _m.id AND NOT public.core_eligible(i.user_id, _m.branch_id)) THEN
    RAISE EXCEPTION 'Some invitees are not in the Core team';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.meeting_set_invitees(_m public.meetings, _ids uuid[]) RETURNS uuid[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _new uuid[]; _u uuid;
BEGIN
  _ids := ARRAY(SELECT DISTINCT x FROM unnest(coalesce(_ids, '{}'::uuid[])) x WHERE x IS NOT NULL);
  IF cardinality(_ids) > 100 THEN RAISE EXCEPTION 'Too many invitees'; END IF;
  FOREACH _u IN ARRAY _ids LOOP
    IF NOT EXISTS (SELECT 1 FROM public.meeting_invitees WHERE meeting_id = _m.id AND user_id = _u) THEN
      IF NOT public.meeting_invitee_ok(_m.scope, _m.branch_id, _m.region_id, _u) THEN RAISE EXCEPTION 'Invitee is not in this scope'; END IF;
      IF NOT public.meeting_new_invitee_ok(_m, _u) THEN RAISE EXCEPTION 'Only Core team members can be invited to this meeting'; END IF;
    END IF;
  END LOOP;
  _new := ARRAY(SELECT x FROM unnest(_ids) x WHERE NOT EXISTS (SELECT 1 FROM public.meeting_invitees WHERE meeting_id = _m.id AND user_id = x));
  DELETE FROM public.meeting_invitees WHERE meeting_id = _m.id AND NOT (user_id = ANY (_ids));
  INSERT INTO public.meeting_invitees (meeting_id, user_id, invited_by) SELECT _m.id, x, auth.uid() FROM unnest(_new) x;
  FOREACH _u IN ARRAY _new LOOP
    PERFORM public.notify(_u, 'meeting_invited', 'meeting', _m.id, _m.title, '/meetings/' || _m.id,
      jsonb_build_object('starts_at', _m.starts_at));
  END LOOP;
  RETURN _new;
END $$;

CREATE OR REPLACE FUNCTION public.meeting_insert(_scope text, _branch uuid, _region uuid, p jsonb, _invitees uuid[], _source uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _m public.meetings;
BEGIN
  IF NOT public.can_create_meeting(_scope, _branch, _region) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  _m.scope := _scope; _m.branch_id := _branch; _m.region_id := _region; _m.location_type := 'in_person';
  _m := public.meeting_fields(_m, p);
  INSERT INTO public.meetings (scope, branch_id, region_id, title, description, starts_at, ends_at, location_type, location, online_url,
    created_by, source_request_id, audience)
  VALUES (_scope, _branch, _region, _m.title, _m.description, _m.starts_at, _m.ends_at, _m.location_type, _m.location, _m.online_url,
    auth.uid(), _source, _m.audience)
  RETURNING * INTO _m;
  PERFORM public.meeting_set_invitees(_m, _invitees);
  RETURN _m.id;
END $$;

-- Recurring meetings: every occurrence gets the first one's audience.
CREATE OR REPLACE FUNCTION public.create_meeting(p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _scope text := p->>'scope'; _branch uuid := nullif(p->>'branch_id', '')::uuid; _region uuid := nullif(p->>'region_id', '')::uuid;
  _rec jsonb := p->'recurrence'; _agenda text[] := public.agenda_titles(p->'agenda'); _id uuid; _first public.meetings; _series uuid;
  _freq text; _interval integer; _count integer; _occ uuid; r record;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM public.work_actor();
  IF _scope = 'branch' THEN SELECT region_id INTO _region FROM public.branches WHERE id = _branch; END IF;
  IF _scope = 'national' THEN _branch := NULL; _region := NULL; END IF;
  _id := public.meeting_insert(_scope, _branch, _region, p, public.json_uuid_array(p->'invitee_ids'), NULL);
  IF _rec IS NULL OR jsonb_typeof(_rec) <> 'object' THEN
    PERFORM public.meeting_add_agenda(_id, _agenda, false);
    RETURN _id;
  END IF;
  _freq := _rec->>'freq'; _interval := coalesce(nullif(_rec->>'interval', '')::integer, 1); _count := nullif(_rec->>'count', '')::integer;
  IF _freq NOT IN ('weekly', 'monthly') OR _interval NOT BETWEEN 1 AND 4 OR _count IS NULL OR _count NOT BETWEEN 2 AND 52 THEN
    RAISE EXCEPTION 'Repeat settings are not valid';
  END IF;
  SELECT * INTO _first FROM public.meetings WHERE id = _id;
  IF (SELECT max(t.starts_at) FROM public.meeting_occurrence_times(_first.starts_at, _first.ends_at, _freq, _interval, _count) t)
     > _first.starts_at + interval '12 months' THEN
    RAISE EXCEPTION 'A recurring meeting can span at most 12 months';
  END IF;
  INSERT INTO public.meeting_series (freq, interval_count, occurrence_count, agenda_template, created_by)
  VALUES (_freq, _interval, _count, to_jsonb(_agenda), auth.uid()) RETURNING id INTO _series;
  UPDATE public.meetings SET series_id = _series, series_position = 1 WHERE id = _id;
  PERFORM public.meeting_add_agenda(_id, _agenda, true);
  FOR r IN SELECT * FROM public.meeting_occurrence_times(_first.starts_at, _first.ends_at, _freq, _interval, _count) t WHERE t.i > 0 LOOP
    INSERT INTO public.meetings (scope, branch_id, region_id, title, description, starts_at, ends_at, location_type, location, online_url,
      created_by, series_id, series_position, audience)
    VALUES (_first.scope, _first.branch_id, _first.region_id, _first.title, _first.description, r.starts_at, r.ends_at, _first.location_type,
      _first.location, _first.online_url, auth.uid(), _series, r.i + 1, _first.audience)
    RETURNING id INTO _occ;
    -- Invitees were told once, about the first occurrence.
    INSERT INTO public.meeting_invitees (meeting_id, user_id, invited_by)
    SELECT _occ, user_id, auth.uid() FROM public.meeting_invitees WHERE meeting_id = _id;
    PERFORM public.meeting_add_agenda(_occ, _agenda, true);
  END LOOP;
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.update_meeting(p_id uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _old public.meetings; _m public.meetings; _new uuid[] := '{}'; _u uuid;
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
    FOR _u IN SELECT user_id FROM public.meeting_invitees WHERE meeting_id = p_id AND NOT (user_id = ANY (_new))
        AND public.meeting_open_to(p_id, user_id) LOOP
      PERFORM public.notify(_u, 'meeting_changed', 'meeting', p_id, _m.title, '/meetings/' || p_id, jsonb_build_object('starts_at', _m.starts_at));
    END LOOP;
  END IF;
  RETURN p_id;
END $$;

-- Other occurrences of a series (quiet: no notices).
CREATE OR REPLACE FUNCTION public.meeting_apply_quiet(_old public.meetings, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _m public.meetings; _ids uuid[]; _u uuid;
BEGIN
  _m := public.meeting_fields(_old, p);
  UPDATE public.meetings SET title = _m.title, description = _m.description, starts_at = _m.starts_at, ends_at = _m.ends_at,
    location_type = _m.location_type, location = _m.location, online_url = _m.online_url, audience = _m.audience WHERE id = _old.id;
  IF p ? 'invitee_ids' THEN
    _ids := ARRAY(SELECT DISTINCT x FROM unnest(public.json_uuid_array(p->'invitee_ids')) x WHERE x IS NOT NULL);
    IF cardinality(_ids) > 100 THEN RAISE EXCEPTION 'Too many invitees'; END IF;
    FOREACH _u IN ARRAY _ids LOOP
      IF NOT EXISTS (SELECT 1 FROM public.meeting_invitees WHERE meeting_id = _old.id AND user_id = _u) THEN
        IF NOT public.meeting_invitee_ok(_old.scope, _old.branch_id, _old.region_id, _u) THEN RAISE EXCEPTION 'Invitee is not in this scope'; END IF;
        IF NOT public.meeting_new_invitee_ok(_m, _u) THEN RAISE EXCEPTION 'Only Core team members can be invited to this meeting'; END IF;
      END IF;
    END LOOP;
    DELETE FROM public.meeting_invitees WHERE meeting_id = _old.id AND NOT (user_id = ANY (_ids));
    INSERT INTO public.meeting_invitees (meeting_id, user_id, invited_by)
    SELECT _old.id, x, auth.uid() FROM unnest(_ids) x ON CONFLICT DO NOTHING;
  END IF;
  PERFORM public.meeting_core_switch_check(_old, _m);
END $$;

CREATE OR REPLACE FUNCTION public.set_meeting_status(p_id uuid, p_status text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _m public.meetings; _u uuid;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM public.work_actor();
  _m := public.meeting_locked(p_id);
  IF NOT public.can_edit_meeting(p_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p_status NOT IN ('scheduled', 'completed', 'cancelled') THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF _m.status = p_status THEN RETURN p_status; END IF;
  UPDATE public.meetings SET status = p_status WHERE id = p_id;
  IF p_status = 'cancelled' THEN
    FOR _u IN SELECT user_id FROM public.meeting_invitees WHERE meeting_id = p_id AND public.meeting_open_to(p_id, user_id) LOOP
      PERFORM public.notify(_u, 'meeting_cancelled', 'meeting', p_id, _m.title, '/meetings/' || p_id, jsonb_build_object('starts_at', _m.starts_at));
    END LOOP;
  END IF;
  RETURN p_status;
END $$;

-- Calendar edits of a meeting's entry: the same notice rule.
CREATE OR REPLACE FUNCTION public.events_to_meeting() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _m public.meetings; _u uuid; _status text;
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
    FOR _u IN SELECT user_id FROM public.meeting_invitees WHERE meeting_id = _m.id AND public.meeting_open_to(_m.id, user_id) LOOP
      PERFORM public.notify(_u, 'meeting_changed', 'meeting', _m.id, NEW.title, '/meetings/' || _m.id, jsonb_build_object('starts_at', NEW.start_at));
    END LOOP;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.meeting_json(_m public.meetings) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', _m.id, 'scope', _m.scope, 'branch_id', _m.branch_id, 'region_id', _m.region_id,
    'branch', (SELECT name FROM public.branches WHERE id = _m.branch_id), 'region', (SELECT name FROM public.regions WHERE id = _m.region_id),
    'title', _m.title, 'description', _m.description, 'starts_at', _m.starts_at, 'ends_at', _m.ends_at,
    'location_type', _m.location_type, 'location', _m.location, 'online_url', _m.online_url, 'status', _m.status,
    'created_by', _m.created_by, 'created_by_name', (SELECT full_name FROM public.profiles WHERE id = _m.created_by AND deleted_at IS NULL),
    'invitee_count', (SELECT count(*) FROM public.meeting_invitees WHERE meeting_id = _m.id),
    'invited', EXISTS (SELECT 1 FROM public.meeting_invitees WHERE meeting_id = _m.id AND user_id = auth.uid()),
    'can_edit', public.can_edit_meeting(_m.id),
    'event_id', _m.event_id, 'series_id', _m.series_id, 'series_position', _m.series_position,
    'series_count', (SELECT occurrence_count FROM public.meeting_series WHERE id = _m.series_id),
    'audience', _m.audience)
$$;

-- The invitee picker: with core_ok (may be invited to a Core team only meeting) when the caller is core eligible in
-- the branch; nobody else learns who is in the Core team.
CREATE OR REPLACE FUNCTION public.list_meeting_people(p_scope text, p_branch uuid DEFAULT NULL, p_region uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _core boolean;
BEGIN
  IF p_scope = 'branch' THEN SELECT region_id INTO p_region FROM public.branches WHERE id = p_branch; END IF;
  IF NOT public.has_accepted_privacy_notice() OR NOT public.can_create_meeting(p_scope, p_branch, p_region) THEN RETURN '[]'::jsonb; END IF;
  _core := p_scope = 'branch' AND public.core_eligible(auth.uid(), p_branch);
  RETURN (SELECT coalesce(jsonb_agg(x || CASE WHEN _core THEN jsonb_build_object('core_ok', public.core_eligible((x->>'id')::uuid, p_branch))
                                              ELSE '{}'::jsonb END ORDER BY x->>'full_name', x->>'id'), '[]'::jsonb)
          FROM jsonb_array_elements(public.scope_people(p_scope, p_branch, p_region)) x
          WHERE NOT public.is_trustee((x->>'id')::uuid) OR public.can_manage_event_scope(p_scope, p_branch, p_region));
END $$;

-- Branch meetings still without an audience that the caller manages (the Meetings page banner), past ones too, with
-- their task count.
CREATE FUNCTION public.list_meetings_needing_audience() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(public.meeting_json(m) || jsonb_build_object('task_count',
      (SELECT count(*) FROM public.tasks t WHERE t.meeting_id = m.id AND t.deleted_at IS NULL)) ORDER BY m.starts_at DESC, m.id), '[]'::jsonb)
  FROM (SELECT * FROM public.meetings m
        WHERE m.deleted_at IS NULL AND m.scope = 'branch' AND m.audience IS NULL
          AND public.has_accepted_privacy_notice() AND public.is_active_person(auth.uid()) AND public.session_ok()
          AND public.can_manage_event_scope(m.scope, m.branch_id, m.region_id)
        ORDER BY m.starts_at DESC, m.id LIMIT 500) m
$$;

-- Sets only the audience (the banner's quick list). Core team only while non-core invitees exist: returns them
-- ({"ok": false, "not_core": [{id, full_name}]}) and changes nothing, unless p_remove_others, which removes them first.
CREATE FUNCTION public.set_meeting_audience(p_id uuid, p_audience text, p_remove_others boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _m public.meetings; _others jsonb;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM public.work_actor();
  _m := public.meeting_locked(p_id);
  IF NOT public.can_edit_meeting(p_id) OR _m.scope <> 'branch' OR p_audience IS NULL OR p_audience NOT IN ('all', 'core') THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  IF p_audience = 'core' AND NOT public.core_eligible(auth.uid(), _m.branch_id) THEN
    RAISE EXCEPTION 'Only the Core team can hold a Core team only meeting';
  END IF;
  IF p_audience = 'core' THEN
    SELECT jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name) ORDER BY p.full_name, p.id) INTO _others
    FROM public.meeting_invitees i JOIN public.profiles p ON p.id = i.user_id
    WHERE i.meeting_id = p_id AND NOT public.core_eligible(i.user_id, _m.branch_id);
    IF _others IS NOT NULL AND NOT coalesce(p_remove_others, false) THEN
      RETURN jsonb_build_object('ok', false, 'not_core', _others);
    END IF;
    DELETE FROM public.meeting_invitees i WHERE i.meeting_id = p_id AND NOT public.core_eligible(i.user_id, _m.branch_id);
  END IF;
  UPDATE public.meetings SET audience = p_audience WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Tasks and groups from Core team only meetings

-- Is work from this meeting (or decision) Core team only? The meeting where it was created is Core team only (or
-- undecided), and its decision was not carried into an All volunteers meeting that is not deleted.
CREATE FUNCTION public.work_core_only(_meeting uuid, _decision uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.meetings m
                 WHERE m.id = coalesce(_meeting, (SELECT d.meeting_id FROM public.meeting_decisions d WHERE d.id = _decision))
                   AND public.meeting_core_only(m))
    AND NOT (_decision IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.meeting_decisions c JOIN public.meetings cm ON cm.id = c.meeting_id
      WHERE c.id = ANY (public.decision_copies(_decision)) AND cm.deleted_at IS NULL AND NOT public.meeting_core_only(cm)))
$$;

-- May _uid see work from this meeting/decision as a branch member or creator, and see the meeting and decision behind
-- a task they can see?
CREATE FUNCTION public.work_source_open_to(_meeting uuid, _decision uuid, _branch uuid, _uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (_meeting IS NULL AND _decision IS NULL) OR NOT public.work_core_only(_meeting, _decision)
    OR public.core_eligible(_uid, _branch)
$$;

CREATE OR REPLACE FUNCTION public.can_view_task(_task uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_active_person(auth.uid()) AND public.session_ok() AND NOT public.is_follower(auth.uid())
    AND EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = _task AND t.deleted_at IS NULL AND (
      public.can_manage_event_scope(t.scope, t.branch_id, t.region_id)
      -- Directly assigned: always (without the meeting and decision when they are Core team only).
      OR EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id AND a.user_id = auth.uid())
      OR ((t.created_by = auth.uid() OR (t.scope = 'branch' AND public.is_branch_member(auth.uid(), t.branch_id)))
          AND public.work_source_open_to(t.meeting_id, t.decision_id, t.branch_id, auth.uid()))
      OR (t.scope = 'region' AND public.has_role(auth.uid(), 'branch_manager')
          AND EXISTS (SELECT 1 FROM public.branches b WHERE b.id = public.get_user_branch(auth.uid()) AND b.region_id = t.region_id))))
$$;

-- The same rule for someone else (notices, mentions).
CREATE OR REPLACE FUNCTION public.task_viewer(_task uuid, _uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_active_person(_uid) AND NOT public.is_follower(_uid)
    AND EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = _task AND t.deleted_at IS NULL AND (
      EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id AND a.user_id = _uid)
      OR ((t.created_by = _uid OR (t.scope = 'branch' AND public.is_branch_member(_uid, t.branch_id)))
          AND public.work_source_open_to(t.meeting_id, t.decision_id, t.branch_id, _uid))
      OR (t.scope IN ('branch', 'region') AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.role = 'regional_director' AND r.region_id = t.region_id))
      OR (t.scope = 'region' AND public.has_role(_uid, 'branch_manager')
          AND EXISTS (SELECT 1 FROM public.branches b WHERE b.id = public.get_user_branch(_uid) AND b.region_id = t.region_id))
      OR (t.scope = 'national' AND public.has_role(_uid, 'national_coordinator'))))
$$;

CREATE OR REPLACE FUNCTION public.can_view_task_group(_group uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_active_person(auth.uid()) AND public.session_ok() AND NOT public.is_follower(auth.uid())
    AND EXISTS (SELECT 1 FROM public.task_groups g WHERE g.id = _group AND (
      public.can_manage_event_scope('branch', g.branch_id, g.region_id)
      OR ((g.created_by = auth.uid() OR public.is_branch_member(auth.uid(), g.branch_id))
          AND public.work_source_open_to(g.meeting_id, g.decision_id, g.branch_id, auth.uid()))
      OR EXISTS (SELECT 1 FROM public.tasks t JOIN public.task_assignees a ON a.task_id = t.id
                 WHERE t.group_id = g.id AND t.deleted_at IS NULL AND a.user_id = auth.uid())))
$$;

-- meeting_id/decision_id only when the caller may know the meeting; team_meeting: from a meeting they may not know.
CREATE OR REPLACE FUNCTION public.task_json(_t public.tasks) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', _t.id, 'scope', _t.scope, 'branch_id', _t.branch_id, 'region_id', _t.region_id,
    'branch', (SELECT name FROM public.branches WHERE id = _t.branch_id), 'region', (SELECT name FROM public.regions WHERE id = _t.region_id),
    'title', _t.title, 'description', _t.description, 'status', _t.status, 'priority', _t.priority, 'due_date', _t.due_date,
    'self_task', _t.self_task, 'created_by', _t.created_by,
    'created_by_name', (SELECT full_name FROM public.profiles WHERE id = _t.created_by AND deleted_at IS NULL),
    'event_id', _t.event_id,
    'meeting_id', CASE WHEN v.open THEN _t.meeting_id END, 'decision_id', CASE WHEN v.open THEN _t.decision_id END,
    'team_meeting', NOT v.open,
    'created_at', _t.created_at, 'archived_at', _t.archived_at, 'group_id', _t.group_id,
    'note_count', (SELECT count(*) FROM public.task_notes WHERE task_id = _t.id),
    'file_count', (SELECT count(*) FROM public.task_files WHERE task_id = _t.id AND deleted_at IS NULL),
    'assignees', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name) ORDER BY p.full_name, p.id), '[]'::jsonb)
      FROM public.task_assignees a JOIN public.profiles p ON p.id = a.user_id WHERE a.task_id = _t.id AND p.deleted_at IS NULL),
    'mine', EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = _t.id AND a.user_id = auth.uid()),
    'can_edit', public.can_edit_task(_t.id), 'can_set_status', public.can_set_task_status(_t.id),
    'can_archive', public.can_archive_task(_t.id), 'can_add_note', public.can_add_task_note(_t.id),
    'self_assign', public.task_self_assign_mode(_t.id), 'can_leave', public.can_leave_task(_t.id),
    'can_add_file', public.can_add_task_file(_t.id))
  FROM (SELECT public.work_source_open_to(_t.meeting_id, _t.decision_id, _t.branch_id, auth.uid()) AS open) v
$$;

CREATE OR REPLACE FUNCTION public.task_group_json(_g public.task_groups) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH m AS (
    SELECT t.id AS task_id, t.status, t.archived_at, a.user_id, p.full_name
    FROM public.tasks t
    LEFT JOIN public.task_assignees a ON a.task_id = t.id
    LEFT JOIN public.profiles p ON p.id = a.user_id AND p.deleted_at IS NULL
    WHERE t.group_id = _g.id AND t.deleted_at IS NULL),
  v AS (SELECT public.work_source_open_to(_g.meeting_id, _g.decision_id, _g.branch_id, auth.uid()) AS open)
  SELECT jsonb_build_object('id', _g.id, 'scope', _g.scope, 'branch_id', _g.branch_id, 'region_id', _g.region_id,
    'branch', (SELECT name FROM public.branches WHERE id = _g.branch_id), 'region', (SELECT name FROM public.regions WHERE id = _g.region_id),
    'title', _g.title, 'description', _g.description, 'priority', _g.priority, 'due_date', _g.due_date,
    'event_id', _g.event_id,
    'meeting_id', CASE WHEN v.open THEN _g.meeting_id END, 'decision_id', CASE WHEN v.open THEN _g.decision_id END,
    'team_meeting', NOT v.open,
    'created_by', _g.created_by, 'created_by_name', (SELECT full_name FROM public.profiles WHERE id = _g.created_by AND deleted_at IS NULL),
    'created_at', _g.created_at,
    'status', public.task_group_status(_g.id),
    'member_count', (SELECT count(DISTINCT task_id) FROM m),
    'counts', jsonb_build_object(
      'todo', (SELECT count(DISTINCT task_id) FROM m WHERE status = 'todo'),
      'in_progress', (SELECT count(DISTINCT task_id) FROM m WHERE status = 'in_progress'),
      'blocked', (SELECT count(DISTINCT task_id) FROM m WHERE status = 'blocked'),
      'done', (SELECT count(DISTINCT task_id) FROM m WHERE status = 'done')),
    'archived', coalesce((SELECT bool_and(archived_at IS NOT NULL) FROM m), false),
    'members', (SELECT coalesce(jsonb_agg(jsonb_build_object('task_id', task_id, 'user_id', user_id, 'full_name', full_name,
        'status', status, 'archived_at', archived_at) ORDER BY full_name NULLS LAST, task_id), '[]'::jsonb) FROM m),
    'mine', EXISTS (SELECT 1 FROM m WHERE user_id = auth.uid()),
    'my_task_id', (SELECT task_id FROM m WHERE user_id = auth.uid() LIMIT 1),
    'can_edit', public.can_edit_task_group(_g.id))
  FROM v
$$;

CREATE OR REPLACE FUNCTION public.get_task(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _t public.tasks; _open boolean;
BEGIN
  IF NOT public.has_accepted_privacy_notice() OR NOT public.can_view_task(p_id) THEN RETURN NULL; END IF;
  SELECT * INTO _t FROM public.tasks WHERE id = p_id;
  _open := public.work_source_open_to(_t.meeting_id, _t.decision_id, _t.branch_id, auth.uid());
  RETURN public.task_json(_t) || jsonb_build_object(
    'reminders', jsonb_build_object('before_days', to_jsonb(_t.remind_before_days), 'repeat_kind', _t.repeat_kind,
      'repeat_every_days', _t.repeat_every_days, 'repeat_start', _t.repeat_start, 'overdue_every_days', _t.overdue_every_days),
    'my_reminders_muted', (SELECT reminders_muted FROM public.task_assignees WHERE task_id = p_id AND user_id = auth.uid()),
    'my_reminders', (SELECT my_reminders FROM public.task_assignees WHERE task_id = p_id AND user_id = auth.uid()),
    'event_title', (SELECT title FROM public.events WHERE id = _t.event_id AND public.can_view_event(id)),
    -- The task's meeting and decision for anyone who can see the task, unless the meeting is Core team only and the
    -- caller is not core eligible (then team_meeting is true); the link to the meeting only with can_view.
    'meeting_title', CASE WHEN _open THEN (SELECT title FROM public.meetings WHERE id = _t.meeting_id AND deleted_at IS NULL) END,
    'meeting_can_view', CASE WHEN _t.meeting_id IS NULL OR NOT _open THEN NULL ELSE public.can_view_meeting(_t.meeting_id) END,
    'decision_text', CASE WHEN _open THEN (SELECT d.text FROM public.meeting_decisions d JOIN public.meetings m ON m.id = d.meeting_id
                      WHERE d.id = _t.decision_id AND m.deleted_at IS NULL) END);
END $$;

CREATE OR REPLACE FUNCTION public.list_task_sources() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH visible AS (
    SELECT t.decision_id, t.meeting_id, t.event_id, t.branch_id FROM public.tasks t
    WHERE t.deleted_at IS NULL AND public.has_accepted_privacy_notice() AND public.can_view_task(t.id)
    UNION
    SELECT g.decision_id, g.meeting_id, g.event_id, g.branch_id FROM public.task_groups g
    WHERE public.has_accepted_privacy_notice() AND public.can_view_task_group(g.id)
  ), ids AS (
    SELECT DISTINCT decision_id, meeting_id, event_id,
      public.work_source_open_to(meeting_id, decision_id, branch_id, auth.uid()) AS open
    FROM visible
  )
  SELECT jsonb_build_object(
    'decisions', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', d.id, 'agenda_item_id', a.id, 'agenda_item', a.title, 'text', d.text,
               'meeting_id', m.id, 'meeting', m.title, 'starts_at', m.starts_at,
               'can_view', public.can_view_meeting(m.id),
               -- Later meetings the decision was carried into (its tasks show there too), for "Also in: …".
               'also_in', (SELECT coalesce(jsonb_agg(jsonb_build_object('meeting_id', lm.id, 'meeting', lm.title, 'starts_at', lm.starts_at)
                   ORDER BY lm.starts_at, lm.id), '[]'::jsonb)
                 FROM public.meeting_decisions ld JOIN public.meetings lm ON lm.id = ld.meeting_id
                 WHERE ld.id = ANY (public.decision_copies(d.id)) AND lm.deleted_at IS NULL AND public.can_view_meeting(lm.id)))
             ORDER BY m.starts_at, a.position, d.id)
      FROM public.meeting_decisions d
      JOIN public.meeting_agenda_items a ON a.id = d.agenda_item_id
      JOIN public.meetings m ON m.id = d.meeting_id
      WHERE d.id IN (SELECT decision_id FROM ids WHERE decision_id IS NOT NULL AND open) AND m.deleted_at IS NULL), '[]'::jsonb),
    'meetings', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'starts_at', m.starts_at,
               'can_view', public.can_view_meeting(m.id)) ORDER BY m.starts_at, m.id)
      FROM public.meetings m
      WHERE m.id IN (SELECT meeting_id FROM ids WHERE meeting_id IS NOT NULL AND open) AND m.deleted_at IS NULL), '[]'::jsonb),
    'events', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title,
               'start', CASE WHEN e.all_day THEN e.start_date::text ELSE e.start_at::text END) ORDER BY e.id)
      FROM public.events e
      WHERE e.id IN (SELECT event_id FROM ids WHERE event_id IS NOT NULL) AND public.can_view_event(e.id)), '[]'::jsonb))
$$;

-- "@all" groups from a Core team only decision include only people who are core eligible in the branch.
CREATE OR REPLACE FUNCTION public.create_task_group(p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _branch uuid := nullif(p->>'branch_id', '')::uuid; _region uuid; _t public.tasks; _g public.task_groups;
  _decision public.meeting_decisions; _people uuid[]; _u uuid; _body jsonb; _task uuid; _manager boolean;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM public.work_actor();
  IF coalesce(p->>'scope', 'branch') <> 'branch' OR _branch IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT region_id INTO _region FROM public.branches WHERE id = _branch;
  IF NOT public.work_scope_valid('branch', _branch, _region) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  _manager := public.can_manage_event_scope('branch', _branch, _region);
  IF NOT _manager AND NOT (public.is_branch_member(auth.uid(), _branch) AND public.has_role(auth.uid(), 'volunteer')) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  -- The same field rules as a task (title, description, priority, due date, linked event, reminders).
  _t.id := gen_random_uuid(); _t.scope := 'branch'; _t.branch_id := _branch; _t.region_id := _region;
  _t.status := 'todo'; _t.priority := 'medium'; _t.remind_before_days := '{}'; _t.repeat_kind := 'none';
  _t := public.task_fields(_t, p - 'status');
  IF nullif(p->>'decision_id', '') IS NOT NULL THEN
    SELECT * INTO _decision FROM public.meeting_decisions WHERE id = (p->>'decision_id')::uuid;
    IF NOT FOUND OR NOT public.can_edit_meeting(_decision.meeting_id) OR NOT EXISTS (SELECT 1 FROM public.meetings m
        WHERE m.id = _decision.meeting_id AND m.scope = 'branch' AND m.branch_id = _branch) THEN
      RAISE EXCEPTION 'Not allowed';
    END IF;
  END IF;
  _people := CASE WHEN _manager THEN public.task_group_people(_branch, _region) ELSE public.task_group_branch_people(_branch) END;
  IF _decision.id IS NOT NULL AND public.work_core_only(_decision.meeting_id, _decision.id) THEN
    _people := ARRAY(SELECT x FROM unnest(_people) WITH ORDINALITY AS u(x, n) WHERE public.core_eligible(x, _branch) ORDER BY n);
  END IF;
  IF coalesce(cardinality(_people), 0) = 0 THEN RAISE EXCEPTION 'This group has no members to assign'; END IF;
  IF cardinality(_people) > 500 THEN RAISE EXCEPTION 'Too many assignees'; END IF;
  INSERT INTO public.task_groups (branch_id, region_id, title, description, priority, due_date, event_id, meeting_id, decision_id, created_by)
  VALUES (_branch, _region, _t.title, _t.description, _t.priority, _t.due_date, _t.event_id, _decision.meeting_id, _decision.id, auth.uid())
  RETURNING * INTO _g;
  _body := public.task_group_body(_g) || CASE WHEN p ? 'reminders' THEN jsonb_build_object('reminders', p->'reminders') ELSE '{}'::jsonb END;
  FOREACH _u IN ARRAY _people LOOP
    IF _manager THEN
      _task := public.task_insert('branch', _branch, _region, _body, ARRAY[_u], NULL);
      UPDATE public.tasks SET group_id = _g.id WHERE id = _task;
    ELSE
      PERFORM public.task_group_insert_member_task(_g, _body, _u);
    END IF;
  END LOOP;
  RETURN _g.id;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Carry-over: each source meeting says whether it is Core team only (the app asks before carrying into an All
-- volunteers meeting); carrying a Core team only item into an All volunteers meeting needs p_open_to_all.

CREATE OR REPLACE FUNCTION public.carry_over_json(p_scope text, p_branch uuid, p_region uuid, p_target uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH c AS (SELECT item_id FROM public.carry_over_candidates(p_scope, p_branch, p_region, p_target))
  SELECT coalesce(jsonb_agg(jsonb_build_object('meeting_id', m.id, 'meeting_title', m.title, 'starts_at', m.starts_at,
      'core_only', m.core_only, 'items', m.items) ORDER BY m.starts_at DESC, m.id), '[]'::jsonb)
  FROM (SELECT m.id, m.title, m.starts_at, public.meeting_core_only(m) AS core_only,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'notes', a.notes,
          'decisions', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'text', d.text,
              'tasks', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'status', t.status,
                  'group_id', t.group_id,
                  'assignees', (SELECT coalesce(jsonb_agg(p.full_name ORDER BY p.full_name), '[]'::jsonb) FROM public.task_assignees x
                    JOIN public.profiles p ON p.id = x.user_id WHERE x.task_id = t.id AND p.deleted_at IS NULL))
                  ORDER BY t.created_at, t.id), '[]'::jsonb)
                FROM public.tasks t WHERE t.decision_id = ANY (public.decision_lineage(d.id)) AND t.deleted_at IS NULL
                  AND t.status <> 'done' AND public.can_view_task(t.id)))
            ORDER BY d.created_at, d.id), '[]'::jsonb) FROM public.meeting_decisions d WHERE d.agenda_item_id = a.id))
        ORDER BY a.position, a.id), '[]'::jsonb)
        FROM public.meeting_agenda_items a WHERE a.meeting_id = m.id AND a.id IN (SELECT item_id FROM c)) AS items
    FROM public.meetings m
    WHERE m.id IN (SELECT a.meeting_id FROM public.meeting_agenda_items a WHERE a.id IN (SELECT item_id FROM c))
    ORDER BY m.starts_at DESC, m.id LIMIT 100) m
$$;

DROP FUNCTION public.carry_over_agenda(uuid, jsonb);
CREATE FUNCTION public.carry_over_agenda(p_meeting uuid, p jsonb, p_open_to_all boolean DEFAULT false) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _target public.meetings; _x jsonb; _item public.meeting_agenda_items; _src public.meetings; _new_item uuid;
  _d public.meeting_decisions; _decisions uuid[]; _n integer := 0;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM public.meeting_editable(p_meeting);
  -- One carry-in at a time per meeting, so two at once cannot both add the same item.
  SELECT * INTO _target FROM public.meetings WHERE id = p_meeting FOR UPDATE;
  IF jsonb_typeof(p) <> 'array' OR jsonb_array_length(p) > 50 THEN RAISE EXCEPTION 'Not allowed'; END IF;
  FOR _x IN SELECT * FROM jsonb_array_elements(p) LOOP
    SELECT * INTO _item FROM public.meeting_agenda_items WHERE id = nullif(_x->>'item_id', '')::uuid FOR UPDATE;
    IF NOT FOUND OR _item.resolved OR _item.meeting_id = p_meeting THEN
      RAISE EXCEPTION 'This agenda item cannot be carried over';
    END IF;
    SELECT * INTO _src FROM public.meetings WHERE id = _item.meeting_id AND deleted_at IS NULL;
    IF NOT FOUND OR NOT public.can_edit_meeting(_src.id) OR _src.scope <> _target.scope
      OR _src.branch_id IS DISTINCT FROM _target.branch_id OR _src.region_id IS DISTINCT FROM _target.region_id THEN
      RAISE EXCEPTION 'This agenda item cannot be carried over';
    END IF;
    -- From a Core team only meeting into an All volunteers one: its decisions and their tasks become visible to every
    -- volunteer of the branch, so the caller must confirm.
    IF public.meeting_core_only(_src) AND NOT public.meeting_core_only(_target) AND NOT coalesce(p_open_to_all, false) THEN
      RAISE EXCEPTION 'Confirm making these decisions visible to all volunteers';
    END IF;
    IF EXISTS (SELECT 1 FROM public.meeting_agenda_items a WHERE a.meeting_id = p_meeting
               AND public.agenda_item_root(a.id) = public.agenda_item_root(_item.id)) THEN
      RAISE EXCEPTION 'This agenda item cannot be carried over';
    END IF;
    _decisions := public.json_uuid_array(_x->'decision_ids');
    -- task_ids (from earlier app versions) are accepted and ignored: tasks stay where they were created.
    IF (SELECT count(*) FROM public.meeting_agenda_items WHERE meeting_id = p_meeting) >= 50 THEN RAISE EXCEPTION 'Too many agenda items'; END IF;
    INSERT INTO public.meeting_agenda_items (meeting_id, position, title, notes, carried_from)
    VALUES (p_meeting, coalesce((SELECT max(position) + 1 FROM public.meeting_agenda_items WHERE meeting_id = p_meeting), 0),
      _item.title, _item.notes, _item.id)
    RETURNING id INTO _new_item;
    FOR _d IN SELECT * FROM public.meeting_decisions WHERE agenda_item_id = _item.id AND id = ANY (coalesce(_decisions, '{}'::uuid[]))
        ORDER BY created_at, id LOOP
      -- The copy points to its original: the original's tasks show under it too (they are never moved or copied).
      INSERT INTO public.meeting_decisions (meeting_id, agenda_item_id, text, created_by, carried_from)
      VALUES (p_meeting, _new_item, _d.text, auth.uid(), _d.id);
    END LOOP;
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Grants

REVOKE ALL ON FUNCTION public.core_team_branch_reset(), public.core_team_role_reset(), public.core_eligible(uuid, uuid),
  public.meeting_core_only(public.meetings), public.meeting_open_to(uuid, uuid), public.meeting_new_invitee_ok(public.meetings, uuid),
  public.meeting_core_switch_check(public.meetings, public.meetings), public.work_core_only(uuid, uuid),
  public.work_source_open_to(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_core_team(uuid, boolean), public.list_meetings_needing_audience(),
  public.set_meeting_audience(uuid, text, boolean), public.carry_over_agenda(uuid, jsonb, boolean),
  public.can_view_meeting(uuid), public.can_edit_meeting(uuid), public.can_view_task(uuid), public.can_view_task_group(uuid),
  public.create_meeting(jsonb), public.update_meeting(uuid, jsonb), public.set_meeting_status(uuid, text),
  public.list_meeting_people(text, uuid, uuid), public.get_task(uuid), public.list_task_sources(), public.create_task_group(jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_core_team(uuid, boolean), public.list_meetings_needing_audience(),
  public.set_meeting_audience(uuid, text, boolean), public.carry_over_agenda(uuid, jsonb, boolean),
  public.can_view_meeting(uuid), public.can_edit_meeting(uuid), public.can_view_task(uuid), public.can_view_task_group(uuid),
  public.create_meeting(jsonb), public.update_meeting(uuid, jsonb), public.set_meeting_status(uuid, text),
  public.list_meeting_people(text, uuid, uuid), public.get_task(uuid), public.list_task_sources(), public.create_task_group(jsonb)
  TO authenticated;
