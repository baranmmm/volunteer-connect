-- "All volunteers" and "Core team only" include those people (docs/meetings.md#who-is-it-for).
--
-- A branch meeting's audience is now a rule, not a copied list:
-- * 'all': every active member of the branch from Volunteer up (volunteers, Core team, trustees, the Branch Manager)
--   and the region's Regional Directors see it; 'core': every Core team eligible person (core_eligible).
--   People who join the branch later see it; people who leave stop seeing it. NULL (saved before audiences existed),
--   'private', region and national meetings keep their current rules. Editing rights do not change.
-- * Invitations: when an 'all' / 'core' meeting is created, or an edit switches the audience to include more people,
--   the newly included people (not the creator, not explicit invitees, who are told as before) get 'meeting_invited'
--   once (a recurring series is created once). Only upcoming, scheduled meetings; nothing for existing meetings.
-- * Changes (date, time, place) reach the included people in-app only (payload in_app_only: no email, no push);
--   cancellations go as usual. Explicit invitees and guests are told as before. People who lose access get nothing.
-- * Email budget: invitation emails to included people (notice rows marked bulk, priority 3) wait while fewer than
--   email_bulk_reserve() of the day's emails are left, so registration emails always go first; they go the next day.
-- * Tasks need no change: a branch task is already visible to branch members whenever its meeting is open to them
--   (work_source_open_to: 'all' open, 'core' Core team eligible). Calendar entries, lists, files and task sources
--   follow can_view_meeting.

-- Whether a branch meeting's audience includes this person (besides being an invitee).
CREATE FUNCTION public.meeting_rule_includes(_m public.meetings, _uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(_uid IS NOT NULL AND _m.scope = 'branch' AND _m.branch_id IS NOT NULL AND _m.audience IN ('all', 'core')
    AND public.is_active_person(_uid) AND CASE _m.audience
      WHEN 'all' THEN public.is_branch_member(_uid, _m.branch_id)
        OR EXISTS (SELECT 1 FROM public.user_roles r JOIN public.branches b ON b.region_id = r.region_id
                   WHERE r.user_id = _uid AND r.role = 'regional_director' AND b.id = _m.branch_id)
      ELSE public.core_eligible(_uid, _m.branch_id) END, false)
$$;

-- Everyone a branch meeting's audience includes.
CREATE FUNCTION public.meeting_rule_members(_m public.meetings) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id FROM public.profiles p
  WHERE _m.scope = 'branch' AND _m.audience IN ('all', 'core')
    AND (p.branch_id = _m.branch_id OR EXISTS (SELECT 1 FROM public.user_roles r JOIN public.branches b ON b.region_id = r.region_id
         WHERE r.user_id = p.id AND r.role = 'regional_director' AND b.id = _m.branch_id))
    AND public.meeting_rule_includes(_m, p.id)
$$;

-- Who is told about a change or a cancellation: explicit invitees (as before, rule = false) and the people the audience
-- includes who are neither the creator nor invitees (rule = true).
CREATE FUNCTION public.meeting_notice_people(_m public.meetings) RETURNS TABLE (user_id uuid, rule boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT i.user_id, false FROM public.meeting_invitees i WHERE i.meeting_id = _m.id AND public.meeting_open_to(_m.id, i.user_id)
  UNION ALL
  SELECT x, true FROM public.meeting_rule_members(_m) x
  WHERE x IS DISTINCT FROM _m.created_by
    AND NOT EXISTS (SELECT 1 FROM public.meeting_invitees i WHERE i.meeting_id = _m.id AND i.user_id = x)
$$;

-- Invites the people the audience newly includes: on create (_old NULL) or after an edit (_old: the meeting before).
-- Not the creator, not explicit invitees (meeting_set_invitees tells them); only upcoming, scheduled meetings.
CREATE FUNCTION public.meeting_rule_invite(_m public.meetings, _old public.meetings) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u uuid;
BEGIN
  IF _m.status <> 'scheduled' OR _m.deleted_at IS NOT NULL OR coalesce(_m.ends_at, _m.starts_at) <= now() THEN RETURN; END IF;
  FOR _u IN SELECT x FROM public.meeting_rule_members(_m) x
      WHERE x IS DISTINCT FROM _m.created_by
        AND NOT EXISTS (SELECT 1 FROM public.meeting_invitees i WHERE i.meeting_id = _m.id AND i.user_id = x)
        AND (_old.id IS NULL OR NOT public.meeting_rule_includes(_old, x)) LOOP
    PERFORM public.notify(_u, 'meeting_invited', 'meeting', _m.id, _m.title, '/meetings/' || _m.id,
      jsonb_build_object('starts_at', _m.starts_at, 'audience', _m.audience));
  END LOOP;
END $$;

-- How many people an audience includes (the form: "All 14 volunteers of Medway will be invited"), without the caller.
-- Only for people who can create a meeting in that branch.
CREATE FUNCTION public.get_meeting_audience_count(p_branch uuid, p_audience text) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _m public.meetings;
BEGIN
  IF p_audience IS NULL OR p_audience NOT IN ('all', 'core') OR NOT public.has_accepted_privacy_notice()
     OR NOT public.can_create_meeting('branch', p_branch, (SELECT region_id FROM public.branches WHERE id = p_branch)) THEN
    RETURN NULL;
  END IF;
  _m.scope := 'branch'; _m.branch_id := p_branch; _m.audience := p_audience;
  RETURN (SELECT count(*) FROM public.meeting_rule_members(_m) x WHERE x IS DISTINCT FROM auth.uid())::integer;
END $$;

-- Invitation emails to included people stop while fewer than this many of the day's emails are left.
CREATE FUNCTION public.email_bulk_reserve() RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = public AS $$ SELECT 60 $$;

CREATE OR REPLACE FUNCTION public.can_view_meeting(_meeting uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.is_active_person(auth.uid()) AND public.session_ok() AND NOT public.is_follower(auth.uid())
    AND EXISTS (SELECT 1 FROM public.meetings m WHERE m.id = _meeting AND m.deleted_at IS NULL AND CASE
      -- Only me (private): the creator and the invitees, nobody else (no managers, no trustees).
      WHEN m.audience = 'private' THEN m.created_by = auth.uid()
        OR EXISTS (SELECT 1 FROM public.meeting_invitees i WHERE i.meeting_id = m.id AND i.user_id = auth.uid())
      ELSE (
      public.can_manage_event_scope(m.scope, m.branch_id, m.region_id)
      -- A trustee: every meeting of their own branch, read only.
      OR (m.scope = 'branch' AND public.is_trustee(auth.uid()) AND public.is_branch_member(auth.uid(), m.branch_id))
      -- Creator and invitees; for a Core team only meeting while core eligible in the branch.
      OR ((m.created_by = auth.uid() OR EXISTS (SELECT 1 FROM public.meeting_invitees i WHERE i.meeting_id = m.id AND i.user_id = auth.uid()))
          AND (NOT public.meeting_core_only(m) OR public.core_eligible(auth.uid(), m.branch_id)))
      -- All volunteers / Core team only: everyone the audience includes.
      OR public.meeting_rule_includes(m, auth.uid())) END)
$function$;

CREATE OR REPLACE FUNCTION public.notify(_user uuid, _kind text, _entity_type text, _entity_id uuid, _title text, _link text, _payload jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _id uuid; _type text := public.notification_type(_kind); _setting jsonb; _branch text;
  _mode text := public.notification_email_mode_for(_user, _kind);
  -- in_app_only: the bell only (no email, no digest line, no push).
  _quiet boolean := coalesce((_payload->>'in_app_only')::boolean, false);
BEGIN
  IF _user IS NULL OR _user IS NOT DISTINCT FROM auth.uid() THEN RETURN NULL; END IF;
  -- Replaced by the grouped "waiting for you" notice (review_notice_refresh).
  IF _kind IN ('task_request_received', 'meeting_request_received') THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user AND status = 'active' AND deleted_at IS NULL) THEN RETURN NULL; END IF;
  _setting := public.notification_setting(_user, _type);
  IF _quiet THEN _mode := 'none'; END IF;
  IF NOT (_setting->>'enabled')::boolean THEN RETURN NULL; END IF;
  _branch := CASE _entity_type
    WHEN 'task' THEN (SELECT b.name FROM public.tasks t JOIN public.branches b ON b.id = t.branch_id WHERE t.id = _entity_id)
    WHEN 'meeting' THEN (SELECT b.name FROM public.meetings m JOIN public.branches b ON b.id = m.branch_id WHERE m.id = _entity_id) END;
  BEGIN
    INSERT INTO public.notifications (user_id, kind, actor_id, entity_type, entity_id, title, link, payload, held, email_digest)
    VALUES (_user, _kind, auth.uid(), _entity_type, _entity_id, left(coalesce(_title, ''), 300), _link,
      coalesce(_payload, '{}'::jsonb) || CASE WHEN _branch IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('branch', _branch) END,
      false, _mode = 'digest' AND (_setting->>'email')::boolean)
    RETURNING id INTO _id;
    IF _mode = 'immediate' THEN PERFORM public.queue_notice_email(_user, _id, _type); END IF;
    IF (_setting->>'push')::boolean AND NOT _quiet THEN PERFORM public.queue_push(_user, _id, _type); END IF;
  EXCEPTION WHEN foreign_key_violation THEN
    -- The recipient (or the actor) was deleted at this very moment: no notice, the action itself goes on.
    RETURN NULL;
  END;
  RETURN _id;
END $function$;

CREATE OR REPLACE FUNCTION public.meeting_insert(_scope text, _branch uuid, _region uuid, p jsonb, _invitees uuid[], _source uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  IF p ? 'guests' THEN PERFORM public.meeting_set_guests(_m, p->'guests'); END IF;
  PERFORM public.meeting_rule_invite(_m, NULL);
  RETURN _m.id;
END $function$;

CREATE OR REPLACE FUNCTION public.update_meeting(p_id uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _old public.meetings; _m public.meetings; _new uuid[] := '{}'; _r record; _payload jsonb;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM public.work_actor();
  _old := public.meeting_locked(p_id);
  IF NOT public.can_edit_meeting(p_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  _m := public.meeting_fields(_old, p);
  UPDATE public.meetings SET title = _m.title, description = _m.description, starts_at = _m.starts_at, ends_at = _m.ends_at,
    location_type = _m.location_type, location = _m.location, online_url = _m.online_url, audience = _m.audience WHERE id = p_id;
  IF p ? 'invitee_ids' THEN _new := public.meeting_set_invitees(_m, public.json_uuid_array(p->'invitee_ids')); END IF;
  IF p ? 'guests' THEN PERFORM public.meeting_set_guests(_m, p->'guests'); END IF;
  PERFORM public.meeting_core_switch_check(_old, _m);
  IF (_m.starts_at, _m.ends_at, _m.location_type, coalesce(_m.location, ''), coalesce(_m.online_url, ''))
     IS DISTINCT FROM (_old.starts_at, _old.ends_at, _old.location_type, coalesce(_old.location, ''), coalesce(_old.online_url, '')) THEN
    _payload := jsonb_build_object('starts_at', _m.starts_at) || public.meeting_place_added(_old, _m);
    -- Invitees as before; people the audience included before and still includes: in-app only.
    FOR _r IN SELECT n.user_id, n.rule FROM public.meeting_notice_people(_m) n
        WHERE NOT (n.user_id = ANY (_new)) AND (NOT n.rule OR public.meeting_rule_includes(_old, n.user_id)) LOOP
      PERFORM public.notify(_r.user_id, 'meeting_changed', 'meeting', p_id, _m.title, '/meetings/' || p_id,
        _payload || CASE WHEN _r.rule THEN jsonb_build_object('audience', _m.audience, 'in_app_only', true) ELSE '{}'::jsonb END);
    END LOOP;
  END IF;
  -- Switched to (or within) All volunteers / Core team only: the people it newly includes are invited.
  PERFORM public.meeting_rule_invite(_m, _old);
  PERFORM public.meeting_guests_sync(p_id);
  RETURN p_id;
END $function$;

CREATE OR REPLACE FUNCTION public.set_meeting_status(p_id uuid, p_status text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _m public.meetings; _r record;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM public.work_actor();
  _m := public.meeting_locked(p_id);
  IF NOT public.can_edit_meeting(p_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p_status NOT IN ('scheduled', 'completed', 'cancelled') THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF _m.status = p_status THEN RETURN p_status; END IF;
  UPDATE public.meetings SET status = p_status WHERE id = p_id;
  IF p_status = 'cancelled' THEN
    FOR _r IN SELECT n.user_id, n.rule FROM public.meeting_notice_people(_m) n LOOP
      PERFORM public.notify(_r.user_id, 'meeting_cancelled', 'meeting', p_id, _m.title, '/meetings/' || p_id,
        jsonb_build_object('starts_at', _m.starts_at)
        || CASE WHEN _r.rule THEN jsonb_build_object('audience', _m.audience) ELSE '{}'::jsonb END);
    END LOOP;
    PERFORM public.meeting_guests_cancel(p_id);
  END IF;
  RETURN p_status;
END $function$;

CREATE OR REPLACE FUNCTION public.events_to_meeting()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _m public.meetings; _n public.meetings; _r record; _status text; _payload jsonb;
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
    FOR _r IN SELECT n.user_id, n.rule FROM public.meeting_notice_people(_m) n LOOP
      PERFORM public.notify(_r.user_id, 'meeting_cancelled', 'meeting', _m.id, NEW.title, '/meetings/' || _m.id,
        jsonb_build_object('starts_at', NEW.start_at)
        || CASE WHEN _r.rule THEN jsonb_build_object('audience', _m.audience) ELSE '{}'::jsonb END);
    END LOOP;
    PERFORM public.meeting_guests_cancel(_m.id);
  ELSIF ROW(NEW.start_at, NEW.end_at, NEW.location_type, coalesce(btrim(NEW.location), ''), coalesce(NEW.online_url, ''))
     IS DISTINCT FROM ROW(_m.starts_at, _m.ends_at, _m.location_type, coalesce(_m.location, ''), coalesce(_m.online_url, '')) THEN
    SELECT * INTO _n FROM public.meetings WHERE id = _m.id;
    _payload := jsonb_build_object('starts_at', NEW.start_at) || public.meeting_place_added(_m, _n);
    FOR _r IN SELECT n.user_id, n.rule FROM public.meeting_notice_people(_n) n LOOP
      PERFORM public.notify(_r.user_id, 'meeting_changed', 'meeting', _m.id, NEW.title, '/meetings/' || _m.id,
        _payload || CASE WHEN _r.rule THEN jsonb_build_object('audience', _m.audience, 'in_app_only', true) ELSE '{}'::jsonb END);
    END LOOP;
    PERFORM public.meeting_guests_sync(_m.id);
  END IF;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.meeting_json(_m meetings)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('id', _m.id, 'scope', _m.scope, 'branch_id', _m.branch_id, 'region_id', _m.region_id,
    'branch', (SELECT name FROM public.branches WHERE id = _m.branch_id), 'region', (SELECT name FROM public.regions WHERE id = _m.region_id),
    'title', _m.title, 'description', _m.description, 'starts_at', _m.starts_at, 'ends_at', _m.ends_at,
    'location_type', _m.location_type, 'location', _m.location, 'online_url', _m.online_url, 'status', _m.status,
    'created_by', _m.created_by, 'created_by_name', (SELECT full_name FROM public.profiles WHERE id = _m.created_by AND deleted_at IS NULL),
    'invitee_count', (SELECT count(*) FROM public.meeting_invitees WHERE meeting_id = _m.id),
    'invited', EXISTS (SELECT 1 FROM public.meeting_invitees WHERE meeting_id = _m.id AND user_id = auth.uid()),
    -- Included by All volunteers / Core team only, not invited by name and not the creator (the card's audience marker).
    'included', _m.created_by IS DISTINCT FROM auth.uid() AND public.meeting_rule_includes(_m, auth.uid())
      AND NOT EXISTS (SELECT 1 FROM public.meeting_invitees WHERE meeting_id = _m.id AND user_id = auth.uid()),
    'can_edit', public.can_edit_meeting(_m.id),
    'event_id', _m.event_id, 'series_id', _m.series_id, 'series_position', _m.series_position,
    'series_count', (SELECT occurrence_count FROM public.meeting_series WHERE id = _m.series_id),
    'audience', _m.audience)
$function$;

CREATE OR REPLACE FUNCTION public.get_meeting(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _m public.meetings; _prev public.meetings; _s public.meeting_series;
BEGIN
  IF NOT public.has_accepted_privacy_notice() OR NOT public.can_view_meeting(p_id) THEN RETURN NULL; END IF;
  SELECT * INTO _m FROM public.meetings WHERE id = p_id;
  IF _m.series_id IS NOT NULL THEN
    SELECT * INTO _s FROM public.meeting_series WHERE id = _m.series_id;
    SELECT * INTO _prev FROM public.meetings WHERE series_id = _m.series_id AND deleted_at IS NULL AND starts_at < _m.starts_at
      ORDER BY starts_at DESC LIMIT 1;
  END IF;
  RETURN public.meeting_json(_m) || jsonb_build_object(
    'audience_count', (SELECT count(*) FROM public.meeting_rule_members(_m)),
    'invitees', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name) ORDER BY p.full_name, p.id), '[]'::jsonb)
      FROM public.meeting_invitees i JOIN public.profiles p ON p.id = i.user_id WHERE i.meeting_id = p_id AND p.deleted_at IS NULL),
    'agenda', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'position', a.position, 'title', a.title, 'notes', a.notes,
        'resolved', a.resolved, 'standing', a.standing,
        'decisions', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'text', d.text, 'created_at', d.created_at,
            'tasks', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'status', t.status)
                          || CASE WHEN t.group_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('group_id', t.group_id) END
                        ORDER BY t.created_at), '[]'::jsonb)
                      FROM public.tasks t WHERE t.decision_id = ANY (public.decision_lineage(d.id)) AND t.deleted_at IS NULL
                        AND public.can_view_task(t.id)))
          ORDER BY d.created_at, d.id), '[]'::jsonb) FROM public.meeting_decisions d WHERE d.agenda_item_id = a.id))
      ORDER BY a.position, a.id), '[]'::jsonb) FROM public.meeting_agenda_items a WHERE a.meeting_id = p_id),
    'files', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'storage_path', f.storage_path,
        'original_name', f.original_name, 'created_at', f.created_at, 'created_by', f.created_by,
        'created_by_name', (SELECT full_name FROM public.profiles WHERE id = f.created_by AND deleted_at IS NULL),
        'can_delete', public.can_delete_meeting_file(f)) ORDER BY f.created_at, f.id), '[]'::jsonb)
      FROM public.meeting_files f WHERE f.meeting_id = p_id AND f.deleted_at IS NULL),
    'can_upload_files', public.can_upload_meeting_file(p_id),
    -- Guests (no account): everyone who can see the meeting sees name and organisation; the email and when they were
    -- invited only those who can edit it.
    'guests', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'organisation', g.organisation,
        'email', CASE WHEN v.edit THEN g.email END, 'invited', g.invited_at IS NOT NULL,
        'invited_at', CASE WHEN v.edit THEN g.invited_at END) ORDER BY g.position, g.created_at, g.id), '[]'::jsonb)
      FROM public.meeting_guests g CROSS JOIN (SELECT public.can_edit_meeting(p_id) AS edit) v WHERE g.meeting_id = p_id),
    'series', CASE WHEN _s.id IS NULL THEN NULL ELSE jsonb_build_object('id', _s.id, 'freq', _s.freq, 'interval', _s.interval_count,
      'count', _s.occurrence_count, 'agenda_template', _s.agenda_template,
      'previous_id', (SELECT id FROM public.meetings WHERE series_id = _s.id AND deleted_at IS NULL AND starts_at < _m.starts_at
        AND public.can_view_meeting(id) ORDER BY starts_at DESC LIMIT 1),
      'next_id', (SELECT id FROM public.meetings WHERE series_id = _s.id AND deleted_at IS NULL AND starts_at > _m.starts_at
        AND public.can_view_meeting(id) ORDER BY starts_at LIMIT 1)) END,
    'from_last', CASE WHEN _prev.id IS NULL OR NOT public.can_view_meeting(_prev.id) THEN NULL ELSE jsonb_build_object(
      'meeting_id', _prev.id, 'title', _prev.title, 'starts_at', _prev.starts_at,
      'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'notes', a.notes) ORDER BY a.position, a.id), '[]'::jsonb)
        FROM public.meeting_agenda_items a WHERE a.meeting_id = _prev.id AND NOT a.resolved
          AND NOT EXISTS (SELECT 1 FROM public.meeting_agenda_items c WHERE c.carried_from = a.id)),
      'tasks', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'status', t.status, 'due_date', t.due_date,
          'assignees', (SELECT coalesce(jsonb_agg(p.full_name ORDER BY p.full_name), '[]'::jsonb) FROM public.task_assignees x
            JOIN public.profiles p ON p.id = x.user_id WHERE x.task_id = t.id AND p.deleted_at IS NULL))
          ORDER BY t.due_date NULLS LAST, t.created_at, t.id), '[]'::jsonb)
        FROM public.tasks t WHERE t.meeting_id = _prev.id AND t.deleted_at IS NULL AND t.status <> 'done' AND public.can_view_task(t.id))) END);
END $function$;

CREATE OR REPLACE FUNCTION public.email_outbox_defaults()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.priority := public.email_priority(NEW.template);
  -- An invitation to someone a meeting's audience includes (not an explicit invitee): bulk, waits first.
  IF NEW.template = 'notice' AND NEW.notification_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.notifications n
       WHERE n.id = NEW.notification_id AND n.kind = 'meeting_invited' AND n.payload ? 'audience') THEN
    NEW.priority := 3;
    NEW.payload := coalesce(NEW.payload, '{}'::jsonb) || jsonb_build_object('bulk', true);
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.claim_email_batch(p_max integer DEFAULT 20, p_max_priority integer DEFAULT 3)
 RETURNS TABLE(id uuid, template text, priority smallint, payload jsonb, attempts integer, user_id uuid, registration_id uuid, subscriber_id uuid, event_id uuid, notification_id uuid, to_email text, to_name text, skip_reason text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE _day_start timestamptz := ((now() AT TIME ZONE 'Europe/London')::date)::timestamp AT TIME ZONE 'Europe/London'; _room integer;
  _ann_room integer; _bulk_room integer;
  _o public.email_outbox; _email text; _name text; _skip text; _r public.event_registrations; _e public.events; _s public.subscribers;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('email_outbox_claim'));
  UPDATE public.email_outbox o SET status = 'pending', claimed_at = NULL WHERE o.status = 'sending' AND o.claimed_at < now() - interval '15 minutes';
  SELECT public.email_daily_limit() - count(*) INTO _room FROM public.email_outbox o
  WHERE (o.status = 'sent' AND o.sent_at >= _day_start) OR o.status = 'sending';
  -- Bulk rows (invitations to people an audience includes) only while more than email_bulk_reserve() are left today.
  _bulk_room := greatest(coalesce(_room, 0) - public.email_bulk_reserve(), 0);
  _room := least(greatest(_room, 0), greatest(coalesce(p_max, 20), 0), 100);
  IF _room = 0 THEN RETURN; END IF;
  SELECT greatest(public.email_announcement_daily_limit() - count(*), 0) INTO _ann_room FROM public.email_outbox o
  WHERE o.template = 'event_announcement' AND ((o.status = 'sent' AND o.sent_at >= _day_start) OR o.status = 'sending');
  FOR _o IN
    WITH ranked AS (
      SELECT o.id, o.template = 'event_announcement' AS ann, coalesce((o.payload->>'bulk')::boolean, false) AS bulk,
        row_number() OVER (PARTITION BY o.template = 'event_announcement', coalesce((o.payload->>'bulk')::boolean, false)
          ORDER BY o.priority, o.created_at, o.id) AS rn
      FROM public.email_outbox o
      WHERE o.status = 'pending' AND o.priority <= coalesce(p_max_priority, 3) AND coalesce(o.not_before, '-infinity') <= now()),
    picked AS (
      SELECT o.id FROM public.email_outbox o JOIN ranked k ON k.id = o.id
      WHERE (NOT k.ann OR k.rn <= _ann_room) AND (NOT k.bulk OR k.rn <= _bulk_room)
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
          OR coalesce(public.event_starts(_e) <= now(), true) OR NOT _e.reminders_enabled
          -- a two-day reminder still waiting on the day itself: the morning reminder replaces it
          OR (coalesce(_o.payload->>'when', 'two_days') = 'two_days'
            AND (public.event_starts(_e) AT TIME ZONE 'Europe/London')::date <= (now() AT TIME ZONE 'Europe/London')::date)) THEN 'not_due'
        WHEN _o.template = 'event_thank_you' AND (_r.status <> 'attended' OR NOT _e.thank_you_email_enabled) THEN 'not_due'
        WHEN _o.template = 'event_no_show' AND (_r.status <> 'no_show' OR NOT _e.no_show_email_enabled) THEN 'not_due'
        WHEN _o.template IN ('event_thank_you', 'event_no_show') AND (_e.deleted_at IS NOT NULL OR _e.status <> 'published')
          THEN 'event_closed'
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
END $function$;

REVOKE ALL ON FUNCTION public.meeting_rule_includes(public.meetings, uuid), public.meeting_rule_members(public.meetings),
  public.meeting_notice_people(public.meetings), public.meeting_rule_invite(public.meetings, public.meetings),
  public.email_bulk_reserve() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_meeting_audience_count(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_meeting_audience_count(uuid, text) TO authenticated;
