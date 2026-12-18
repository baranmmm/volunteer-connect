-- Meetings: no required audience, "Only me (private)" meetings, and guests from outside (Request 1, items 1–5).
--
-- 1. Audience. A branch meeting saved without one is stored as 'all' (All volunteers); nothing blocks saving any more.
--    Meetings saved before this change with a blank audience keep their meaning (Core team only, meeting_core_only)
--    until someone edits them; list_meetings_needing_audience now returns nothing (the banner goes away).
-- 2. 'private' (Only me): any scope, chosen by the meeting's creator. Seen only by the creator and the invitees; edited,
--    cancelled and deleted only by the creator. Managers, trustees and the NC of the scope do not see it (meeting page,
--    lists, calendar entry via can_view_event, files, carry-over, Recycle Bin) and cannot edit its calendar entry.
--    Its tasks (and groups) are seen only by the task's creator, its assignees and the meeting's creator; an assignee who
--    is not invited sees the task without the meeting ("From a team meeting"). "@all" groups are refused for its
--    decisions, and its items carry over only into private meetings.
-- 3. meeting_guests: people from outside (no account): name, optional organisation and email. No client access: read
--    through get_meeting (emails only for those who can edit the meeting), written inside create_meeting /
--    update_meeting (one transaction). Removed with the meeting (permanent delete).
-- 4. Guest emails through email_outbox (to_email only, rendered at send time by the app): an invitation when the box is
--    ticked, "Updated" only after a change of date, time or place, "Cancelled" when the meeting is cancelled or moved to
--    the Recycle Bin. Restoring or reopening does not invite again. Recurring copies get the guests without invitations.

-- ---------------------------------------------------------------------------------------------------------------
-- Audience values

ALTER TABLE public.meetings DROP CONSTRAINT meetings_audience_check;
ALTER TABLE public.meetings ADD CONSTRAINT meetings_audience_check CHECK (audience IN ('all', 'core', 'private'));
ALTER TABLE public.meetings DROP CONSTRAINT meetings_audience_scope;
ALTER TABLE public.meetings ADD CONSTRAINT meetings_audience_scope CHECK (scope = 'branch' OR audience IS NULL OR audience = 'private');

-- Core team only: 'core', or a branch meeting saved before audiences were required (blank). Private is not.
CREATE OR REPLACE FUNCTION public.meeting_core_only(_m public.meetings) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT _m.scope = 'branch' AND (_m.audience IS NULL OR _m.audience = 'core')
$$;

-- The private meeting a task, group or decision comes from.
CREATE FUNCTION public.work_private(_meeting uuid, _decision uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.meetings m
    WHERE m.id = coalesce(_meeting, (SELECT d.meeting_id FROM public.meeting_decisions d WHERE d.id = _decision))
      AND m.audience = 'private')
$$;

-- _uid created that private meeting.
CREATE FUNCTION public.work_private_owner(_meeting uuid, _decision uuid, _uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.meetings m
    WHERE m.id = coalesce(_meeting, (SELECT d.meeting_id FROM public.meeting_decisions d WHERE d.id = _decision))
      AND m.audience = 'private' AND m.created_by = _uid)
$$;

-- From someone else's private meeting (the Recycle Bin hides it from managers).
CREATE FUNCTION public.work_private_other(_meeting uuid, _decision uuid, _uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.work_private(_meeting, _decision) AND NOT public.work_private_owner(_meeting, _decision, _uid)
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Who sees and edits a meeting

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
          AND (NOT public.meeting_core_only(m) OR public.core_eligible(auth.uid(), m.branch_id)))) END)
$function$;

CREATE OR REPLACE FUNCTION public.can_edit_meeting(_meeting uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.is_active_person(auth.uid()) AND public.session_ok() AND (public.is_member(auth.uid()) OR public.is_nc())
    AND NOT public.is_trustee(auth.uid())
    AND EXISTS (SELECT 1 FROM public.meetings m WHERE m.id = _meeting AND m.deleted_at IS NULL AND CASE
      -- Only me (private): the creator only.
      WHEN m.audience = 'private' THEN m.created_by = auth.uid()
      ELSE (public.can_manage_event_scope(m.scope, m.branch_id, m.region_id)
        OR (m.created_by = auth.uid() AND (NOT public.meeting_core_only(m) OR public.core_eligible(auth.uid(), m.branch_id)))) END)
$function$;

-- A private meeting's calendar entry is not managed through the event screens by the scope's managers.
CREATE OR REPLACE FUNCTION public.can_manage_event(_event uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ SELECT NOT EXISTS(SELECT 1 FROM public.event_deletion_jobs WHERE event_id=_event) AND EXISTS(SELECT 1 FROM public.events e WHERE e.id=_event AND e.deleted_at IS NULL AND public.can_manage_event_scope(e.scope,e.branch_id,e.region_id)
  AND NOT EXISTS (SELECT 1 FROM public.meetings m WHERE m.event_id = e.id AND m.audience = 'private' AND m.created_by IS DISTINCT FROM auth.uid())) $function$;

-- Every meeting save. The audience: 'all' when a branch meeting is created or saved without one (a meeting saved
-- earlier with a blank audience keeps it until the audience is sent); 'private' only by the meeting's creator.
CREATE OR REPLACE FUNCTION public.meeting_fields(_m meetings, p jsonb)
 RETURNS meetings
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _was text := _m.audience; _existing boolean := _m.id IS NOT NULL;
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
  IF _m.audience IS NOT NULL AND _m.audience NOT IN ('all', 'core', 'private') THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF _m.audience = 'private' THEN
    -- Only me (private), in any scope: the creator's choice (on a new meeting the caller is the creator).
    IF _existing AND _was IS DISTINCT FROM 'private' AND _m.created_by IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Only the person who created this meeting can make it private';
    END IF;
  ELSIF _m.scope <> 'branch' THEN
    _m.audience := NULL;
  ELSE
    IF _m.audience IS NULL AND (NOT _existing OR p ? 'audience') THEN _m.audience := 'all'; END IF;
    IF _m.audience = 'core' AND NOT public.core_eligible(auth.uid(), _m.branch_id) THEN
      RAISE EXCEPTION 'Only the Core team can hold a Core team only meeting';
    END IF;
  END IF;
  RETURN _m;
END $function$;

-- The banner of meetings without an audience is gone: nothing needs choosing any more.
CREATE OR REPLACE FUNCTION public.list_meetings_needing_audience()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT '[]'::jsonb
$function$;

-- ---------------------------------------------------------------------------------------------------------------
-- Tasks of a private meeting: the task's creator, its assignees and the meeting's creator only

CREATE OR REPLACE FUNCTION public.work_source_open_to(_meeting uuid, _decision uuid, _branch uuid, _uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT (_meeting IS NULL AND _decision IS NULL) OR CASE
    -- A private meeting (and its decision) shows only to its creator and invitees.
    WHEN public.work_private(_meeting, _decision) THEN _uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.meetings m
      WHERE m.id = coalesce(_meeting, (SELECT d.meeting_id FROM public.meeting_decisions d WHERE d.id = _decision))
        AND (m.created_by = _uid OR EXISTS (SELECT 1 FROM public.meeting_invitees i WHERE i.meeting_id = m.id AND i.user_id = _uid)))
    ELSE NOT public.work_core_only(_meeting, _decision) OR public.core_eligible(_uid, _branch) END
$function$;

CREATE OR REPLACE FUNCTION public.can_view_task(_task uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.is_active_person(auth.uid()) AND public.session_ok() AND NOT public.is_follower(auth.uid())
    AND EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = _task AND t.deleted_at IS NULL AND CASE
      WHEN public.work_private(t.meeting_id, t.decision_id) THEN t.created_by = auth.uid()
        OR EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id AND a.user_id = auth.uid())
        OR public.work_private_owner(t.meeting_id, t.decision_id, auth.uid())
      ELSE (
      public.can_manage_event_scope(t.scope, t.branch_id, t.region_id)
      -- Directly assigned: always (without the meeting and decision when they are Core team only).
      OR EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id AND a.user_id = auth.uid())
      OR ((t.created_by = auth.uid() OR (t.scope = 'branch' AND public.is_branch_member(auth.uid(), t.branch_id)))
          AND public.work_source_open_to(t.meeting_id, t.decision_id, t.branch_id, auth.uid()))
      OR (t.scope = 'region' AND public.has_role(auth.uid(), 'branch_manager')
          AND EXISTS (SELECT 1 FROM public.branches b WHERE b.id = public.get_user_branch(auth.uid()) AND b.region_id = t.region_id))) END)
$function$;

CREATE OR REPLACE FUNCTION public.task_viewer(_task uuid, _uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.is_active_person(_uid) AND NOT public.is_follower(_uid)
    AND EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = _task AND t.deleted_at IS NULL AND CASE
      WHEN public.work_private(t.meeting_id, t.decision_id) THEN t.created_by = _uid
        OR EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id AND a.user_id = _uid)
        OR public.work_private_owner(t.meeting_id, t.decision_id, _uid)
      ELSE (
      EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id AND a.user_id = _uid)
      OR ((t.created_by = _uid OR (t.scope = 'branch' AND public.is_branch_member(_uid, t.branch_id)))
          AND public.work_source_open_to(t.meeting_id, t.decision_id, t.branch_id, _uid))
      OR (t.scope IN ('branch', 'region') AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.role = 'regional_director' AND r.region_id = t.region_id))
      OR (t.scope = 'region' AND public.has_role(_uid, 'branch_manager')
          AND EXISTS (SELECT 1 FROM public.branches b WHERE b.id = public.get_user_branch(_uid) AND b.region_id = t.region_id))
      OR (t.scope = 'national' AND public.has_role(_uid, 'national_coordinator'))) END)
$function$;

CREATE OR REPLACE FUNCTION public.task_visible_to(_task uuid, _uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.is_active_person(_uid) AND NOT public.is_follower(_uid)
    AND EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = _task AND t.deleted_at IS NULL AND CASE
      WHEN public.work_private(t.meeting_id, t.decision_id) THEN t.created_by = _uid
        OR EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id AND a.user_id = _uid)
        OR public.work_private_owner(t.meeting_id, t.decision_id, _uid)
      ELSE (
      t.created_by = _uid
      OR EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id AND a.user_id = _uid)
      OR (t.scope = 'branch' AND public.is_branch_member(_uid, t.branch_id))
      OR EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.role = 'regional_director' AND r.region_id = t.region_id)) END)
    -- An assignee whose role changed so that they could no longer be assigned here stops getting reminders.
    AND EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = _task AND CASE t.scope
      WHEN 'national' THEN public.has_any_role(_uid, ARRAY['regional_director', 'branch_manager', 'national_coordinator']::public.app_role[])
      ELSE public.in_work_scope('region', NULL, t.region_id, _uid) END)
$function$;

CREATE OR REPLACE FUNCTION public.can_view_task_group(_group uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.is_active_person(auth.uid()) AND public.session_ok() AND NOT public.is_follower(auth.uid())
    AND EXISTS (SELECT 1 FROM public.task_groups g WHERE g.id = _group AND CASE
      WHEN public.work_private(g.meeting_id, g.decision_id) THEN g.created_by = auth.uid()
        OR public.work_private_owner(g.meeting_id, g.decision_id, auth.uid())
        OR EXISTS (SELECT 1 FROM public.tasks t JOIN public.task_assignees a ON a.task_id = t.id
                   WHERE t.group_id = g.id AND t.deleted_at IS NULL AND a.user_id = auth.uid())
      ELSE (
      public.can_manage_event_scope('branch', g.branch_id, g.region_id)
      OR ((g.created_by = auth.uid() OR public.is_branch_member(auth.uid(), g.branch_id))
          AND public.work_source_open_to(g.meeting_id, g.decision_id, g.branch_id, auth.uid()))
      OR EXISTS (SELECT 1 FROM public.tasks t JOIN public.task_assignees a ON a.task_id = t.id
                 WHERE t.group_id = g.id AND t.deleted_at IS NULL AND a.user_id = auth.uid())) END)
$function$;

CREATE OR REPLACE FUNCTION public.can_edit_task(_task uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.is_active_person(auth.uid()) AND public.session_ok() AND (public.is_member(auth.uid()) OR public.is_nc())
    AND NOT public.is_trustee(auth.uid())
    AND EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = _task AND t.deleted_at IS NULL AND CASE
      WHEN public.work_private(t.meeting_id, t.decision_id) THEN t.created_by = auth.uid()
        OR public.work_private_owner(t.meeting_id, t.decision_id, auth.uid())
      ELSE (t.created_by = auth.uid() OR public.can_manage_event_scope(t.scope, t.branch_id, t.region_id)) END)
$function$;

CREATE OR REPLACE FUNCTION public.can_edit_task_group(_group uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.is_active_person(auth.uid()) AND public.session_ok() AND (public.is_member(auth.uid()) OR public.is_nc())
    AND NOT public.is_trustee(auth.uid())
    AND EXISTS (SELECT 1 FROM public.task_groups g WHERE g.id = _group AND CASE
      WHEN public.work_private(g.meeting_id, g.decision_id) THEN g.created_by = auth.uid()
        OR public.work_private_owner(g.meeting_id, g.decision_id, auth.uid())
      ELSE (g.created_by = auth.uid() OR public.can_manage_event_scope('branch', g.branch_id, g.region_id)) END)
$function$;

-- ---------------------------------------------------------------------------------------------------------------
-- Guests (no account)

CREATE TABLE public.meeting_guests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id uuid NOT NULL REFERENCES public.meetings(id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  organisation text CHECK (organisation IS NULL OR char_length(organisation) BETWEEN 1 AND 120),
  email text CHECK (email IS NULL OR (email = lower(btrim(email)) AND char_length(email) <= 254
    AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')),
  -- When the last invitation was queued (NULL: not invited, or told it was cancelled).
  invited_at timestamptz,
  -- What that guest was last told (an "Updated" email goes out only when these change).
  sent_starts_at timestamptz,
  sent_ends_at timestamptz,
  sent_place text,
  -- The calendar file's SEQUENCE (UID = the guest's id).
  ics_sequence integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX meeting_guests_meeting_idx ON public.meeting_guests (meeting_id, position);
-- No client access: read through get_meeting, written by create_meeting / update_meeting, emailed by server code.
ALTER TABLE public.meeting_guests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meeting_guests FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.meeting_guests TO service_role;
CREATE POLICY meeting_guests_service ON public.meeting_guests FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE INDEX email_outbox_meeting_guest_idx ON public.email_outbox ((payload->>'guest_id'))
  WHERE template IN ('meeting_guest_invite', 'meeting_guest_cancelled');

-- The place a guest was told about (type, location, link).
CREATE FUNCTION public.meeting_guest_place(_m public.meetings) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT _m.location_type || '|' || coalesce(_m.location, '') || '|' || coalesce(_m.online_url, '')
$$;

-- Queue an email to a guest: 'invite', 'update' or 'cancel'. An email still waiting for that guest is replaced: an
-- invitation never sent stays a first invitation ("Updated" only once one has gone), and a cancellation is not sent at
-- all when the invitation never went.
CREATE FUNCTION public.meeting_guest_enqueue(_g public.meeting_guests, _kind text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _m public.meetings; _first_unsent boolean; _updated boolean; _seq integer;
BEGIN
  IF _g.email IS NULL OR _kind NOT IN ('invite', 'update', 'cancel') THEN RETURN; END IF;
  WITH d AS (
    DELETE FROM public.email_outbox o
    WHERE o.status = 'pending' AND o.template IN ('meeting_guest_invite', 'meeting_guest_cancelled')
      AND o.payload->>'guest_id' = _g.id::text
    RETURNING o.template, o.payload)
  SELECT coalesce(bool_or(d.template = 'meeting_guest_invite' AND coalesce(d.payload->>'updated', '') <> 'true'), false)
  INTO _first_unsent FROM d;
  SELECT * INTO _m FROM public.meetings WHERE id = _g.meeting_id;
  IF _kind = 'cancel' THEN
    UPDATE public.meeting_guests SET invited_at = NULL, sent_starts_at = NULL, sent_ends_at = NULL, sent_place = NULL,
      ics_sequence = ics_sequence + CASE WHEN _first_unsent THEN 0 ELSE 1 END
    WHERE id = _g.id RETURNING ics_sequence INTO _seq;
    IF _first_unsent THEN RETURN; END IF;
    -- Rendered from this snapshot: the meeting may be gone by the time it is sent.
    INSERT INTO public.email_outbox (to_email, template, payload)
    VALUES (_g.email, 'meeting_guest_cancelled', jsonb_build_object('guest_id', _g.id, 'meeting_id', _m.id, 'name', _g.name,
      'title', _m.title, 'starts_at', _m.starts_at, 'ends_at', _m.ends_at, 'scope', _m.scope,
      'branch', (SELECT name FROM public.branches WHERE id = _m.branch_id),
      'region', (SELECT name FROM public.regions WHERE id = _m.region_id), 'sequence', _seq));
    RETURN;
  END IF;
  _updated := _kind = 'update' AND NOT _first_unsent;
  UPDATE public.meeting_guests SET invited_at = CASE WHEN _kind = 'invite' OR invited_at IS NULL THEN now() ELSE invited_at END,
    sent_starts_at = _m.starts_at, sent_ends_at = _m.ends_at, sent_place = public.meeting_guest_place(_m),
    ics_sequence = ics_sequence + CASE WHEN _updated THEN 1 ELSE 0 END
  WHERE id = _g.id;
  -- Rendered when sent from the guest and the meeting (skipped if either is gone or the meeting is cancelled).
  INSERT INTO public.email_outbox (to_email, template, payload)
  VALUES (_g.email, 'meeting_guest_invite', jsonb_build_object('guest_id', _g.id, 'meeting_id', _m.id, 'updated', _updated));
END $$;

-- After a save: an "Updated" email to each invited guest whose date, time or place has changed since they were told.
CREATE FUNCTION public.meeting_guests_sync(_meeting uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _m public.meetings; _g public.meeting_guests;
BEGIN
  SELECT * INTO _m FROM public.meetings WHERE id = _meeting;
  IF NOT FOUND OR _m.status = 'cancelled' OR _m.deleted_at IS NOT NULL THEN RETURN; END IF;
  FOR _g IN SELECT * FROM public.meeting_guests g WHERE g.meeting_id = _meeting AND g.invited_at IS NOT NULL AND g.email IS NOT NULL
      AND (g.sent_starts_at, g.sent_ends_at, g.sent_place) IS DISTINCT FROM (_m.starts_at, _m.ends_at, public.meeting_guest_place(_m))
      ORDER BY g.position, g.id FOR UPDATE LOOP
    PERFORM public.meeting_guest_enqueue(_g, 'update');
  END LOOP;
END $$;

-- Cancelled or moved to the Recycle Bin: a "Cancelled" email to each invited guest; they count as not invited after.
CREATE FUNCTION public.meeting_guests_cancel(_meeting uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _g public.meeting_guests;
BEGIN
  FOR _g IN SELECT * FROM public.meeting_guests g WHERE g.meeting_id = _meeting AND g.invited_at IS NOT NULL
      ORDER BY g.position, g.id FOR UPDATE LOOP
    PERFORM public.meeting_guest_enqueue(_g, 'cancel');
  END LOOP;
END $$;

-- The meeting form's guest list (replaces the list): [{id?, name, organisation?, email?, send_invite?}]. Guests not in
-- the list are removed (with any email still waiting for them); a changed email address counts as not invited yet.
-- send_invite queues an invitation for a guest with an email who has not been invited (not for a cancelled meeting).
CREATE FUNCTION public.meeting_set_guests(_m public.meetings, _list jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _x jsonb; _i bigint; _id uuid; _name text; _org text; _email text; _g public.meeting_guests; _status text; _deleted timestamptz;
BEGIN
  IF _list IS NULL OR jsonb_typeof(_list) = 'null' THEN _list := '[]'::jsonb; END IF;
  IF jsonb_typeof(_list) <> 'array' THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF jsonb_array_length(_list) > 100 THEN RAISE EXCEPTION 'Too many guests'; END IF;
  SELECT status, deleted_at INTO _status, _deleted FROM public.meetings WHERE id = _m.id;
  WITH gone AS (
    DELETE FROM public.meeting_guests g WHERE g.meeting_id = _m.id
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(_list) x WHERE x->>'id' = g.id::text)
    RETURNING g.id)
  DELETE FROM public.email_outbox o WHERE o.status = 'pending' AND o.template IN ('meeting_guest_invite', 'meeting_guest_cancelled')
    AND o.payload->>'guest_id' IN (SELECT id::text FROM gone);
  FOR _x, _i IN SELECT e.value, e.ordinality FROM jsonb_array_elements(_list) WITH ORDINALITY e LOOP
    IF jsonb_typeof(_x) <> 'object' THEN RAISE EXCEPTION 'Not allowed'; END IF;
    _name := btrim(coalesce(_x->>'name', ''));
    _org := nullif(btrim(coalesce(_x->>'organisation', '')), '');
    _email := nullif(lower(btrim(coalesce(_x->>'email', ''))), '');
    IF char_length(_name) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'Guest name is required'; END IF;
    IF char_length(coalesce(_org, '')) > 120 THEN RAISE EXCEPTION 'Guest organisation is too long'; END IF;
    IF _email IS NOT NULL AND (char_length(_email) > 254 OR _email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') THEN
      RAISE EXCEPTION 'Guest email is not valid';
    END IF;
    _id := CASE WHEN coalesce(_x->>'id', '') ~ '^[0-9a-fA-F-]{36}$' THEN (_x->>'id')::uuid END;
    SELECT * INTO _g FROM public.meeting_guests WHERE id = _id AND meeting_id = _m.id FOR UPDATE;
    IF FOUND THEN
      IF _email IS DISTINCT FROM _g.email THEN
        DELETE FROM public.email_outbox o WHERE o.status = 'pending' AND o.template IN ('meeting_guest_invite', 'meeting_guest_cancelled')
          AND o.payload->>'guest_id' = _g.id::text;
        UPDATE public.meeting_guests SET name = _name, organisation = _org, email = _email, position = _i::integer,
          invited_at = NULL, sent_starts_at = NULL, sent_ends_at = NULL, sent_place = NULL, ics_sequence = ics_sequence + 1
        WHERE id = _g.id RETURNING * INTO _g;
      ELSE
        UPDATE public.meeting_guests SET name = _name, organisation = _org, position = _i::integer WHERE id = _g.id RETURNING * INTO _g;
      END IF;
    ELSE
      INSERT INTO public.meeting_guests (meeting_id, position, name, organisation, email, created_by)
      VALUES (_m.id, _i::integer, _name, _org, _email, auth.uid()) RETURNING * INTO _g;
    END IF;
    IF coalesce(_x->>'send_invite', '') = 'true' AND _g.email IS NOT NULL AND _g.invited_at IS NULL
       AND _status IS DISTINCT FROM 'cancelled' AND _deleted IS NULL THEN
      PERFORM public.meeting_guest_enqueue(_g, 'invite');
    END IF;
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.work_private(uuid, uuid), public.work_private_owner(uuid, uuid, uuid),
  public.work_private_other(uuid, uuid, uuid), public.meeting_guest_place(public.meetings),
  public.meeting_guest_enqueue(public.meeting_guests, text), public.meeting_guests_sync(uuid), public.meeting_guests_cancel(uuid),
  public.meeting_set_guests(public.meetings, jsonb) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Redefined from their latest versions (the changes are marked in the comments)

-- Switching to Core team only checks the invitees only when the meeting was not already Core team only (a blank audience is).
CREATE OR REPLACE FUNCTION public.meeting_core_switch_check(_old meetings, _m meetings)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF _m.audience = 'core' AND NOT public.meeting_core_only(_old) AND EXISTS (
      SELECT 1 FROM public.meeting_invitees i WHERE i.meeting_id = _m.id AND NOT public.core_eligible(i.user_id, _m.branch_id)) THEN
    RAISE EXCEPTION 'Some invitees are not in the Core team';
  END IF;
END $function$;

-- New meetings (create_meeting, approve_meeting_request): guests saved in the same transaction.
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
  RETURN _m.id;
END $function$;

-- Recurring meetings copy the audience (as before), the invitees and the guests.
CREATE OR REPLACE FUNCTION public.create_meeting(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    -- Guests are copied without an invitation (the box is unticked on every copy).
    INSERT INTO public.meeting_guests (meeting_id, position, name, organisation, email, created_by)
    SELECT _occ, position, name, organisation, email, auth.uid() FROM public.meeting_guests WHERE meeting_id = _id;
    PERFORM public.meeting_add_agenda(_occ, _agenda, true);
  END LOOP;
  RETURN _id;
END $function$;

-- Editing a meeting: guests saved with it; invited guests get an "Updated" email when the date, time or place changed.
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
  IF p ? 'guests' THEN PERFORM public.meeting_set_guests(_m, p->'guests'); END IF;
  PERFORM public.meeting_core_switch_check(_old, _m);
  IF (_m.starts_at, _m.ends_at, _m.location_type, coalesce(_m.location, ''), coalesce(_m.online_url, ''))
     IS DISTINCT FROM (_old.starts_at, _old.ends_at, _old.location_type, coalesce(_old.location, ''), coalesce(_old.online_url, '')) THEN
    _payload := jsonb_build_object('starts_at', _m.starts_at) || public.meeting_place_added(_old, _m);
    FOR _u IN SELECT user_id FROM public.meeting_invitees WHERE meeting_id = p_id AND NOT (user_id = ANY (_new))
        AND public.meeting_open_to(p_id, user_id) LOOP
      PERFORM public.notify(_u, 'meeting_changed', 'meeting', p_id, _m.title, '/meetings/' || p_id, _payload);
    END LOOP;
  END IF;
  PERFORM public.meeting_guests_sync(p_id);
  RETURN p_id;
END $function$;

-- Series edits (the other occurrences): the guest list is not changed, but invited guests hear about a new date, time or place.
CREATE OR REPLACE FUNCTION public.meeting_apply_quiet(_old meetings, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  PERFORM public.meeting_guests_sync(_old.id);
END $function$;

-- Calendar edits of a meeting's entry: guests are told about a cancellation or a new date, time or place.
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
    PERFORM public.meeting_guests_cancel(_m.id);
  ELSIF ROW(NEW.start_at, NEW.end_at, NEW.location_type, coalesce(btrim(NEW.location), ''), coalesce(NEW.online_url, ''))
     IS DISTINCT FROM ROW(_m.starts_at, _m.ends_at, _m.location_type, coalesce(_m.location, ''), coalesce(_m.online_url, '')) THEN
    SELECT * INTO _n FROM public.meetings WHERE id = _m.id;
    _payload := jsonb_build_object('starts_at', NEW.start_at) || public.meeting_place_added(_m, _n);
    FOR _u IN SELECT user_id FROM public.meeting_invitees WHERE meeting_id = _m.id AND public.meeting_open_to(_m.id, user_id) LOOP
      PERFORM public.notify(_u, 'meeting_changed', 'meeting', _m.id, NEW.title, '/meetings/' || _m.id, _payload);
    END LOOP;
    PERFORM public.meeting_guests_sync(_m.id);
  END IF;
  RETURN NULL;
END $function$;

-- Cancelling: invited guests get a "Cancelled" email (reopening does not invite them again).
CREATE OR REPLACE FUNCTION public.set_meeting_status(p_id uuid, p_status text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    PERFORM public.meeting_guests_cancel(p_id);
  END IF;
  RETURN p_status;
END $function$;

-- Deleting (to the Recycle Bin): invited guests get a "Cancelled" email.
CREATE OR REPLACE FUNCTION public.delete_meeting(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _m public.meetings;
BEGIN
  PERFORM public.require_privacy_accepted();
  PERFORM public.work_actor();
  _m := public.meeting_locked(p_id);
  IF NOT public.can_edit_meeting(p_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  UPDATE public.meetings SET deleted_at = now(), deleted_by = auth.uid() WHERE id = p_id;
  -- Moving to the Recycle Bin counts as cancelled for guests; restoring does not invite them again.
  PERFORM public.meeting_guests_cancel(p_id);
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
  VALUES (auth.uid(), 'meeting', p_id, 'delete', _m.branch_id, _m.region_id);
END $function$;

-- The meeting page: its guests.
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

-- "@all" groups: refused for a private meeting's decisions.
CREATE OR REPLACE FUNCTION public.create_task_group(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  -- A private meeting's tasks stay with its creator and the people they assign: never a whole-branch group.
  IF _decision.id IS NOT NULL AND public.work_private(_decision.meeting_id, _decision.id) THEN
    RAISE EXCEPTION 'Tasks from a private meeting cannot be assigned to a group';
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
END $function$;

-- Carry-over: a private meeting's items are offered only to private meetings.
CREATE OR REPLACE FUNCTION public.carry_over_candidates(p_scope text, p_branch uuid, p_region uuid, p_target uuid)
 RETURNS TABLE(item_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH RECURSIVE live AS (
    -- Items of meetings of this place that are not deleted (copies in deleted meetings do not count).
    SELECT a.id, a.carried_from, a.meeting_id, a.resolved, a.created_at, m.starts_at AS m_starts
    FROM public.meeting_agenda_items a JOIN public.meetings m ON m.id = a.meeting_id
    WHERE m.deleted_at IS NULL AND m.scope = p_scope AND m.branch_id IS NOT DISTINCT FROM p_branch
      AND m.region_id IS NOT DISTINCT FROM p_region
  ),
  up AS (
    SELECT l.id, l.id AS root, l.carried_from AS next, 0 AS depth FROM live l
    UNION ALL
    SELECT up.id, a.id, a.carried_from, up.depth + 1
    FROM up JOIN public.meeting_agenda_items a ON a.id = up.next WHERE up.depth < 200
  ),
  rooted AS (
    SELECT DISTINCT ON (up.id) up.id, up.root FROM up ORDER BY up.id, up.depth DESC
  ),
  latest AS (
    -- Per tree, the most recently created item that has no copy of its own (the leaf of a chain).
    SELECT DISTINCT ON (r.root) r.root, l.id, l.meeting_id, l.resolved
    FROM live l JOIN rooted r ON r.id = l.id
    WHERE NOT EXISTS (SELECT 1 FROM live c WHERE c.carried_from = l.id)
    ORDER BY r.root, l.created_at DESC, m_starts DESC, l.id DESC
  )
  SELECT x.id FROM latest x
  WHERE NOT x.resolved AND x.meeting_id IS DISTINCT FROM p_target
    AND NOT EXISTS (SELECT 1 FROM live t JOIN rooted r ON r.id = t.id WHERE t.meeting_id = p_target AND r.root = x.root)
    AND public.can_edit_meeting(x.meeting_id)
    -- A private meeting's items only into another private meeting (or, before a new meeting exists, offered and checked
    -- again by carry_over_agenda).
    AND (p_target IS NULL OR NOT EXISTS (SELECT 1 FROM public.meetings sm WHERE sm.id = x.meeting_id AND sm.audience = 'private')
      OR EXISTS (SELECT 1 FROM public.meetings tm WHERE tm.id = p_target AND tm.audience = 'private'))
$function$;

-- Carry-over lists say which source meetings are private.
CREATE OR REPLACE FUNCTION public.carry_over_json(p_scope text, p_branch uuid, p_region uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH c AS (SELECT item_id FROM public.carry_over_candidates(p_scope, p_branch, p_region, p_target))
  SELECT coalesce(jsonb_agg(jsonb_build_object('meeting_id', m.id, 'meeting_title', m.title, 'starts_at', m.starts_at,
      'core_only', m.core_only, 'private', m.private, 'items', m.items) ORDER BY m.starts_at DESC, m.id), '[]'::jsonb)
  FROM (SELECT m.id, m.title, m.starts_at, public.meeting_core_only(m) AS core_only, m.audience = 'private' AS private,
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
$function$;

-- Carry-over: refused from a private meeting into a meeting that is not private.
CREATE OR REPLACE FUNCTION public.carry_over_agenda(p_meeting uuid, p jsonb, p_open_to_all boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    -- A private meeting's items and decisions stay private: only into another private meeting.
    IF _src.audience = 'private' AND _target.audience IS DISTINCT FROM 'private' THEN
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
END $function$;

-- Recycle Bin: private meetings, their files and their tasks are listed only to the meeting's creator.
CREATE OR REPLACE FUNCTION public.list_recycle_bin(_type text DEFAULT 'all'::text, _search text DEFAULT ''::text, _offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, type text, title text, role text, branch text, region text, deleted_by_name text, deleted_at timestamp with time zone, days_left integer, can_restore boolean, self_requested boolean, event_count integer, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT (public.is_nc() OR EXISTS (SELECT 1 FROM profiles p JOIN user_roles r ON r.user_id = p.id WHERE p.id = auth.uid() AND p.status = 'active'
      AND p.deleted_at IS NULL AND r.role IN ('branch_manager', 'regional_director'))) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF _type NOT IN ('all', 'event', 'user', 'series', 'event_request', 'volunteer_application', 'branch', 'region', 'task', 'meeting',
    'task_file', 'meeting_file', 'contact_message') THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN QUERY WITH items AS (
    SELECT e.id, 'event'::text AS type, e.title, NULL::text AS role, b.name AS branch, r.name AS region, p.full_name AS deleted_by_name, e.deleted_at,
      greatest(0, ceil(extract(epoch FROM (e.deleted_at + interval '30 days' - now())) / 86400))::integer AS days_left,
      public.can_restore_event(e.id) AS can_restore, false AS self_requested, NULL::integer AS event_count
    FROM events e LEFT JOIN regions r ON r.id = e.region_id LEFT JOIN branches b ON b.id = e.branch_id LEFT JOIN profiles p ON p.id = e.deleted_by
    WHERE e.deleted_at IS NOT NULL AND NOT e.series_template AND NOT e.deleted_with_series AND public.can_manage_recycle_scope(auth.uid(), e.branch_id, e.region_id)
    UNION ALL
    SELECT s.id, 'series', s.title, NULL, b.name, r.name, p.full_name, s.deleted_at,
      greatest(0, ceil(extract(epoch FROM (s.deleted_at + interval '30 days' - now())) / 86400))::integer,
      s.deleted_at > now() - interval '30 days' AND NOT EXISTS (SELECT 1 FROM event_deletion_jobs j JOIN events x ON x.id = j.event_id
        WHERE (x.series_id = s.id OR x.id = s.media_event_id) AND j.operation NOT IN ('archive', 'restore')),
      false, (SELECT count(*) FROM events x WHERE x.series_id = s.id AND x.deleted_with_series)::integer
    FROM event_series s LEFT JOIN regions r ON r.id = s.region_id LEFT JOIN branches b ON b.id = s.branch_id LEFT JOIN profiles p ON p.id = s.deleted_by
    WHERE s.deleted_at IS NOT NULL AND public.can_manage_recycle_scope(auth.uid(), s.branch_id, s.region_id)
    UNION ALL
    SELECT u.id, 'user', u.full_name, (SELECT ur.role::text FROM user_roles ur WHERE ur.user_id = u.id ORDER BY CASE ur.role WHEN 'branch_manager' THEN 0 ELSE 1 END LIMIT 1), b.name, r.name, p.full_name, u.deleted_at,
      greatest(0, ceil(extract(epoch FROM (u.deleted_at + interval '30 days' - now())) / 86400))::integer,
      NOT st.self_requested AND st.operation IN ('deleted', 'restore') AND u.deleted_at > now() - interval '30 days', st.self_requested, NULL::integer
    FROM profiles u JOIN user_deletion_state st ON st.target_id = u.id JOIN branches b ON b.id = u.branch_id JOIN regions r ON r.id = b.region_id LEFT JOIN profiles p ON p.id = u.deleted_by
    WHERE u.deleted_at IS NOT NULL AND public.can_manage_deleted_user(auth.uid(), u.id)
    UNION ALL
    SELECT q.id, 'event_request', q.title, NULL, b.name, r.name, p.full_name, q.deleted_at,
      greatest(0, ceil(extract(epoch FROM (q.deleted_at + interval '30 days' - now())) / 86400))::integer,
      q.deleted_at > now() - interval '30 days', false, NULL::integer
    FROM event_requests q JOIN regions r ON r.id = q.region_id LEFT JOIN branches b ON b.id = q.branch_id LEFT JOIN profiles p ON p.id = q.deleted_by
    WHERE q.deleted_at IS NOT NULL AND public.can_manage_recycle_scope(auth.uid(), q.branch_id, q.region_id)
    UNION ALL
    SELECT a.id, 'volunteer_application', coalesce(nullif(ap.full_name, ''), 'Former member'), NULL, b.name, r.name, p.full_name, a.deleted_at,
      greatest(0, ceil(extract(epoch FROM (a.deleted_at + interval '30 days' - now())) / 86400))::integer,
      a.deleted_at > now() - interval '30 days', false, NULL::integer
    FROM volunteer_applications a JOIN branches b ON b.id = a.branch_id JOIN regions r ON r.id = b.region_id
      LEFT JOIN profiles ap ON ap.id = a.user_id AND ap.deleted_at IS NULL LEFT JOIN profiles p ON p.id = a.deleted_by
    WHERE a.deleted_at IS NOT NULL AND public.can_review_volunteer_application(a.branch_id)
    UNION ALL
    SELECT b.id, 'branch', b.name, NULL, b.name, r.name, p.full_name, b.deleted_at,
      greatest(0, ceil(extract(epoch FROM (b.deleted_at + interval '30 days' - now())) / 86400))::integer,
      b.deleted_at > now() - interval '30 days' AND r.deleted_at IS NULL, false, NULL::integer
    FROM branches b JOIN regions r ON r.id = b.region_id LEFT JOIN profiles p ON p.id = b.deleted_by
    WHERE b.deleted_at IS NOT NULL AND NOT b.deleted_with_region AND public.is_nc()
    UNION ALL
    SELECT r.id, 'region', r.name, NULL, NULL, r.name, p.full_name, r.deleted_at,
      greatest(0, ceil(extract(epoch FROM (r.deleted_at + interval '30 days' - now())) / 86400))::integer,
      r.deleted_at > now() - interval '30 days', false, (SELECT count(*) FROM branches x WHERE x.region_id = r.id AND x.deleted_with_region)::integer
    FROM regions r LEFT JOIN profiles p ON p.id = r.deleted_by
    WHERE r.deleted_at IS NOT NULL AND public.is_nc()
    UNION ALL
    SELECT t.id, 'task', t.title, NULL, b.name, r.name, p.full_name, t.deleted_at,
      greatest(0, ceil(extract(epoch FROM (t.deleted_at + interval '30 days' - now())) / 86400))::integer,
      t.deleted_at > now() - interval '30 days' AND t.purge_requested_at IS NULL, false, NULL::integer
    FROM tasks t LEFT JOIN regions r ON r.id = t.region_id LEFT JOIN branches b ON b.id = t.branch_id LEFT JOIN profiles p ON p.id = t.deleted_by
    WHERE t.deleted_at IS NOT NULL AND public.can_manage_recycle_scope(auth.uid(), t.branch_id, t.region_id)
      AND NOT public.work_private_other(t.meeting_id, t.decision_id, auth.uid())
    UNION ALL
    SELECT m.id, 'meeting', m.title, NULL, b.name, r.name, p.full_name, m.deleted_at,
      greatest(0, ceil(extract(epoch FROM (m.deleted_at + interval '30 days' - now())) / 86400))::integer,
      m.deleted_at > now() - interval '30 days' AND m.purge_requested_at IS NULL, false, NULL::integer
    FROM meetings m LEFT JOIN regions r ON r.id = m.region_id LEFT JOIN branches b ON b.id = m.branch_id LEFT JOIN profiles p ON p.id = m.deleted_by
    WHERE m.deleted_at IS NOT NULL AND public.can_manage_recycle_scope(auth.uid(), m.branch_id, m.region_id)
      AND NOT public.work_private_other(m.id, NULL, auth.uid())
    UNION ALL
    SELECT f.id, 'task_file', f.original_name || ' · ' || t.title, NULL, b.name, r.name, p.full_name, f.deleted_at,
      greatest(0, ceil(extract(epoch FROM (f.deleted_at + interval '30 days' - now())) / 86400))::integer,
      f.deleted_at > now() - interval '30 days' AND f.purge_requested_at IS NULL, false, NULL::integer
    FROM task_files f JOIN tasks t ON t.id = f.task_id LEFT JOIN regions r ON r.id = t.region_id LEFT JOIN branches b ON b.id = t.branch_id
      LEFT JOIN profiles p ON p.id = f.deleted_by
    WHERE f.deleted_at IS NOT NULL AND t.deleted_at IS NULL AND public.can_manage_recycle_scope(auth.uid(), t.branch_id, t.region_id)
      AND NOT public.work_private_other(t.meeting_id, t.decision_id, auth.uid())
    UNION ALL
    SELECT f.id, 'meeting_file', f.original_name || ' · ' || m.title, NULL, b.name, r.name, p.full_name, f.deleted_at,
      greatest(0, ceil(extract(epoch FROM (f.deleted_at + interval '30 days' - now())) / 86400))::integer,
      f.deleted_at > now() - interval '30 days' AND f.purge_requested_at IS NULL, false, NULL::integer
    FROM meeting_files f JOIN meetings m ON m.id = f.meeting_id LEFT JOIN regions r ON r.id = m.region_id LEFT JOIN branches b ON b.id = m.branch_id
      LEFT JOIN profiles p ON p.id = f.deleted_by
    WHERE f.deleted_at IS NOT NULL AND m.deleted_at IS NULL AND public.can_manage_recycle_scope(auth.uid(), m.branch_id, m.region_id)
      AND NOT public.work_private_other(m.id, NULL, auth.uid())
    UNION ALL
    SELECT c.id, 'contact_message', c.subject, NULL, b.name, r.name, p.full_name, c.deleted_at,
      greatest(0, ceil(extract(epoch FROM (c.deleted_at + interval '30 days' - now())) / 86400))::integer,
      c.deleted_at > now() - interval '30 days', false, NULL::integer
    FROM contact_messages c JOIN branches b ON b.id = c.branch_id JOIN regions r ON r.id = b.region_id LEFT JOIN profiles p ON p.id = c.deleted_by
    WHERE c.deleted_at IS NOT NULL AND public.is_contact_manager(c)
  ) SELECT i.id, i.type, i.title, i.role, i.branch, i.region, i.deleted_by_name, i.deleted_at, i.days_left, i.can_restore, i.self_requested, i.event_count, count(*) OVER ()
    FROM items i
    WHERE (_type = 'all' OR i.type = _type OR (_type = 'event' AND i.type = 'series')
        OR (_type = 'task' AND i.type = 'task_file') OR (_type = 'meeting' AND i.type = 'meeting_file'))
      AND (coalesce(_search, '') = '' OR position(lower(left(_search, 200)) IN lower(i.title)) > 0)
    ORDER BY i.deleted_at DESC, i.id LIMIT 50 OFFSET greatest(0, least(_offset, 1000000));
END $function$;

-- Recycle Bin restore: not for someone else's private meeting or its tasks.
CREATE OR REPLACE FUNCTION public.restore_work_item(_type text, _id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _branch uuid; _region uuid; _deleted timestamptz; _purging timestamptz; _hidden boolean;
BEGIN
  IF _type = 'task' THEN
    SELECT branch_id, region_id, deleted_at, purge_requested_at, public.work_private_other(meeting_id, decision_id, auth.uid())
      INTO _branch, _region, _deleted, _purging, _hidden FROM public.tasks WHERE id = _id FOR UPDATE;
  ELSE
    SELECT branch_id, region_id, deleted_at, purge_requested_at, public.work_private_other(id, NULL, auth.uid())
      INTO _branch, _region, _deleted, _purging, _hidden FROM public.meetings WHERE id = _id FOR UPDATE;
  END IF;
  IF NOT FOUND OR _deleted IS NULL OR _deleted <= now() - interval '30 days' OR _purging IS NOT NULL
    OR NOT public.can_manage_recycle_scope(auth.uid(), _branch, _region) OR _hidden THEN
    RAISE EXCEPTION 'Item cannot be restored';
  END IF;
  IF _type = 'task' THEN UPDATE public.tasks SET deleted_at = NULL, deleted_by = NULL WHERE id = _id;
  ELSE UPDATE public.meetings SET deleted_at = NULL, deleted_by = NULL WHERE id = _id; END IF;
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id) VALUES (auth.uid(), _type, _id, 'restore', _branch, _region);
  RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', false);
END $function$;

-- Recycle Bin permanent delete: not for someone else's private meeting or its tasks.
CREATE OR REPLACE FUNCTION public.purge_work_item(_type text, _id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _branch uuid; _region uuid; _deleted timestamptz; _paths jsonb; _hidden boolean;
BEGIN
  IF _type = 'task' THEN
    SELECT branch_id, region_id, deleted_at, public.work_private_other(meeting_id, decision_id, auth.uid())
      INTO _branch, _region, _deleted, _hidden FROM public.tasks WHERE id = _id FOR UPDATE;
  ELSE
    SELECT branch_id, region_id, deleted_at, public.work_private_other(id, NULL, auth.uid())
      INTO _branch, _region, _deleted, _hidden FROM public.meetings WHERE id = _id FOR UPDATE;
  END IF;
  IF NOT FOUND OR _deleted IS NULL OR NOT public.can_manage_recycle_scope(auth.uid(), _branch, _region) OR _hidden THEN RAISE EXCEPTION 'Not allowed'; END IF;
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id) VALUES (auth.uid(), _type, _id, 'permanent_delete', _branch, _region);
  IF _type = 'task' THEN
    SELECT coalesce(jsonb_agg(o.name ORDER BY o.name), '[]'::jsonb) INTO _paths FROM storage.objects o
      WHERE o.bucket_id = 'task-files' AND o.name LIKE _id::text || '/%';
    IF _paths <> '[]'::jsonb THEN
      UPDATE public.tasks SET purge_requested_at = now() WHERE id = _id;
      RETURN jsonb_build_object('paths', _paths, 'deleted', false, 'bucket', 'task-files');
    END IF;
    DELETE FROM public.tasks WHERE id = _id;
    RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', true);
  END IF;
  SELECT coalesce(jsonb_agg(o.name ORDER BY o.name), '[]'::jsonb) INTO _paths FROM storage.objects o
    WHERE o.bucket_id = 'meeting-files' AND o.name LIKE _id::text || '/%';
  IF _paths <> '[]'::jsonb THEN
    UPDATE public.meetings SET purge_requested_at = now() WHERE id = _id;
    RETURN jsonb_build_object('paths', _paths, 'deleted', false, 'bucket', 'meeting-files');
  END IF;
  DELETE FROM public.meetings WHERE id = _id;
  RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', true);
END $function$;

-- Recycle Bin file restore: not for someone else's private meeting or its tasks.
CREATE OR REPLACE FUNCTION public.restore_work_file(_type text, _id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _deleted timestamptz; _purging timestamptz; _parent_deleted timestamptz; _branch uuid; _region uuid; _ok boolean; _hidden boolean;
BEGIN
  IF _type = 'task_file' THEN
    SELECT f.deleted_at, f.purge_requested_at, t.deleted_at, t.branch_id, t.region_id, public.work_private_other(t.meeting_id, t.decision_id, auth.uid())
      INTO _deleted, _purging, _parent_deleted, _branch, _region, _hidden
      FROM public.task_files f JOIN public.tasks t ON t.id = f.task_id WHERE f.id = _id FOR UPDATE OF f;
    _ok := FOUND;
  ELSIF _type = 'meeting_file' THEN
    SELECT f.deleted_at, f.purge_requested_at, m.deleted_at, m.branch_id, m.region_id, public.work_private_other(m.id, NULL, auth.uid())
      INTO _deleted, _purging, _parent_deleted, _branch, _region, _hidden
      FROM public.meeting_files f JOIN public.meetings m ON m.id = f.meeting_id WHERE f.id = _id FOR UPDATE OF f;
    _ok := FOUND;
  ELSE RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT _ok OR _deleted IS NULL OR _deleted <= now() - interval '30 days' OR _purging IS NOT NULL OR _parent_deleted IS NOT NULL
    OR NOT public.can_manage_recycle_scope(auth.uid(), _branch, _region) OR _hidden THEN
    RAISE EXCEPTION 'Item cannot be restored';
  END IF;
  IF _type = 'task_file' THEN UPDATE public.task_files SET deleted_at = NULL, deleted_by = NULL WHERE id = _id;
  ELSE UPDATE public.meeting_files SET deleted_at = NULL, deleted_by = NULL WHERE id = _id; END IF;
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
  VALUES (auth.uid(), _type, _id, 'restore', _branch, _region);
  RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', false);
END $function$;

-- Recycle Bin file permanent delete: not for someone else's private meeting or its tasks.
CREATE OR REPLACE FUNCTION public.purge_work_file_item(_type text, _id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _deleted timestamptz; _path text; _branch uuid; _region uuid; _ok boolean; _bucket text; _hidden boolean;
BEGIN
  IF _type = 'task_file' THEN
    SELECT f.deleted_at, f.storage_path, t.branch_id, t.region_id, public.work_private_other(t.meeting_id, t.decision_id, auth.uid())
      INTO _deleted, _path, _branch, _region, _hidden
      FROM public.task_files f JOIN public.tasks t ON t.id = f.task_id WHERE f.id = _id FOR UPDATE OF f;
    _ok := FOUND; _bucket := 'task-files';
  ELSIF _type = 'meeting_file' THEN
    SELECT f.deleted_at, f.storage_path, m.branch_id, m.region_id, public.work_private_other(m.id, NULL, auth.uid())
      INTO _deleted, _path, _branch, _region, _hidden
      FROM public.meeting_files f JOIN public.meetings m ON m.id = f.meeting_id WHERE f.id = _id FOR UPDATE OF f;
    _ok := FOUND; _bucket := 'meeting-files';
  ELSE RAISE EXCEPTION 'Not allowed'; END IF;
  IF NOT _ok OR _deleted IS NULL OR NOT public.can_manage_recycle_scope(auth.uid(), _branch, _region) OR _hidden THEN RAISE EXCEPTION 'Not allowed'; END IF;
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
  VALUES (auth.uid(), _type, _id, 'permanent_delete', _branch, _region);
  IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = _bucket AND name = _path) THEN
    IF _type = 'task_file' THEN UPDATE public.task_files SET purge_requested_at = now() WHERE id = _id;
    ELSE UPDATE public.meeting_files SET purge_requested_at = now() WHERE id = _id; END IF;
    RETURN jsonb_build_object('paths', jsonb_build_array(_path), 'deleted', false, 'bucket', _bucket);
  END IF;
  IF _type = 'task_file' THEN DELETE FROM public.task_files WHERE id = _id; ELSE DELETE FROM public.meeting_files WHERE id = _id; END IF;
  RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', true);
END $function$;

