-- "Contact us": a follower (or a member) writes to one of their branches; the branch team answers in a simple thread.
--
-- * contact_messages: one conversation (subject, branch, status open/resolved, who it waits on). The sender's name and
--   email are never copied: they are read from the profile when shown, so deleting the account removes them.
-- * contact_message_posts: the thread (the first message, replies from both sides). No attachments.
-- * Who sees it (RLS and every RPC): the sender, and the managers of that branch: its Branch Managers and the region's
--   Regional Director; National Coordinators (aal2) only while the branch has neither an active BM nor an RD.
-- * Who is told: the branch's active BMs; with none, the region's active RDs; with none, the active NCs (in-app notice,
--   push with a generic title, immediate email). A team reply notifies the sender (in-app, push, email).
-- * Limits: 5 new messages per person per London day; 30 replies per person per London day.
-- * Retention and Recycle Bin like volunteer applications: deleted by the sender or a manager into the Recycle Bin,
--   restorable for 30 days, then purged (purge_expired_contact_messages, called by the nightly cleanup).
-- Read-only preview: scripts/place-contact/preview.sql.

CREATE TABLE public.contact_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  branch_id uuid NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  subject text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  -- 'team': the sender wrote last (the team owes an answer); 'sender': the team answered last.
  waiting_on text NOT NULL DEFAULT 'team' CHECK (waiting_on IN ('team', 'sender')),
  last_post_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX contact_messages_sender_idx ON public.contact_messages (sender_id, created_at DESC);
CREATE INDEX contact_messages_branch_idx ON public.contact_messages (branch_id, last_post_at DESC);
CREATE INDEX contact_messages_deleted_idx ON public.contact_messages (deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX contact_messages_resolved_by_idx ON public.contact_messages (resolved_by);
CREATE INDEX contact_messages_deleted_by_idx ON public.contact_messages (deleted_by);

CREATE TABLE public.contact_message_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.contact_messages(id) ON DELETE CASCADE,
  author_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  from_team boolean NOT NULL,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  -- clock_timestamp: posts keep their order even when written in one transaction.
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX contact_message_posts_message_idx ON public.contact_message_posts (message_id, created_at);
CREATE INDEX contact_message_posts_author_idx ON public.contact_message_posts (author_id, created_at DESC);

ALTER TABLE public.notifications DROP CONSTRAINT notifications_entity_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_entity_type_check CHECK (entity_type = ANY (ARRAY['task', 'meeting',
  'task_request', 'meeting_request', 'review', 'digest', 'volunteer_application', 'email_budget', 'media_upload_request',
  'media_download_request', 'event', 'user', 'contact_message']));
ALTER TABLE public.recycle_bin_audit_log DROP CONSTRAINT recycle_bin_audit_log_item_type_check;
ALTER TABLE public.recycle_bin_audit_log ADD CONSTRAINT recycle_bin_audit_log_item_type_check CHECK (item_type = ANY (ARRAY['event',
  'user', 'series', 'event_request', 'volunteer_application', 'branch', 'region', 'task', 'meeting', 'task_file', 'meeting_file',
  'contact_message']));

-- ---------------------------------------------------------------------------------------------------------------
-- Who is told and who may see

-- The people told about a branch's messages: its active Branch Managers; with none, the region's active Regional
-- Directors; with none, the active National Coordinators.
CREATE FUNCTION public.contact_recipients(_branch uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _region uuid; _ids uuid[];
BEGIN
  SELECT region_id INTO _region FROM public.branches WHERE id = _branch;
  _ids := ARRAY(SELECT DISTINCT r.user_id FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
    WHERE r.role = 'branch_manager' AND p.branch_id = _branch AND p.status = 'active' AND p.deleted_at IS NULL);
  IF cardinality(_ids) > 0 THEN RETURN _ids; END IF;
  _ids := ARRAY(SELECT DISTINCT r.user_id FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
    WHERE r.role = 'regional_director' AND r.region_id = _region AND p.status = 'active' AND p.deleted_at IS NULL);
  IF cardinality(_ids) > 0 THEN RETURN _ids; END IF;
  RETURN ARRAY(SELECT DISTINCT r.user_id FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
    WHERE r.role = 'national_coordinator' AND p.status = 'active' AND p.deleted_at IS NULL);
END $$;
REVOKE ALL ON FUNCTION public.contact_recipients(uuid) FROM PUBLIC, anon, authenticated;

-- A manager of the branch's messages: its BM or the region's RD; an NC only while the branch has neither.
CREATE FUNCTION public.contact_manager(_uid uuid, _branch uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _uid IS NOT NULL AND (
    public.user_manages_scope(_uid, 'branch', _branch, (SELECT region_id FROM public.branches WHERE id = _branch))
    OR (public.is_active_person(_uid) AND public.has_role(_uid, 'national_coordinator') AND _uid = ANY (public.contact_recipients(_branch))))
$$;
REVOKE ALL ON FUNCTION public.contact_manager(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- The caller manages this message (session checked: NCs need aal2).
CREATE FUNCTION public.is_contact_manager(_m public.contact_messages) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.session_ok() AND public.contact_manager(auth.uid(), _m.branch_id)
$$;
-- Used by the table policies (true/false about the caller only).
REVOKE ALL ON FUNCTION public.is_contact_manager(public.contact_messages) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_contact_manager(public.contact_messages) TO authenticated;

-- The caller may read this (not deleted) message: the sender or a manager.
CREATE FUNCTION public.can_view_contact_message(_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.contact_messages m WHERE m.id = _id AND m.deleted_at IS NULL
    AND (m.sender_id = auth.uid() OR public.is_contact_manager(m)))
$$;
-- Used by the table policies (true/false about the caller only).
REVOKE ALL ON FUNCTION public.can_view_contact_message(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_contact_message(uuid) TO authenticated;

ALTER TABLE public.contact_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_message_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contact_messages, public.contact_message_posts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.contact_messages, public.contact_message_posts TO authenticated;
GRANT ALL ON public.contact_messages, public.contact_message_posts TO service_role;
CREATE POLICY contact_messages_read ON public.contact_messages FOR SELECT TO authenticated
  USING (deleted_at IS NULL AND (sender_id = (SELECT auth.uid()) OR public.is_contact_manager(contact_messages)));
CREATE POLICY privacy_notice_required ON public.contact_messages AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.has_accepted_privacy_notice()));
CREATE POLICY contact_message_posts_read ON public.contact_message_posts FOR SELECT TO authenticated
  USING (public.can_view_contact_message(message_id));
CREATE POLICY privacy_notice_required ON public.contact_message_posts AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.has_accepted_privacy_notice()));

-- ---------------------------------------------------------------------------------------------------------------
-- Reading

-- One message for the caller (sender or manager). The sender's email only for managers; posts only when asked.
CREATE FUNCTION public.contact_message_json(_m public.contact_messages, _posts boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _manager boolean := public.is_contact_manager(_m); _mine boolean := _m.sender_id = auth.uid(); _j jsonb;
BEGIN
  _j := jsonb_build_object('id', _m.id, 'kind', 'message', 'subject', _m.subject, 'status', _m.status, 'waiting_on', _m.waiting_on,
    'branch_id', _m.branch_id, 'branch', (SELECT name FROM public.branches WHERE id = _m.branch_id),
    'created_at', _m.created_at, 'last_post_at', _m.last_post_at, 'resolved_at', _m.resolved_at,
    'sender_id', _m.sender_id,
    'sender_name', (SELECT full_name FROM public.profiles WHERE id = _m.sender_id AND deleted_at IS NULL),
    'sender_email', CASE WHEN _manager THEN (SELECT email FROM public.profiles WHERE id = _m.sender_id AND deleted_at IS NULL) END,
    'mine', _mine, 'can_reply', (_mine AND _m.sender_id IS NOT NULL) OR _manager, 'can_resolve', _manager,
    'can_delete', _mine OR _manager,
    'post_count', (SELECT count(*) FROM public.contact_message_posts WHERE message_id = _m.id));
  IF _posts THEN
    _j := _j || jsonb_build_object('posts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'body', x.body,
        'from_team', x.from_team, 'mine', x.author_id = auth.uid(), 'created_at', x.created_at,
        'author_name', (SELECT full_name FROM public.profiles WHERE id = x.author_id AND deleted_at IS NULL))
      ORDER BY x.created_at, x.id), '[]'::jsonb) FROM public.contact_message_posts x WHERE x.message_id = _m.id));
  END IF;
  RETURN _j;
END $$;
REVOKE ALL ON FUNCTION public.contact_message_json(public.contact_messages, boolean) FROM PUBLIC, anon, authenticated;

-- The caller's own messages (newest activity first).
CREATE FUNCTION public.list_my_contact_messages() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(public.contact_message_json(m, false) ORDER BY m.last_post_at DESC, m.id), '[]'::jsonb)
  FROM (SELECT * FROM public.contact_messages WHERE sender_id = auth.uid() AND deleted_at IS NULL AND public.has_accepted_privacy_notice()
        ORDER BY last_post_at DESC, id LIMIT 200) m
$$;
REVOKE ALL ON FUNCTION public.list_my_contact_messages() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_contact_messages() TO authenticated;

-- Messages of the branches the caller manages: 'open' (default) or 'resolved'.
CREATE FUNCTION public.list_contact_messages_to_review(p_filter text DEFAULT 'open') RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(public.contact_message_json(m, false) ORDER BY m.last_post_at DESC, m.id), '[]'::jsonb)
  FROM (SELECT * FROM public.contact_messages x
        WHERE x.deleted_at IS NULL AND public.has_accepted_privacy_notice() AND public.is_contact_manager(x)
          AND x.status = CASE WHEN p_filter = 'resolved' THEN 'resolved' ELSE 'open' END
        ORDER BY x.last_post_at DESC, x.id LIMIT 200) m
$$;
REVOKE ALL ON FUNCTION public.list_contact_messages_to_review(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_contact_messages_to_review(text) TO authenticated;

-- One message with its thread, or NULL when the caller may not see it.
CREATE FUNCTION public.get_contact_message(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.contact_message_json(m, true) FROM public.contact_messages m
  WHERE m.id = p_id AND public.has_accepted_privacy_notice() AND public.can_view_contact_message(m.id)
$$;
REVOKE ALL ON FUNCTION public.get_contact_message(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_contact_message(uuid) TO authenticated;

-- Badge counts: messages waiting for the caller as a recipient ('review') and team answers waiting for the sender ('mine').
CREATE FUNCTION public.get_contact_message_counts() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN NOT public.has_accepted_privacy_notice() THEN jsonb_build_object('review', 0, 'mine', 0) ELSE jsonb_build_object(
    'review', (SELECT count(*) FROM public.contact_messages m WHERE m.deleted_at IS NULL AND m.status = 'open' AND m.waiting_on = 'team'
      AND public.session_ok() AND auth.uid() = ANY (public.contact_recipients(m.branch_id))),
    'mine', (SELECT count(*) FROM public.contact_messages m WHERE m.deleted_at IS NULL AND m.sender_id = auth.uid()
      AND m.status = 'open' AND m.waiting_on = 'sender')) END
$$;
REVOKE ALL ON FUNCTION public.get_contact_message_counts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_contact_message_counts() TO authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Writing

-- Tells the other side about a new post: the recipients for a sender's post, the sender for a team post.
CREATE FUNCTION public.contact_message_notify(_m public.contact_messages, _from_team boolean, _new boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u uuid; _branch text := (SELECT name FROM public.branches WHERE id = _m.branch_id);
BEGIN
  IF _from_team THEN
    PERFORM public.notify(_m.sender_id, 'contact_message_reply', 'contact_message', _m.id, _m.subject,
      '/requests?message=' || _m.id, jsonb_build_object('branch', _branch));
  ELSE
    FOREACH _u IN ARRAY public.contact_recipients(_m.branch_id) LOOP
      PERFORM public.notify(_u, 'contact_message_received', 'contact_message', _m.id, _m.subject,
        '/requests?tab=review&message=' || _m.id, jsonb_build_object('branch', _branch, 'reply', NOT _new));
    END LOOP;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.contact_message_notify(public.contact_messages, boolean, boolean) FROM PUBLIC, anon, authenticated;

-- A new message to one of the caller's branches (followed, or their own as a member). p: branch_id, subject, body.
CREATE FUNCTION public.submit_contact_message(p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid(); _branch uuid; _subject text := btrim(coalesce(p->>'subject', ''));
  _body text := btrim(coalesce(p->>'body', '')); _m public.contact_messages;
  _today date := (now() AT TIME ZONE 'Europe/London')::date;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF NOT public.is_active_person(_me) OR NOT public.session_ok() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  BEGIN
    _branch := nullif(p->>'branch_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Choose one of your branches';
  END;
  IF _branch IS NULL OR NOT EXISTS (SELECT 1 FROM public.branches WHERE id = _branch AND deleted_at IS NULL)
     OR NOT (EXISTS (SELECT 1 FROM public.user_followed_branches WHERE user_id = _me AND branch_id = _branch)
             OR EXISTS (SELECT 1 FROM public.profiles WHERE id = _me AND branch_id = _branch)) THEN
    RAISE EXCEPTION 'Choose one of your branches';
  END IF;
  IF char_length(_subject) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'Subject is required (up to 120 characters)'; END IF;
  IF char_length(_body) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Message is required (up to 2,000 characters)'; END IF;
  -- One person, one queue: serialise their sends so the daily limit holds under concurrent requests.
  PERFORM 1 FROM public.profiles WHERE id = _me FOR UPDATE;
  IF (SELECT count(*) FROM public.contact_messages
      WHERE sender_id = _me AND (created_at AT TIME ZONE 'Europe/London')::date = _today) >= 5 THEN
    RAISE EXCEPTION 'You can send up to 5 messages a day';
  END IF;
  INSERT INTO public.contact_messages (sender_id, branch_id, subject) VALUES (_me, _branch, _subject) RETURNING * INTO _m;
  INSERT INTO public.contact_message_posts (message_id, author_id, from_team, body) VALUES (_m.id, _me, false, _body);
  PERFORM public.contact_message_notify(_m, false, true);
  RETURN _m.id;
END $$;
REVOKE ALL ON FUNCTION public.submit_contact_message(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_contact_message(jsonb) TO authenticated;

-- A reply in the thread, by the sender or a manager. A reply reopens a resolved message.
CREATE FUNCTION public.reply_contact_message(p_id uuid, p_body text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid(); _m public.contact_messages; _team boolean; _body text := btrim(coalesce(p_body, '')); _post uuid;
  _today date := (now() AT TIME ZONE 'Europe/London')::date;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF NOT public.is_active_person(_me) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO _m FROM public.contact_messages WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not allowed'; END IF;
  _team := public.is_contact_manager(_m);
  IF NOT _team AND _m.sender_id IS DISTINCT FROM _me THEN RAISE EXCEPTION 'Not allowed'; END IF;
  -- The sender's own message is never answered "as the team", even by a manager of that branch.
  IF _m.sender_id = _me THEN _team := false; END IF;
  IF char_length(_body) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Message is required (up to 2,000 characters)'; END IF;
  IF (SELECT count(*) FROM public.contact_message_posts
      WHERE author_id = _me AND (created_at AT TIME ZONE 'Europe/London')::date = _today) >= 30 THEN
    RAISE EXCEPTION 'You can send up to 30 replies a day';
  END IF;
  INSERT INTO public.contact_message_posts (message_id, author_id, from_team, body) VALUES (_m.id, _me, _team, _body)
  RETURNING id INTO _post;
  UPDATE public.contact_messages SET last_post_at = now(), updated_at = now(), waiting_on = CASE WHEN _team THEN 'sender' ELSE 'team' END,
    status = 'open', resolved_at = NULL, resolved_by = NULL
  WHERE id = _m.id RETURNING * INTO _m;
  PERFORM public.contact_message_notify(_m, _team, false);
  RETURN _post;
END $$;
REVOKE ALL ON FUNCTION public.reply_contact_message(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reply_contact_message(uuid, text) TO authenticated;

-- Managers mark a message Resolved, or open it again.
CREATE FUNCTION public.set_contact_message_status(p_id uuid, p_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _m public.contact_messages;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF p_status NOT IN ('open', 'resolved') THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO _m FROM public.contact_messages WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT public.is_contact_manager(_m) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  UPDATE public.contact_messages SET status = p_status, updated_at = now(),
    resolved_at = CASE WHEN p_status = 'resolved' THEN now() END, resolved_by = CASE WHEN p_status = 'resolved' THEN auth.uid() END
  WHERE id = p_id;
END $$;
REVOKE ALL ON FUNCTION public.set_contact_message_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_contact_message_status(uuid, text) TO authenticated;

-- The sender or a manager moves a message to the Recycle Bin (30 days, then purged).
CREATE FUNCTION public.delete_contact_message(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _m public.contact_messages; _region uuid;
BEGIN
  PERFORM public.require_privacy_accepted();
  SELECT * INTO _m FROM public.contact_messages WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT (_m.sender_id = auth.uid() OR public.is_contact_manager(_m)) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT region_id INTO _region FROM public.branches WHERE id = _m.branch_id;
  UPDATE public.contact_messages SET deleted_at = now(), deleted_by = auth.uid(), updated_at = now() WHERE id = p_id;
  DELETE FROM public.notifications WHERE entity_type = 'contact_message' AND entity_id = p_id;
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
  VALUES (auth.uid(), 'contact_message', p_id, 'delete', _m.branch_id, _region);
END $$;
REVOKE ALL ON FUNCTION public.delete_contact_message(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_contact_message(uuid) TO authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Recycle Bin (restore_item / permanent_delete_item / list_recycle_bin dispatch below)

CREATE FUNCTION public.restore_contact_message(_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _m public.contact_messages; _region uuid;
BEGIN
  SELECT * INTO _m FROM public.contact_messages WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _m.deleted_at IS NULL OR _m.deleted_at <= now() - interval '30 days' OR NOT public.is_contact_manager(_m) THEN
    RAISE EXCEPTION 'Item cannot be restored';
  END IF;
  SELECT region_id INTO _region FROM public.branches WHERE id = _m.branch_id;
  UPDATE public.contact_messages SET deleted_at = NULL, deleted_by = NULL, updated_at = now() WHERE id = _id;
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
  VALUES (auth.uid(), 'contact_message', _id, 'restore', _m.branch_id, _region);
  RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', false);
END $$;
REVOKE ALL ON FUNCTION public.restore_contact_message(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.purge_contact_message_item(_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _m public.contact_messages; _region uuid;
BEGIN
  SELECT * INTO _m FROM public.contact_messages WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _m.deleted_at IS NULL OR NOT public.is_contact_manager(_m) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT region_id INTO _region FROM public.branches WHERE id = _m.branch_id;
  INSERT INTO public.recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id)
  VALUES (auth.uid(), 'contact_message', _id, 'permanent_delete', _m.branch_id, _region);
  DELETE FROM public.contact_messages WHERE id = _id;
  RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', true);
END $$;
REVOKE ALL ON FUNCTION public.purge_contact_message_item(uuid) FROM PUBLIC, anon, authenticated;

-- Nightly cleanup (service role): messages deleted more than 30 days ago.
CREATE FUNCTION public.purge_expired_contact_messages() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _n integer;
BEGIN
  DELETE FROM public.contact_messages WHERE deleted_at < now() - interval '30 days';
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $$;
REVOKE ALL ON FUNCTION public.purge_expired_contact_messages() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_contact_messages() TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Notice types: a message or a sender's reply is a "review" item for the team; a team reply is a "request answered"
-- item for the sender. Both are emailed at once.

CREATE OR REPLACE FUNCTION public.notification_type(_kind text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN _kind IN ('task_assigned', 'task_group_created', 'task_joined') THEN 'task_assigned'
    WHEN _kind = 'task_note_mention' THEN 'mention'
    WHEN _kind IN ('review_waiting', 'task_request_received', 'meeting_request_received', 'member_joined', 'contact_message_received') THEN 'review'
    WHEN _kind = 'task_status_changed' THEN 'task_status'
    WHEN _kind = 'task_note_added' THEN 'task_note'
    WHEN _kind = 'task_reminder' THEN 'task_reminder'
    WHEN _kind LIKE 'meeting\_%' ESCAPE '\' AND _kind NOT LIKE 'meeting\_request\_%' ESCAPE '\' THEN 'meeting'
    WHEN _kind IN ('task_request_accepted', 'task_request_declined', 'meeting_request_approved', 'meeting_request_declined',
      'volunteer_application_approved', 'volunteer_application_declined',
      'media_upload_approved', 'media_upload_declined', 'media_download_approved', 'media_download_declined',
      'role_changed', 'core_team_changed', 'contact_message_reply') THEN 'request_decided'
    WHEN _kind = 'media_photo_nudge' THEN 'media'
    ELSE 'other' END
$function$;

CREATE OR REPLACE FUNCTION public.notification_email_mode(_kind text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN _kind IN ('task_assigned', 'task_group_created', 'meeting_invited', 'review_waiting', 'task_note_mention',
      'contact_message_received', 'contact_message_reply') THEN 'immediate'
    WHEN _kind = 'task_reminder' THEN 'own'
    ELSE 'digest' END
$function$;

-- Recycle Bin dispatch: contact messages next to volunteer applications.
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
    UNION ALL
    SELECT m.id, 'meeting', m.title, NULL, b.name, r.name, p.full_name, m.deleted_at,
      greatest(0, ceil(extract(epoch FROM (m.deleted_at + interval '30 days' - now())) / 86400))::integer,
      m.deleted_at > now() - interval '30 days' AND m.purge_requested_at IS NULL, false, NULL::integer
    FROM meetings m LEFT JOIN regions r ON r.id = m.region_id LEFT JOIN branches b ON b.id = m.branch_id LEFT JOIN profiles p ON p.id = m.deleted_by
    WHERE m.deleted_at IS NOT NULL AND public.can_manage_recycle_scope(auth.uid(), m.branch_id, m.region_id)
    UNION ALL
    SELECT f.id, 'task_file', f.original_name || ' · ' || t.title, NULL, b.name, r.name, p.full_name, f.deleted_at,
      greatest(0, ceil(extract(epoch FROM (f.deleted_at + interval '30 days' - now())) / 86400))::integer,
      f.deleted_at > now() - interval '30 days' AND f.purge_requested_at IS NULL, false, NULL::integer
    FROM task_files f JOIN tasks t ON t.id = f.task_id LEFT JOIN regions r ON r.id = t.region_id LEFT JOIN branches b ON b.id = t.branch_id
      LEFT JOIN profiles p ON p.id = f.deleted_by
    WHERE f.deleted_at IS NOT NULL AND t.deleted_at IS NULL AND public.can_manage_recycle_scope(auth.uid(), t.branch_id, t.region_id)
    UNION ALL
    SELECT f.id, 'meeting_file', f.original_name || ' · ' || m.title, NULL, b.name, r.name, p.full_name, f.deleted_at,
      greatest(0, ceil(extract(epoch FROM (f.deleted_at + interval '30 days' - now())) / 86400))::integer,
      f.deleted_at > now() - interval '30 days' AND f.purge_requested_at IS NULL, false, NULL::integer
    FROM meeting_files f JOIN meetings m ON m.id = f.meeting_id LEFT JOIN regions r ON r.id = m.region_id LEFT JOIN branches b ON b.id = m.branch_id
      LEFT JOIN profiles p ON p.id = f.deleted_by
    WHERE f.deleted_at IS NOT NULL AND m.deleted_at IS NULL AND public.can_manage_recycle_scope(auth.uid(), m.branch_id, m.region_id)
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

CREATE OR REPLACE FUNCTION public.restore_item(_type text, _id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _p public.profiles; _s public.user_deletion_state;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF _type = 'volunteer_application' THEN RETURN public.restore_volunteer_application(_id); END IF;
  IF _type = 'contact_message' THEN RETURN public.restore_contact_message(_id); END IF;
  IF _type IN ('task', 'meeting') THEN RETURN public.restore_work_item(_type, _id); END IF;
  IF _type IN ('task_file', 'meeting_file') THEN RETURN public.restore_work_file(_type, _id); END IF;
  IF _type IN ('branch', 'region') THEN RETURN public.restore_structure(_type, _id); END IF;
  IF _type = 'event' THEN RETURN public.restore_event(_id, false); END IF;
  IF _type = 'series' THEN RETURN public.restore_series(_id, false); END IF;
  IF _type = 'event_request' THEN RETURN public.restore_event_request(_id); END IF;
  IF _type <> 'user' THEN RAISE EXCEPTION 'Not allowed'; END IF;
  PERFORM id FROM profiles WHERE id = auth.uid() FOR UPDATE;
  SELECT * INTO _p FROM profiles WHERE id = _id FOR UPDATE;
  SELECT * INTO _s FROM user_deletion_state WHERE target_id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_deleted_user(auth.uid(), _id) OR _s.self_requested OR _p.deleted_at <= now() - interval '30 days' OR _s.operation NOT IN ('deleted', 'restore') THEN RAISE EXCEPTION 'Item cannot be restored'; END IF;
  UPDATE user_deletion_state SET operation = 'restore', operation_actor = auth.uid(), updated_at = now() WHERE target_id = _id;
  RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', false);
END $function$;

CREATE OR REPLACE FUNCTION public.permanent_delete_item(_type text, _id uuid, _confirmation text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _e public.events; _paths jsonb; _s public.event_series; _ids jsonb; _q public.event_requests;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF _confirmation IS DISTINCT FROM 'DELETE' THEN RAISE EXCEPTION 'Permanent deletion confirmation required'; END IF;
  PERFORM id FROM profiles WHERE id = auth.uid() FOR UPDATE;
  IF _type = 'volunteer_application' THEN RETURN public.purge_volunteer_application_item(_id); END IF;
  IF _type = 'contact_message' THEN RETURN public.purge_contact_message_item(_id); END IF;
  IF _type IN ('task', 'meeting') THEN RETURN public.purge_work_item(_type, _id); END IF;
  IF _type IN ('task_file', 'meeting_file') THEN RETURN public.purge_work_file_item(_type, _id); END IF;
  IF _type IN ('branch', 'region') THEN PERFORM public.require_nc(); RETURN public.purge_structure_item(_type, _id); END IF;
  IF _type = 'user' THEN
    IF NOT public.can_manage_deleted_user(auth.uid(), _id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
    RETURN public.prepare_user_purge(_id, auth.uid());
  ELSIF _type = 'event_request' THEN
    SELECT * INTO _q FROM event_requests WHERE id = _id FOR UPDATE;
    IF NOT FOUND OR _q.deleted_at IS NULL OR NOT public.can_manage_recycle_scope(auth.uid(), _q.branch_id, _q.region_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
    INSERT INTO recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id) VALUES (auth.uid(), 'event_request', _id, 'permanent_delete', _q.branch_id, _q.region_id);
    SELECT coalesce(jsonb_agg(o.name ORDER BY o.name), '[]'::jsonb) INTO _paths FROM storage.objects o
      WHERE o.bucket_id = 'event-request-files' AND o.name LIKE _id::text || '/%';
    IF _paths <> '[]'::jsonb THEN
      UPDATE event_requests SET purge_requested_at = now() WHERE id = _id;
      RETURN jsonb_build_object('paths', _paths, 'deleted', false, 'bucket', 'event-request-files');
    END IF;
    DELETE FROM event_requests WHERE id = _id;
    RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', true);
  ELSIF _type = 'series' THEN
    SELECT * INTO _s FROM event_series WHERE id = _id FOR UPDATE;
    IF NOT FOUND OR _s.deleted_at IS NULL OR NOT public.can_manage_recycle_scope(auth.uid(), _s.branch_id, _s.region_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
    INSERT INTO event_deletion_jobs (event_id, operation, requested_by)
      SELECT x.id, 'manual_purge', auth.uid() FROM events x
      WHERE (x.series_id = _id AND x.deleted_with_series) OR (x.id = _s.media_event_id AND x.deleted_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM event_series o WHERE o.media_event_id = _s.media_event_id AND o.id <> _id))
    ON CONFLICT (event_id) DO UPDATE SET operation = 'manual_purge', requested_by = auth.uid();
    SELECT coalesce(jsonb_agg(j.event_id), '[]'::jsonb) INTO _ids FROM event_deletion_jobs j JOIN events x ON x.id = j.event_id
      WHERE j.operation = 'manual_purge' AND ((x.series_id = _id AND x.deleted_with_series) OR x.id = _s.media_event_id);
    INSERT INTO recycle_bin_audit_log (actor_id, item_type, item_id, action, branch_id, region_id) VALUES (auth.uid(), 'series', _id, 'permanent_delete', _s.branch_id, _s.region_id);
    RETURN jsonb_build_object('paths', '[]'::jsonb, 'deleted', false, 'events', _ids);
  ELSIF _type <> 'event' THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO _e FROM events WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR _e.deleted_at IS NULL OR _e.series_template OR _e.deleted_with_series OR NOT public.can_manage_recycle_scope(auth.uid(), _e.branch_id, _e.region_id)
     OR EXISTS (SELECT 1 FROM event_deletion_jobs WHERE event_id = _id AND operation NOT IN ('archive', 'manual_purge')) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  INSERT INTO event_deletion_jobs (event_id, operation, requested_by) VALUES (_id, 'manual_purge', auth.uid())
  ON CONFLICT (event_id) DO UPDATE SET operation = 'manual_purge', requested_by = auth.uid();
  SELECT coalesce(jsonb_agg(name ORDER BY name), '[]'::jsonb) INTO _paths FROM storage.objects WHERE bucket_id = 'event-media' AND (name LIKE _id::text || '/%' OR name LIKE 'deleted/' || _id::text || '/%');
  RETURN jsonb_build_object('paths', _paths, 'deleted', false);
END $function$;
