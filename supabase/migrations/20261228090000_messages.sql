-- Messages: direct and group conversations between members, Contact us threads in the same inbox, blocking, reports,
-- retention, and privacy notice 1.8. Additive: no existing row changes (Contact us threads stay where they are; the
-- Messages inbox reads them next to direct conversations).
--
-- * Who may write to whom (can_message): members (volunteers, trustees, Branch Managers) to the active members of their
--   branch and their region's Regional Directors; Regional Directors to the members of their region's branches and to
--   other RDs and NCs; National Coordinators (aal2) only to RDs, BMs and NCs. Followers never appear and cannot start
--   conversations: they reach a branch team through Contact us. Neither side may have blocked the other.
-- * Conversations: one person or a group of up to 20 (creator included). Only active members (left_at IS NULL) read
--   it, through RLS and every RPC; managers have no other way in. Only the creator adds people to a group.
-- * Delete: your own message loses its text at once ("Message deleted"); "Delete" on a conversation hides it for you
--   only (it comes back with new messages, without the earlier ones). Nothing goes to anyone's Recycle Bin. A
--   conversation is erased when every member has left or deleted it, or after 24 months without a new message
--   (purge_expired_conversations, nightly). Contact us threads keep their Recycle Bin rule and are also erased after
--   24 months without a new message.
-- * Block: the blocked person cannot start a conversation with you or add you; in conversations you already share,
--   their newer messages are hidden from you and you are not told about them.
-- * Report: one message (its text copied at the time) and the reporter's note go to the reporter's branch Branch
--   Managers; when the reported person is one of them or there is none, the region's Regional Directors; then the NCs.
--   Reviewers see only the reported message.
-- * Limits: 60 messages per person per hour (direct messages and Contact us posts together); 10 new conversations per
--   person per London day; 10 reports per person per London day.
-- * Notices: one "new messages" notice per conversation while unread (count updated), not shown with the bell's
--   notices (the Messages icon counts unread conversations); push with a generic title and the sender's name; email
--   only in the daily summary, never with message text. Muted conversations send nothing. Contact us notices also
--   leave the bell (their emails stay as they are).
-- Read-only preview: scripts/messages/preview.sql.

-- ---------------------------------------------------------------------------------------------------------------
-- Tables

CREATE TABLE public.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_group boolean NOT NULL DEFAULT false,
  last_message_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX conversations_created_by_idx ON public.conversations (created_by, created_at DESC);
CREATE INDEX conversations_last_message_idx ON public.conversations (last_message_at);

CREATE TABLE public.conversation_members (
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  added_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  left_at timestamptz,
  last_read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- "Delete" on the conversation: nothing before this time is shown to this member.
  hidden_at timestamptz,
  muted boolean NOT NULL DEFAULT false,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX conversation_members_user_idx ON public.conversation_members (user_id) WHERE left_at IS NULL;
CREATE INDEX conversation_members_added_by_idx ON public.conversation_members (added_by);

CREATE TABLE public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  sender_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  -- NULL once deleted ("Message deleted"); the text is not kept.
  body text CHECK (body IS NULL OR char_length(btrim(body)) BETWEEN 1 AND 2000),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT messages_deleted_has_no_text CHECK ((deleted_at IS NULL) = (body IS NOT NULL))
);
CREATE INDEX messages_conversation_idx ON public.messages (conversation_id, created_at);
CREATE INDEX messages_sender_idx ON public.messages (sender_id, created_at DESC);

-- Read state and mute of a Contact us thread, per person (the sender and each team member).
CREATE TABLE public.contact_message_reads (
  message_id uuid NOT NULL REFERENCES public.contact_messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  muted boolean NOT NULL DEFAULT false,
  PRIMARY KEY (message_id, user_id)
);
CREATE INDEX contact_message_reads_user_idx ON public.contact_message_reads (user_id);

CREATE TABLE public.user_blocks (
  blocker_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT user_blocks_not_self CHECK (blocker_id <> blocked_id)
);
CREATE INDEX user_blocks_blocked_idx ON public.user_blocks (blocked_id);

CREATE TABLE public.message_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The reported message: a direct message or a Contact us post (exactly one while it exists).
  message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  post_id uuid REFERENCES public.contact_message_posts(id) ON DELETE SET NULL,
  reporter_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reported_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  -- Who reviews it: this branch's BMs, else this region's RDs, else the NCs (never the reported person).
  branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL,
  region_id uuid REFERENCES public.regions(id) ON DELETE SET NULL,
  -- The reported message's text and time, copied when reported: reviewers read only this.
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  sent_at timestamptz NOT NULL,
  note text NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 1000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  resolved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX message_reports_once_message ON public.message_reports (reporter_id, message_id)
  WHERE message_id IS NOT NULL AND status = 'open';
CREATE UNIQUE INDEX message_reports_once_post ON public.message_reports (reporter_id, post_id)
  WHERE post_id IS NOT NULL AND status = 'open';
CREATE INDEX message_reports_message_idx ON public.message_reports (message_id);
CREATE INDEX message_reports_post_idx ON public.message_reports (post_id);
CREATE INDEX message_reports_reporter_idx ON public.message_reports (reporter_id, created_at DESC);
CREATE INDEX message_reports_reported_idx ON public.message_reports (reported_id);
CREATE INDEX message_reports_branch_idx ON public.message_reports (branch_id, status);
CREATE INDEX message_reports_region_idx ON public.message_reports (region_id);
CREATE INDEX message_reports_resolved_by_idx ON public.message_reports (resolved_by);

ALTER TABLE public.notifications DROP CONSTRAINT notifications_entity_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_entity_type_check CHECK (entity_type = ANY (ARRAY['task', 'meeting',
  'task_request', 'meeting_request', 'review', 'digest', 'volunteer_application', 'email_budget', 'media_upload_request',
  'media_download_request', 'event', 'user', 'contact_message', 'conversation', 'message_report']));

-- ---------------------------------------------------------------------------------------------------------------
-- Who may write to whom

-- A person's highest role (followers have no other).
CREATE FUNCTION public.message_role(_uid uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT r.role::text FROM public.user_roles r WHERE r.user_id = _uid
  ORDER BY array_position(ARRAY['national_coordinator', 'regional_director', 'branch_manager', 'trustee', 'volunteer',
    'follower'], r.role::text) LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.message_role(uuid) FROM PUBLIC, anon, authenticated;

-- May _from start a conversation with _to, or add them to one? Both active, neither a follower, neither has blocked
-- the other, and _to is within _from's reach (see the header).
CREATE FUNCTION public.can_message(_from uuid, _to uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH people AS (
    SELECT p.id, p.branch_id, public.message_role(p.id) AS role,
      (SELECT b.region_id FROM public.branches b WHERE b.id = p.branch_id) AS branch_region,
      (SELECT r.region_id FROM public.user_roles r WHERE r.user_id = p.id AND r.role = 'regional_director' LIMIT 1) AS rd_region
    FROM public.profiles p
    WHERE p.id IN (_from, _to) AND p.status = 'active' AND p.deleted_at IS NULL)
  SELECT _from IS NOT NULL AND _to IS NOT NULL AND _from <> _to AND EXISTS (
    SELECT 1 FROM people f, people t
    WHERE f.id = _from AND t.id = _to
      AND f.role IS NOT NULL AND t.role IS NOT NULL AND f.role <> 'follower' AND t.role <> 'follower'
      AND NOT EXISTS (SELECT 1 FROM public.user_blocks b
        WHERE (b.blocker_id = _from AND b.blocked_id = _to) OR (b.blocker_id = _to AND b.blocked_id = _from))
      AND CASE f.role
        WHEN 'national_coordinator' THEN t.role IN ('regional_director', 'branch_manager', 'national_coordinator')
        WHEN 'regional_director' THEN t.role IN ('regional_director', 'national_coordinator')
          OR (t.role IN ('volunteer', 'trustee', 'branch_manager') AND t.branch_region = f.rd_region)
        ELSE (t.role IN ('volunteer', 'trustee', 'branch_manager') AND t.branch_id = f.branch_id)
          OR (t.role = 'regional_director' AND t.rd_region = f.branch_region)
      END)
$$;
REVOKE ALL ON FUNCTION public.can_message(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- The caller is an active member of this conversation (RLS helper: true/false about the caller only).
CREATE FUNCTION public.is_conversation_member(_conversation uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND public.session_ok() AND public.is_active_person(auth.uid())
    AND EXISTS (SELECT 1 FROM public.conversation_members m
    WHERE m.conversation_id = _conversation AND m.user_id = auth.uid() AND m.left_at IS NULL)
$$;
REVOKE ALL ON FUNCTION public.is_conversation_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_conversation_member(uuid) TO authenticated;

-- Is this message shown to _viewer? Not before their "Delete", and not a newer message from someone they blocked.
CREATE FUNCTION public.message_visible_to(_m public.messages, _viewer uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.conversation_members cm
      WHERE cm.conversation_id = _m.conversation_id AND cm.user_id = _viewer AND cm.left_at IS NULL
        AND _m.created_at > coalesce(cm.hidden_at, '-infinity'::timestamptz))
    AND NOT EXISTS (SELECT 1 FROM public.user_blocks b
      WHERE b.blocker_id = _viewer AND b.blocked_id = _m.sender_id AND _m.created_at > b.created_at)
$$;
REVOKE ALL ON FUNCTION public.message_visible_to(public.messages, uuid) FROM PUBLIC, anon, authenticated;

-- The caller may read this Contact us thread (the sender, or its team) and how they see it.
CREATE FUNCTION public.contact_side(_m public.contact_messages) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN _m.deleted_at IS NOT NULL OR auth.uid() IS NULL THEN NULL
    WHEN _m.sender_id = auth.uid() THEN 'sender'
    WHEN public.is_contact_manager(_m) THEN 'team' END
$$;
REVOKE ALL ON FUNCTION public.contact_side(public.contact_messages) FROM PUBLIC, anon, authenticated;

-- Who reviews a report: the branch's active Branch Managers; when the reported person is one of them or there is
-- none, the region's active Regional Directors; when the reported person is one of those or there is none, the active
-- National Coordinators (never the reported person).
CREATE FUNCTION public.message_report_recipients(_branch uuid, _region uuid, _reported uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _ids uuid[]; _reg uuid := coalesce(_region, (SELECT region_id FROM public.branches WHERE id = _branch));
BEGIN
  IF _branch IS NOT NULL THEN
    _ids := ARRAY(SELECT DISTINCT r.user_id FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
      WHERE r.role = 'branch_manager' AND p.branch_id = _branch AND p.status = 'active' AND p.deleted_at IS NULL);
    IF cardinality(_ids) > 0 AND NOT (_reported = ANY (_ids)) THEN RETURN _ids; END IF;
  END IF;
  IF _reg IS NOT NULL THEN
    _ids := ARRAY(SELECT DISTINCT r.user_id FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
      WHERE r.role = 'regional_director' AND r.region_id = _reg AND p.status = 'active' AND p.deleted_at IS NULL);
    IF cardinality(_ids) > 0 AND NOT (_reported = ANY (_ids)) THEN RETURN _ids; END IF;
  END IF;
  RETURN ARRAY(SELECT DISTINCT r.user_id FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
    WHERE r.role = 'national_coordinator' AND p.status = 'active' AND p.deleted_at IS NULL
      AND r.user_id IS DISTINCT FROM _reported);
END $$;
REVOKE ALL ON FUNCTION public.message_report_recipients(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- The caller reviews this report (RLS helper: true/false about the caller only; NCs need aal2).
CREATE FUNCTION public.is_message_report_reviewer(_report uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND public.session_ok() AND EXISTS (SELECT 1 FROM public.message_reports r
    WHERE r.id = _report AND auth.uid() = ANY (public.message_report_recipients(r.branch_id, r.region_id, r.reported_id)))
$$;
REVOKE ALL ON FUNCTION public.is_message_report_reviewer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_message_report_reviewer(uuid) TO authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- RLS: members read their conversations; nobody writes directly (RPCs only)

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_message_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.conversations, public.conversation_members, public.messages, public.contact_message_reads,
  public.user_blocks, public.message_reports FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.conversations, public.conversation_members, public.messages, public.contact_message_reads,
  public.user_blocks, public.message_reports TO authenticated;
GRANT ALL ON public.conversations, public.conversation_members, public.messages, public.contact_message_reads,
  public.user_blocks, public.message_reports TO service_role;

CREATE POLICY conversations_read ON public.conversations FOR SELECT TO authenticated
  USING (public.is_conversation_member(id));
CREATE POLICY conversation_members_read ON public.conversation_members FOR SELECT TO authenticated
  USING (public.is_conversation_member(conversation_id));
CREATE POLICY messages_read ON public.messages FOR SELECT TO authenticated
  USING (public.is_conversation_member(conversation_id));
CREATE POLICY contact_message_reads_read ON public.contact_message_reads FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY user_blocks_read ON public.user_blocks FOR SELECT TO authenticated
  USING (blocker_id = (SELECT auth.uid()));
CREATE POLICY message_reports_read ON public.message_reports FOR SELECT TO authenticated
  USING (reporter_id = (SELECT auth.uid()) OR public.is_message_report_reviewer(id));
CREATE POLICY privacy_notice_required ON public.conversations AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.has_accepted_privacy_notice()));
CREATE POLICY privacy_notice_required ON public.conversation_members AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.has_accepted_privacy_notice()));
CREATE POLICY privacy_notice_required ON public.messages AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.has_accepted_privacy_notice()));
CREATE POLICY privacy_notice_required ON public.contact_message_reads AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.has_accepted_privacy_notice()));
CREATE POLICY privacy_notice_required ON public.user_blocks AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.has_accepted_privacy_notice()));
CREATE POLICY privacy_notice_required ON public.message_reports AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.has_accepted_privacy_notice()));

-- ---------------------------------------------------------------------------------------------------------------
-- Reading: one inbox with direct conversations and Contact us threads

-- A direct conversation as _me sees it (members other than _me, the last visible message, unread count).
CREATE FUNCTION public.conversation_json(_c public.conversations, _me uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _cm public.conversation_members; _last public.messages;
BEGIN
  SELECT * INTO _cm FROM public.conversation_members WHERE conversation_id = _c.id AND user_id = _me;
  SELECT m.* INTO _last FROM public.messages m
  WHERE m.conversation_id = _c.id AND public.message_visible_to(m, _me) ORDER BY m.created_at DESC, m.id DESC LIMIT 1;
  RETURN jsonb_build_object('id', _c.id, 'kind', 'direct', 'is_group', _c.is_group,
    'subject', NULL, 'branch', NULL, 'branch_id', NULL, 'status', NULL, 'waiting_on', NULL, 'side', NULL,
    'can_add', _c.is_group AND _c.created_by = _me, 'can_leave', _c.is_group, 'muted', coalesce(_cm.muted, false),
    'members', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.user_id,
        'name', CASE WHEN p.deleted_at IS NULL THEN p.full_name END, 'role', public.message_role(m.user_id),
        'blocked', EXISTS (SELECT 1 FROM public.user_blocks b WHERE b.blocker_id = _me AND b.blocked_id = m.user_id))
        ORDER BY p.full_name, m.user_id), '[]'::jsonb)
      FROM public.conversation_members m JOIN public.profiles p ON p.id = m.user_id
      WHERE m.conversation_id = _c.id AND m.left_at IS NULL AND m.user_id <> _me),
    'last', CASE WHEN _last.id IS NOT NULL THEN jsonb_build_object('preview', left(_last.body, 140),
      'deleted', _last.deleted_at IS NOT NULL, 'mine', _last.sender_id IS NOT DISTINCT FROM _me,
      'sender_name', (SELECT full_name FROM public.profiles WHERE id = _last.sender_id AND deleted_at IS NULL),
      'at', _last.created_at) END,
    'last_at', coalesce(_last.created_at, _c.created_at),
    'unread', (SELECT count(*) FROM public.messages m WHERE m.conversation_id = _c.id AND m.sender_id IS DISTINCT FROM _me
      AND m.deleted_at IS NULL AND m.created_at > _cm.last_read_at AND public.message_visible_to(m, _me)));
END $$;
REVOKE ALL ON FUNCTION public.conversation_json(public.conversations, uuid) FROM PUBLIC, anon, authenticated;

-- A Contact us thread as _me sees it (_side: 'sender' or 'team').
CREATE FUNCTION public.contact_conversation_json(_m public.contact_messages, _me uuid, _side text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _r public.contact_message_reads; _last public.contact_message_posts;
BEGIN
  SELECT * INTO _r FROM public.contact_message_reads WHERE message_id = _m.id AND user_id = _me;
  SELECT x.* INTO _last FROM public.contact_message_posts x WHERE x.message_id = _m.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1;
  RETURN jsonb_build_object('id', _m.id, 'kind', 'contact', 'is_group', false,
    'subject', _m.subject, 'branch', (SELECT name FROM public.branches WHERE id = _m.branch_id), 'branch_id', _m.branch_id,
    'status', _m.status, 'waiting_on', _m.waiting_on, 'side', _side,
    'can_add', false, 'can_leave', false, 'muted', coalesce(_r.muted, false),
    'members', CASE WHEN _side = 'team' THEN jsonb_build_array(jsonb_build_object('id', _m.sender_id,
        'name', (SELECT full_name FROM public.profiles WHERE id = _m.sender_id AND deleted_at IS NULL),
        'role', public.message_role(_m.sender_id), 'blocked', false))
      ELSE '[]'::jsonb END,
    'last', CASE WHEN _last.id IS NOT NULL THEN jsonb_build_object('preview', left(_last.body, 140), 'deleted', false,
      'mine', _last.author_id IS NOT DISTINCT FROM _me,
      'sender_name', (SELECT full_name FROM public.profiles WHERE id = _last.author_id AND deleted_at IS NULL),
      'at', _last.created_at) END,
    'last_at', coalesce(_last.created_at, _m.created_at),
    'unread', (SELECT count(*) FROM public.contact_message_posts x WHERE x.message_id = _m.id
      AND x.author_id IS DISTINCT FROM _me AND x.created_at > coalesce(_r.last_read_at, '-infinity'::timestamptz)));
END $$;
REVOKE ALL ON FUNCTION public.contact_conversation_json(public.contact_messages, uuid, text) FROM PUBLIC, anon, authenticated;

-- The caller's inbox, newest first (up to 200). p_search: a person's name, a Contact us subject or branch, or text
-- of a message the caller can see.
CREATE FUNCTION public.list_conversations(p_search text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid(); _q text := lower(btrim(coalesce(p_search, ''))); _out jsonb;
BEGIN
  IF _me IS NULL OR NOT public.session_ok() OR NOT public.has_accepted_privacy_notice() OR NOT public.is_active_person(_me) THEN
    RETURN '[]'::jsonb;
  END IF;
  IF char_length(_q) > 100 THEN _q := left(_q, 100); END IF;
  SELECT coalesce(jsonb_agg(j ORDER BY (j->>'last_at')::timestamptz DESC, j->>'id'), '[]'::jsonb) INTO _out FROM (
    SELECT j FROM (
      SELECT public.conversation_json(c, _me) AS j
      FROM public.conversations c
      JOIN public.conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = _me AND cm.left_at IS NULL
      WHERE EXISTS (SELECT 1 FROM public.messages m WHERE m.conversation_id = c.id AND public.message_visible_to(m, _me))
        AND (_q = ''
          OR EXISTS (SELECT 1 FROM public.conversation_members o JOIN public.profiles p ON p.id = o.user_id
            WHERE o.conversation_id = c.id AND o.left_at IS NULL AND o.user_id <> _me AND p.deleted_at IS NULL
              AND position(_q IN lower(p.full_name)) > 0)
          OR EXISTS (SELECT 1 FROM public.messages m WHERE m.conversation_id = c.id AND m.body IS NOT NULL
            AND position(_q IN lower(m.body)) > 0 AND public.message_visible_to(m, _me)))
      UNION ALL
      SELECT public.contact_conversation_json(m, _me, public.contact_side(m))
      FROM public.contact_messages m
      WHERE m.deleted_at IS NULL AND (m.sender_id = _me OR public.contact_manager(_me, m.branch_id))
        AND public.contact_side(m) IS NOT NULL
        AND (_q = ''
          OR position(_q IN lower(m.subject)) > 0
          OR position(_q IN lower((SELECT name FROM public.branches WHERE id = m.branch_id))) > 0
          OR (public.contact_side(m) = 'team' AND position(_q IN lower(coalesce((SELECT full_name FROM public.profiles
            WHERE id = m.sender_id AND deleted_at IS NULL), ''))) > 0)
          OR EXISTS (SELECT 1 FROM public.contact_message_posts x WHERE x.message_id = m.id AND position(_q IN lower(x.body)) > 0))
    ) all_items
    ORDER BY (j->>'last_at')::timestamptz DESC, j->>'id' LIMIT 200) x;
  RETURN _out;
END $$;
REVOKE ALL ON FUNCTION public.list_conversations(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_conversations(text) TO authenticated;

-- One conversation with its messages (the latest 500, oldest first), or NULL when the caller may not read it.
CREATE FUNCTION public.get_conversation(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid(); _c public.conversations; _m public.contact_messages; _side text;
BEGIN
  IF _me IS NULL OR NOT public.session_ok() OR NOT public.has_accepted_privacy_notice() OR NOT public.is_active_person(_me) THEN
    RETURN NULL;
  END IF;
  SELECT c.* INTO _c FROM public.conversations c WHERE c.id = p_id AND EXISTS (SELECT 1 FROM public.conversation_members cm
    WHERE cm.conversation_id = c.id AND cm.user_id = _me AND cm.left_at IS NULL);
  IF FOUND THEN
    RETURN public.conversation_json(_c, _me) || jsonb_build_object('messages', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', x.id, 'body', x.body, 'deleted', x.deleted_at IS NOT NULL, 'sender_id', x.sender_id,
        'sender_name', (SELECT full_name FROM public.profiles WHERE id = x.sender_id AND deleted_at IS NULL),
        'mine', x.sender_id IS NOT DISTINCT FROM _me, 'from_team', false, 'at', x.created_at,
        'can_delete', x.sender_id IS NOT DISTINCT FROM _me AND x.deleted_at IS NULL,
        'can_report', x.sender_id IS NOT NULL AND x.sender_id <> _me AND x.deleted_at IS NULL)
      ORDER BY x.created_at, x.id), '[]'::jsonb)
      FROM (SELECT m.* FROM public.messages m WHERE m.conversation_id = _c.id AND public.message_visible_to(m, _me)
            ORDER BY m.created_at DESC, m.id DESC LIMIT 500) x));
  END IF;
  SELECT * INTO _m FROM public.contact_messages WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  _side := public.contact_side(_m);
  IF _side IS NULL THEN RETURN NULL; END IF;
  RETURN public.contact_conversation_json(_m, _me, _side) || jsonb_build_object(
    'sender_id', _m.sender_id,
    'sender_name', (SELECT full_name FROM public.profiles WHERE id = _m.sender_id AND deleted_at IS NULL),
    'sender_email', CASE WHEN _side = 'team' THEN (SELECT email FROM public.profiles WHERE id = _m.sender_id AND deleted_at IS NULL) END,
    'can_resolve', _side = 'team', 'can_delete', true,
    'messages', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', x.id, 'body', x.body, 'deleted', false, 'sender_id', x.author_id,
        'sender_name', (SELECT full_name FROM public.profiles WHERE id = x.author_id AND deleted_at IS NULL),
        'mine', x.author_id IS NOT DISTINCT FROM _me, 'from_team', x.from_team, 'at', x.created_at,
        'can_delete', false, 'can_report', x.author_id IS NOT NULL AND x.author_id <> _me)
      ORDER BY x.created_at, x.id), '[]'::jsonb)
      FROM (SELECT p.* FROM public.contact_message_posts p WHERE p.message_id = _m.id
            ORDER BY p.created_at DESC, p.id DESC LIMIT 500) x));
END $$;
REVOKE ALL ON FUNCTION public.get_conversation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_conversation(uuid) TO authenticated;

-- The Messages icon: conversations with unread messages (muted ones not counted); open reports the caller reviews
-- (for the Requests count).
CREATE FUNCTION public.get_message_counts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid(); _unread integer; _reports integer;
BEGIN
  IF _me IS NULL OR NOT public.session_ok() OR NOT public.has_accepted_privacy_notice() OR NOT public.is_active_person(_me) THEN
    RETURN jsonb_build_object('unread', 0, 'reports', 0);
  END IF;
  SELECT count(*) INTO _unread FROM (
    SELECT c.id FROM public.conversations c
    JOIN public.conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = _me AND cm.left_at IS NULL AND NOT cm.muted
    WHERE EXISTS (SELECT 1 FROM public.messages m WHERE m.conversation_id = c.id AND m.sender_id IS DISTINCT FROM _me
      AND m.deleted_at IS NULL AND m.created_at > cm.last_read_at AND public.message_visible_to(m, _me))
    UNION ALL
    SELECT m.id FROM public.contact_messages m
    LEFT JOIN public.contact_message_reads r ON r.message_id = m.id AND r.user_id = _me
    WHERE m.deleted_at IS NULL AND NOT coalesce(r.muted, false)
      AND (m.sender_id = _me OR public.contact_manager(_me, m.branch_id))
      AND EXISTS (SELECT 1 FROM public.contact_message_posts x WHERE x.message_id = m.id AND x.author_id IS DISTINCT FROM _me
        AND x.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz))) u;
  SELECT count(*) INTO _reports FROM public.message_reports r
  WHERE r.status = 'open' AND _me = ANY (public.message_report_recipients(r.branch_id, r.region_id, r.reported_id));
  RETURN jsonb_build_object('unread', _unread, 'reports', _reports);
END $$;
REVOKE ALL ON FUNCTION public.get_message_counts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_message_counts() TO authenticated;

-- "New message" picker: the people the caller may write to (name and role only), up to 50 per search.
CREATE FUNCTION public.list_message_people(p_search text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid(); _q text := lower(left(btrim(coalesce(p_search, '')), 100));
BEGIN
  IF _me IS NULL OR NOT public.session_ok() OR NOT public.has_accepted_privacy_notice() OR NOT public.is_active_person(_me) THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.full_name, 'role', x.role)
      ORDER BY x.full_name, x.id), '[]'::jsonb)
    FROM (SELECT p.id, p.full_name, public.message_role(p.id) AS role FROM public.profiles p
          WHERE p.id <> _me AND p.status = 'active' AND p.deleted_at IS NULL
            AND (_q = '' OR position(_q IN lower(p.full_name)) > 0)
            AND public.can_message(_me, p.id)
          ORDER BY p.full_name, p.id LIMIT 50) x);
END $$;
REVOKE ALL ON FUNCTION public.list_message_people(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_message_people(text) TO authenticated;

-- People the caller has blocked.
CREATE FUNCTION public.list_blocked_users() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.blocked_id,
      'name', CASE WHEN p.deleted_at IS NULL THEN p.full_name END, 'blocked_at', b.created_at) ORDER BY p.full_name), '[]'::jsonb)
  FROM public.user_blocks b JOIN public.profiles p ON p.id = b.blocked_id
  WHERE b.blocker_id = auth.uid() AND public.session_ok() AND public.has_accepted_privacy_notice()
$$;
REVOKE ALL ON FUNCTION public.list_blocked_users() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_blocked_users() TO authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Notices

-- One "new messages" notice per conversation while unread: a new message updates its count and time and pushes again.
CREATE FUNCTION public.message_notice(_user uuid, _conversation uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid;
BEGIN
  IF _user IS NULL OR _user IS NOT DISTINCT FROM auth.uid() THEN RETURN; END IF;
  UPDATE public.notifications SET payload = payload || jsonb_build_object('count', coalesce((payload->>'count')::integer, 1) + 1),
    actor_id = auth.uid(), created_at = now(), email_digested_at = NULL
  WHERE user_id = _user AND kind = 'message_received' AND entity_type = 'conversation' AND entity_id = _conversation
    AND read_at IS NULL
  RETURNING id INTO _id;
  IF _id IS NULL THEN
    PERFORM public.notify(_user, 'message_received', 'conversation', _conversation, '', '/messages/' || _conversation,
      jsonb_build_object('count', 1));
  ELSIF public.notification_setting(_user, 'message') @> '{"enabled": true, "push": true}'::jsonb THEN
    PERFORM public.queue_push(_user, _id, 'message');
  END IF;
EXCEPTION WHEN foreign_key_violation THEN
  RETURN;
END $$;
REVOKE ALL ON FUNCTION public.message_notice(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Writing

-- 60 messages per person per hour (direct messages and Contact us posts together). Locks the sender's profile row so
-- the limit holds under concurrent sends.
CREATE FUNCTION public.message_rate_check(_me uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM 1 FROM public.profiles WHERE id = _me FOR UPDATE;
  IF (SELECT count(*) FROM public.messages WHERE sender_id = _me AND created_at > now() - interval '1 hour')
     + (SELECT count(*) FROM public.contact_message_posts WHERE author_id = _me AND created_at > now() - interval '1 hour') >= 60 THEN
    RAISE EXCEPTION 'You can send up to 60 messages an hour';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.message_rate_check(uuid) FROM PUBLIC, anon, authenticated;

-- Adds a message from the caller to a direct conversation and tells the other members (not muted, not blocking the
-- sender).
CREATE FUNCTION public.post_message(_conversation uuid, _body text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid(); _msg public.messages; _u uuid;
BEGIN
  INSERT INTO public.messages (conversation_id, sender_id, body) VALUES (_conversation, _me, _body) RETURNING * INTO _msg;
  UPDATE public.conversations SET last_message_at = _msg.created_at WHERE id = _conversation;
  UPDATE public.conversation_members SET last_read_at = _msg.created_at WHERE conversation_id = _conversation AND user_id = _me;
  FOR _u IN SELECT m.user_id FROM public.conversation_members m
    WHERE m.conversation_id = _conversation AND m.left_at IS NULL AND m.user_id <> _me AND NOT m.muted
      AND NOT EXISTS (SELECT 1 FROM public.user_blocks b WHERE b.blocker_id = m.user_id AND b.blocked_id = _me) LOOP
    PERFORM public.message_notice(_u, _conversation);
  END LOOP;
  RETURN _msg.id;
END $$;
REVOKE ALL ON FUNCTION public.post_message(uuid, text) FROM PUBLIC, anon, authenticated;

-- A new conversation (p: user_ids, body). Writing to one person who already shares a one-to-one conversation with the
-- caller continues that one (it is not a new conversation).
CREATE FUNCTION public.start_conversation(p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid(); _ids uuid[]; _u uuid; _body text := btrim(coalesce(p->>'body', '')); _c uuid;
  _today date := (now() AT TIME ZONE 'Europe/London')::date;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF NOT public.is_active_person(_me) OR NOT public.session_ok() OR public.message_role(_me) IN ('follower') THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  BEGIN
    _ids := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p->'user_ids') = 'array'
      THEN p->'user_ids' ELSE '[]'::jsonb END) x WHERE x::uuid <> _me);
  EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Choose who to message';
  END;
  IF cardinality(_ids) = 0 THEN RAISE EXCEPTION 'Choose who to message'; END IF;
  IF cardinality(_ids) > 19 THEN RAISE EXCEPTION 'A conversation can have up to 20 people'; END IF;
  IF char_length(_body) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Message is required (up to 2,000 characters)'; END IF;
  FOREACH _u IN ARRAY _ids LOOP
    IF NOT public.can_message(_me, _u) THEN RAISE EXCEPTION 'You cannot message one of these people'; END IF;
  END LOOP;
  PERFORM public.message_rate_check(_me);
  IF cardinality(_ids) = 1 THEN
    SELECT c.id INTO _c FROM public.conversations c
    WHERE NOT c.is_group
      AND EXISTS (SELECT 1 FROM public.conversation_members m WHERE m.conversation_id = c.id AND m.user_id = _me AND m.left_at IS NULL)
      AND EXISTS (SELECT 1 FROM public.conversation_members m WHERE m.conversation_id = c.id AND m.user_id = _ids[1] AND m.left_at IS NULL)
    ORDER BY c.created_at LIMIT 1;
    IF _c IS NOT NULL THEN
      PERFORM public.post_message(_c, _body);
      RETURN _c;
    END IF;
  END IF;
  IF (SELECT count(*) FROM public.conversations
      WHERE created_by = _me AND (created_at AT TIME ZONE 'Europe/London')::date = _today) >= 10 THEN
    RAISE EXCEPTION 'You can start up to 10 conversations a day';
  END IF;
  INSERT INTO public.conversations (created_by, is_group) VALUES (_me, cardinality(_ids) > 1) RETURNING id INTO _c;
  -- Everything in it is unread for the others (post_message marks it read for the sender).
  INSERT INTO public.conversation_members (conversation_id, user_id, added_by, last_read_at)
  SELECT _c, x, _me, '-infinity'::timestamptz FROM unnest(array_prepend(_me, _ids)) x;
  PERFORM public.post_message(_c, _body);
  RETURN _c;
END $$;
REVOKE ALL ON FUNCTION public.start_conversation(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_conversation(jsonb) TO authenticated;

-- A message in a conversation the caller is in: a direct conversation, or a Contact us thread (as reply_contact_message).
CREATE FUNCTION public.send_message(p_conversation uuid, p_body text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid(); _body text := btrim(coalesce(p_body, ''));
BEGIN
  PERFORM public.require_privacy_accepted();
  IF NOT public.is_active_person(_me) OR NOT public.session_ok() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF EXISTS (SELECT 1 FROM public.contact_messages WHERE id = p_conversation) THEN
    PERFORM public.message_rate_check(_me);
    RETURN public.reply_contact_message(p_conversation, p_body);
  END IF;
  -- A follower (for example a volunteer who became one) keeps reading earlier conversations but writes only through
  -- Contact us.
  IF public.message_role(_me) = 'follower' THEN RAISE EXCEPTION 'Not allowed'; END IF;
  PERFORM 1 FROM public.conversations c WHERE c.id = p_conversation
    AND EXISTS (SELECT 1 FROM public.conversation_members m WHERE m.conversation_id = c.id AND m.user_id = _me AND m.left_at IS NULL)
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF char_length(_body) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Message is required (up to 2,000 characters)'; END IF;
  PERFORM public.message_rate_check(_me);
  RETURN public.post_message(p_conversation, _body);
END $$;
REVOKE ALL ON FUNCTION public.send_message(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_message(uuid, text) TO authenticated;

-- The creator adds people to a group conversation (up to 20 members). Returns how many were added.
CREATE FUNCTION public.add_conversation_members(p_id uuid, p_user_ids jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid(); _c public.conversations; _ids uuid[]; _u uuid;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF NOT public.is_active_person(_me) OR NOT public.session_ok() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO _c FROM public.conversations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT _c.is_group OR _c.created_by IS DISTINCT FROM _me OR NOT EXISTS (SELECT 1 FROM public.conversation_members
      WHERE conversation_id = p_id AND user_id = _me AND left_at IS NULL) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  BEGIN
    _ids := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_user_ids) = 'array'
      THEN p_user_ids ELSE '[]'::jsonb END) x
      WHERE NOT EXISTS (SELECT 1 FROM public.conversation_members m WHERE m.conversation_id = p_id AND m.user_id = x::uuid
        AND m.left_at IS NULL));
  EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Choose who to message';
  END;
  IF cardinality(_ids) = 0 THEN RETURN 0; END IF;
  IF (SELECT count(*) FROM public.conversation_members WHERE conversation_id = p_id AND left_at IS NULL) + cardinality(_ids) > 20 THEN
    RAISE EXCEPTION 'A conversation can have up to 20 people';
  END IF;
  FOREACH _u IN ARRAY _ids LOOP
    IF NOT public.can_message(_me, _u) THEN RAISE EXCEPTION 'You cannot message one of these people'; END IF;
  END LOOP;
  -- Added people read the conversation from the start; all of it is new to them.
  INSERT INTO public.conversation_members (conversation_id, user_id, added_by, last_read_at)
  SELECT p_id, x, _me, '-infinity'::timestamptz FROM unnest(_ids) x
  ON CONFLICT (conversation_id, user_id) DO UPDATE SET left_at = NULL, hidden_at = NULL, muted = false, added_by = _me,
    joined_at = clock_timestamp(), last_read_at = '-infinity'::timestamptz;
  FOREACH _u IN ARRAY _ids LOOP
    PERFORM public.message_notice(_u, p_id);
  END LOOP;
  RETURN cardinality(_ids);
END $$;
REVOKE ALL ON FUNCTION public.add_conversation_members(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_conversation_members(uuid, jsonb) TO authenticated;

-- Leave a group conversation (it is no longer readable for the caller).
CREATE FUNCTION public.leave_conversation(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid();
BEGIN
  PERFORM public.require_privacy_accepted();
  UPDATE public.conversation_members m SET left_at = clock_timestamp()
  FROM public.conversations c
  WHERE c.id = p_id AND c.is_group AND m.conversation_id = c.id AND m.user_id = _me AND m.left_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not allowed'; END IF;
  DELETE FROM public.notifications WHERE user_id = _me AND entity_type = 'conversation' AND entity_id = p_id;
END $$;
REVOKE ALL ON FUNCTION public.leave_conversation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_conversation(uuid) TO authenticated;

-- "Delete" a conversation for the caller only: everything up to now is hidden from them.
CREATE FUNCTION public.hide_conversation(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid();
BEGIN
  PERFORM public.require_privacy_accepted();
  UPDATE public.conversation_members SET hidden_at = clock_timestamp(), last_read_at = clock_timestamp()
  WHERE conversation_id = p_id AND user_id = _me AND left_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not allowed'; END IF;
  DELETE FROM public.notifications WHERE user_id = _me AND entity_type = 'conversation' AND entity_id = p_id;
END $$;
REVOKE ALL ON FUNCTION public.hide_conversation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hide_conversation(uuid) TO authenticated;

-- The sender deletes their own message: its text is removed at once ("Message deleted").
CREATE FUNCTION public.delete_message(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.require_privacy_accepted();
  UPDATE public.messages m SET body = NULL, deleted_at = clock_timestamp()
  WHERE m.id = p_id AND m.sender_id = auth.uid() AND m.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM public.conversation_members cm WHERE cm.conversation_id = m.conversation_id
      AND cm.user_id = auth.uid() AND cm.left_at IS NULL);
  IF NOT FOUND THEN RAISE EXCEPTION 'Not allowed'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.delete_message(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_message(uuid) TO authenticated;

-- Opening a conversation: everything in it is read, and its notices too.
CREATE FUNCTION public.mark_conversation_read(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid(); _m public.contact_messages;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF NOT public.is_active_person(_me) OR NOT public.session_ok() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  UPDATE public.conversation_members SET last_read_at = clock_timestamp()
  WHERE conversation_id = p_id AND user_id = _me AND left_at IS NULL;
  IF NOT FOUND THEN
    SELECT * INTO _m FROM public.contact_messages WHERE id = p_id;
    IF NOT FOUND OR public.contact_side(_m) IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
    INSERT INTO public.contact_message_reads (message_id, user_id, last_read_at) VALUES (p_id, _me, clock_timestamp())
    ON CONFLICT (message_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at;
  END IF;
  UPDATE public.notifications SET read_at = now()
  WHERE user_id = _me AND entity_id = p_id AND entity_type IN ('conversation', 'contact_message') AND read_at IS NULL;
END $$;
REVOKE ALL ON FUNCTION public.mark_conversation_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_conversation_read(uuid) TO authenticated;

-- Mute or unmute a conversation or Contact us thread for the caller (no notices, not counted on the Messages icon).
CREATE FUNCTION public.set_conversation_muted(p_id uuid, p_muted boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid(); _m public.contact_messages;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF NOT public.is_active_person(_me) OR NOT public.session_ok() OR p_muted IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  UPDATE public.conversation_members SET muted = p_muted WHERE conversation_id = p_id AND user_id = _me AND left_at IS NULL;
  IF NOT FOUND THEN
    SELECT * INTO _m FROM public.contact_messages WHERE id = p_id;
    IF NOT FOUND OR public.contact_side(_m) IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
    INSERT INTO public.contact_message_reads (message_id, user_id, last_read_at, muted)
    VALUES (p_id, _me, '-infinity'::timestamptz, p_muted)
    ON CONFLICT (message_id, user_id) DO UPDATE SET muted = excluded.muted;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.set_conversation_muted(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_conversation_muted(uuid, boolean) TO authenticated;

-- Block or unblock a person.
CREATE FUNCTION public.block_user(p_user uuid, p_block boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid();
BEGIN
  PERFORM public.require_privacy_accepted();
  IF NOT public.is_active_person(_me) OR NOT public.session_ok() OR p_user IS NULL OR p_user = _me OR p_block IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  IF p_block THEN
    INSERT INTO public.user_blocks (blocker_id, blocked_id) VALUES (_me, p_user) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM public.user_blocks WHERE blocker_id = _me AND blocked_id = p_user;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.block_user(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.block_user(uuid, boolean) TO authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Reports

-- A report as the caller sees it (the reporter sees their own; reviewers also see who reported it).
CREATE FUNCTION public.message_report_json(_r public.message_reports, _me uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', _r.id, 'kind', 'report', 'status', _r.status, 'note', _r.note, 'body', _r.body,
    'sent_at', _r.sent_at, 'created_at', _r.created_at, 'resolved_at', _r.resolved_at,
    'branch', (SELECT name FROM public.branches WHERE id = _r.branch_id),
    'reported_id', _r.reported_id,
    'reported_name', (SELECT full_name FROM public.profiles WHERE id = _r.reported_id AND deleted_at IS NULL),
    'reporter_name', CASE WHEN _r.reporter_id IS DISTINCT FROM _me THEN
      (SELECT full_name FROM public.profiles WHERE id = _r.reporter_id AND deleted_at IS NULL) END,
    'mine', _r.reporter_id IS NOT DISTINCT FROM _me,
    'can_resolve', _me = ANY (public.message_report_recipients(_r.branch_id, _r.region_id, _r.reported_id)))
$$;
REVOKE ALL ON FUNCTION public.message_report_json(public.message_reports, uuid) FROM PUBLIC, anon, authenticated;

-- Report one message the caller can read (not their own) with a note (p: message_id, note).
CREATE FUNCTION public.report_message(p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _me uuid := auth.uid(); _id uuid; _note text := btrim(coalesce(p->>'note', '')); _msg public.messages;
  _post public.contact_message_posts; _cm public.contact_messages; _body text; _sent timestamptz; _reported uuid;
  _branch uuid; _region uuid; _report uuid; _u uuid; _today date := (now() AT TIME ZONE 'Europe/London')::date;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF NOT public.is_active_person(_me) OR NOT public.session_ok() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  BEGIN
    _id := nullif(p->>'message_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Not allowed';
  END;
  IF char_length(_note) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Add a note (up to 1,000 characters)'; END IF;
  SELECT * INTO _msg FROM public.messages WHERE id = _id;
  IF FOUND THEN
    IF _msg.deleted_at IS NOT NULL OR _msg.sender_id IS NULL OR _msg.sender_id = _me OR NOT public.message_visible_to(_msg, _me) THEN
      RAISE EXCEPTION 'Not allowed';
    END IF;
    _body := _msg.body; _sent := _msg.created_at; _reported := _msg.sender_id;
  ELSE
    SELECT * INTO _post FROM public.contact_message_posts WHERE id = _id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Not allowed'; END IF;
    SELECT * INTO _cm FROM public.contact_messages WHERE id = _post.message_id;
    IF public.contact_side(_cm) IS NULL OR _post.author_id IS NULL OR _post.author_id = _me THEN RAISE EXCEPTION 'Not allowed'; END IF;
    _body := _post.body; _sent := _post.created_at; _reported := _post.author_id; _branch := _cm.branch_id;
  END IF;
  -- One queue per person: the daily limit and "already reported" hold under concurrent requests.
  PERFORM 1 FROM public.profiles WHERE id = _me FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.message_reports WHERE reporter_id = _me AND status = 'open'
      AND (message_id = _msg.id OR post_id = _post.id)) THEN
    RAISE EXCEPTION 'You have already reported this message';
  END IF;
  IF (SELECT count(*) FROM public.message_reports
      WHERE reporter_id = _me AND (created_at AT TIME ZONE 'Europe/London')::date = _today) >= 10 THEN
    RAISE EXCEPTION 'You can send up to 10 reports a day';
  END IF;
  -- Reviewed in the reporter's branch; a reporter without one (RD, NC): the reported person's branch, else the RD's region.
  _branch := coalesce(_branch, (SELECT branch_id FROM public.profiles WHERE id = _me),
    (SELECT branch_id FROM public.profiles WHERE id = _reported));
  _region := coalesce((SELECT region_id FROM public.branches WHERE id = _branch),
    (SELECT region_id FROM public.user_roles WHERE user_id = _me AND role = 'regional_director' LIMIT 1));
  INSERT INTO public.message_reports (message_id, post_id, reporter_id, reported_id, branch_id, region_id, body, sent_at, note)
  VALUES (_msg.id, _post.id, _me, _reported, _branch, _region, _body, _sent, _note) RETURNING id INTO _report;
  FOREACH _u IN ARRAY public.message_report_recipients(_branch, _region, _reported) LOOP
    PERFORM public.notify(_u, 'message_reported', 'message_report', _report, '', '/requests?tab=review&report=' || _report,
      jsonb_build_object('branch', (SELECT name FROM public.branches WHERE id = _branch)));
  END LOOP;
  RETURN _report;
END $$;
REVOKE ALL ON FUNCTION public.report_message(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.report_message(jsonb) TO authenticated;

-- Reports the caller reviews: 'open' (default) or 'resolved'.
CREATE FUNCTION public.list_message_reports(p_filter text DEFAULT 'open') RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(public.message_report_json(r, auth.uid()) ORDER BY r.created_at DESC, r.id), '[]'::jsonb)
  FROM (SELECT * FROM public.message_reports x
        WHERE public.session_ok() AND public.has_accepted_privacy_notice() AND public.is_active_person(auth.uid())
          AND x.status = CASE WHEN p_filter = 'resolved' THEN 'resolved' ELSE 'open' END
          AND auth.uid() = ANY (public.message_report_recipients(x.branch_id, x.region_id, x.reported_id))
        ORDER BY x.created_at DESC, x.id LIMIT 200) r
$$;
REVOKE ALL ON FUNCTION public.list_message_reports(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_message_reports(text) TO authenticated;

-- The caller's own reports.
CREATE FUNCTION public.list_my_message_reports() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(public.message_report_json(r, auth.uid()) ORDER BY r.created_at DESC, r.id), '[]'::jsonb)
  FROM (SELECT * FROM public.message_reports x
        WHERE x.reporter_id = auth.uid() AND public.session_ok() AND public.has_accepted_privacy_notice()
        ORDER BY x.created_at DESC, x.id LIMIT 200) r
$$;
REVOKE ALL ON FUNCTION public.list_my_message_reports() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_message_reports() TO authenticated;

-- A reviewer marks a report resolved, or opens it again.
CREATE FUNCTION public.set_message_report_status(p_id uuid, p_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.require_privacy_accepted();
  IF p_status NOT IN ('open', 'resolved') OR NOT public.is_message_report_reviewer(p_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  UPDATE public.message_reports SET status = p_status,
    resolved_at = CASE WHEN p_status = 'resolved' THEN now() END,
    resolved_by = CASE WHEN p_status = 'resolved' THEN auth.uid() END
  WHERE id = p_id;
  IF p_status = 'resolved' THEN
    UPDATE public.notifications SET read_at = now()
    WHERE entity_type = 'message_report' AND entity_id = p_id AND read_at IS NULL;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.set_message_report_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_message_report_status(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Contact us: a muted thread sends no notices (otherwise unchanged).

CREATE OR REPLACE FUNCTION public.contact_message_notify(_m public.contact_messages, _from_team boolean, _new boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _u uuid; _branch text := (SELECT name FROM public.branches WHERE id = _m.branch_id);
BEGIN
  IF _from_team THEN
    IF NOT EXISTS (SELECT 1 FROM public.contact_message_reads WHERE message_id = _m.id AND user_id = _m.sender_id AND muted) THEN
      PERFORM public.notify(_m.sender_id, 'contact_message_reply', 'contact_message', _m.id, _m.subject,
        '/requests?message=' || _m.id, jsonb_build_object('branch', _branch));
    END IF;
  ELSE
    FOREACH _u IN ARRAY public.contact_recipients(_m.branch_id) LOOP
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.contact_message_reads WHERE message_id = _m.id AND user_id = _u AND muted);
      PERFORM public.notify(_u, 'contact_message_received', 'contact_message', _m.id, _m.subject,
        '/requests?tab=review&message=' || _m.id, jsonb_build_object('branch', _branch, 'reply', NOT _new));
    END LOOP;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.contact_message_notify(public.contact_messages, boolean, boolean) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- The bell: message notices (direct and Contact us) are counted on the Messages icon instead.

CREATE OR REPLACE FUNCTION public.list_my_notifications(p_limit integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(x ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
    SELECT n.id, n.kind, n.entity_type, n.entity_id, n.title, n.link, n.payload, n.created_at, n.read_at, n.digest_id,
      CASE WHEN a.deleted_at IS NULL THEN a.full_name END AS actor_name
    FROM public.notifications n LEFT JOIN public.profiles a ON a.id = n.actor_id
    WHERE n.user_id = auth.uid() AND NOT n.held AND public.session_ok() AND public.has_accepted_privacy_notice()
      AND n.entity_type NOT IN ('conversation', 'contact_message')
    ORDER BY n.created_at DESC LIMIT greatest(1, least(coalesce(p_limit, 30), 100))) x
$function$;

CREATE OR REPLACE FUNCTION public.list_my_notifications_page(p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(x ORDER BY x.created_at DESC, x.id DESC), '[]'::jsonb) FROM (
    SELECT n.id, n.kind, n.entity_type, n.entity_id, n.title, n.link, n.payload, n.created_at, n.read_at, n.digest_id,
      CASE WHEN a.deleted_at IS NULL THEN a.full_name END AS actor_name
    FROM public.notifications n LEFT JOIN public.profiles a ON a.id = n.actor_id
    WHERE n.user_id = auth.uid() AND NOT n.held AND public.session_ok() AND public.has_accepted_privacy_notice()
      AND n.entity_type NOT IN ('conversation', 'contact_message')
      AND (p_before IS NULL
        OR n.created_at < p_before
        OR (n.created_at = p_before AND p_before_id IS NOT NULL AND n.id < p_before_id))
    ORDER BY n.created_at DESC, n.id DESC
    LIMIT greatest(1, least(coalesce(p_limit, 30), 100))) x
$function$;

CREATE OR REPLACE FUNCTION public.get_unread_notification_counts()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'tasks', count(*) FILTER (WHERE kind IN ('task_assigned', 'task_group_created', 'task_note_mention', 'task_note_added')),
    'requests', count(*) FILTER (WHERE entity_type IN ('task_request', 'meeting_request')),
    'meetings', count(*) FILTER (WHERE entity_type = 'meeting'),
    'total', count(*))
  FROM public.notifications
  WHERE user_id = auth.uid() AND read_at IS NULL AND NOT held AND public.session_ok() AND public.has_accepted_privacy_notice()
    AND entity_type NOT IN ('conversation', 'contact_message')
$function$;

-- "Mark all as read" on the bell leaves message notices alone (they are read by opening the conversation).
CREATE OR REPLACE FUNCTION public.mark_notifications_read(p_id uuid DEFAULT NULL::uuid, p_entity_type text DEFAULT NULL::text, p_entity_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _n integer;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF auth.uid() IS NULL OR NOT public.session_ok() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  UPDATE public.notifications SET read_at = now()
  WHERE user_id = auth.uid() AND read_at IS NULL
    AND (p_id IS NULL OR id = p_id)
    AND (p_entity_type IS NULL OR entity_type = p_entity_type)
    AND (p_entity_id IS NULL OR entity_id = p_entity_id)
    AND (p_id IS NOT NULL OR p_entity_type IS NOT NULL OR entity_type NOT IN ('conversation', 'contact_message'));
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $function$;

-- ---------------------------------------------------------------------------------------------------------------
-- Notice types: "message" (new messages: in-app and push on by default; email only in the daily summary); a report
-- is a "review" item, emailed at once.

CREATE OR REPLACE FUNCTION public.notification_type(_kind text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN _kind IN ('task_assigned', 'task_group_created', 'task_joined') THEN 'task_assigned'
    WHEN _kind = 'task_note_mention' THEN 'mention'
    WHEN _kind IN ('review_waiting', 'task_request_received', 'meeting_request_received', 'member_joined', 'contact_message_received',
      'message_reported') THEN 'review'
    WHEN _kind = 'task_status_changed' THEN 'task_status'
    WHEN _kind = 'task_note_added' THEN 'task_note'
    WHEN _kind = 'task_reminder' THEN 'task_reminder'
    WHEN _kind LIKE 'meeting\_%' ESCAPE '\' AND _kind NOT LIKE 'meeting\_request\_%' ESCAPE '\' THEN 'meeting'
    WHEN _kind IN ('task_request_accepted', 'task_request_declined', 'meeting_request_approved', 'meeting_request_declined',
      'volunteer_application_approved', 'volunteer_application_declined',
      'media_upload_approved', 'media_upload_declined', 'media_download_approved', 'media_download_declined',
      'role_changed', 'core_team_changed', 'contact_message_reply') THEN 'request_decided'
    WHEN _kind = 'media_photo_nudge' THEN 'media'
    WHEN _kind = 'message_received' THEN 'message'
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
      'contact_message_received', 'contact_message_reply', 'message_reported') THEN 'immediate'
    WHEN _kind = 'task_reminder' THEN 'own'
    ELSE 'digest' END
$function$;

CREATE OR REPLACE FUNCTION public.notification_push_on(_user uuid, _type text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT _type IN ('task_assigned', 'mention', 'review', 'task_status', 'task_note', 'task_reminder', 'meeting', 'request_decided',
      'media', 'message')
    AND coalesce((SELECT (p.types->_type->>'push')::boolean FROM public.notification_preferences p WHERE p.user_id = _user),
      public.notification_push_default(_type))
$function$;

CREATE OR REPLACE FUNCTION public.notification_push_default(_type text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT _type IN ('task_assigned', 'mention', 'review', 'meeting', 'media', 'message')
$function$;


-- The "message" notices can be switched off, and their push and daily-summary email changed, like the others.

CREATE OR REPLACE FUNCTION public.set_notification_setting(p_type text, p_enabled boolean, p_delivery text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.require_privacy_accepted();
  IF auth.uid() IS NULL OR NOT public.session_ok() THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p_type NOT IN ('task_status', 'task_note', 'task_reminder', 'meeting', 'request_decided', 'media', 'message') THEN
    RAISE EXCEPTION 'This notice cannot be changed';
  END IF;
  INSERT INTO public.notification_preferences (user_id, types)
  VALUES (auth.uid(), jsonb_build_object(p_type, jsonb_build_object('enabled', coalesce(p_enabled, true))))
  ON CONFLICT (user_id) DO UPDATE SET types = public.notification_preferences.types
    || jsonb_build_object(p_type, coalesce(public.notification_preferences.types->p_type, '{}'::jsonb)
      || jsonb_build_object('enabled', coalesce(p_enabled, true))), updated_at = now();
  RETURN public.notification_setting(auth.uid(), p_type) || jsonb_build_object('type', p_type);
END $function$;

CREATE OR REPLACE FUNCTION public.set_notification_push(p_type text, p_on boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.require_privacy_accepted();
  IF auth.uid() IS NULL OR NOT public.session_ok()
    OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  IF p_type IS NULL OR p_on IS NULL
    OR p_type NOT IN ('task_assigned', 'mention', 'review', 'task_status', 'task_note', 'task_reminder', 'meeting', 'request_decided', 'media', 'message') THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  INSERT INTO public.notification_preferences (user_id, types)
  VALUES (auth.uid(), jsonb_build_object(p_type, jsonb_build_object('push', p_on)))
  ON CONFLICT (user_id) DO UPDATE SET types = public.notification_preferences.types
    || jsonb_build_object(p_type, coalesce(public.notification_preferences.types->p_type, '{}'::jsonb) || jsonb_build_object('push', p_on)),
    updated_at = now();
  IF NOT p_on THEN
    UPDATE public.push_outbox SET status = 'skipped', last_error = 'push_off'
    WHERE user_id = auth.uid() AND status = 'pending' AND type = p_type;
  END IF;
  RETURN public.notification_setting(auth.uid(), p_type) || jsonb_build_object('type', p_type);
END $function$;

CREATE OR REPLACE FUNCTION public.notification_email_set(_user uuid, _type text, _on boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF _type NOT IN ('task_assigned', 'mention', 'review', 'task_status', 'task_note', 'task_reminder', 'meeting', 'request_decided', 'media', 'message')
    OR _on IS NULL THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;
  IF _type = 'task_reminder' THEN
    INSERT INTO public.notification_preferences (user_id, task_reminder_emails, updated_at) VALUES (_user, _on, now())
    ON CONFLICT (user_id) DO UPDATE SET task_reminder_emails = EXCLUDED.task_reminder_emails, updated_at = now();
  ELSE
    INSERT INTO public.notification_preferences (user_id, types)
    VALUES (_user, jsonb_build_object(_type, jsonb_build_object('email', _on)))
    ON CONFLICT (user_id) DO UPDATE SET types = public.notification_preferences.types
      || jsonb_build_object(_type, coalesce(public.notification_preferences.types->_type, '{}'::jsonb) || jsonb_build_object('email', _on)),
      updated_at = now();
  END IF;
  IF NOT _on THEN
    UPDATE public.email_outbox SET status = 'cancelled', last_error = 'email_off'
    WHERE user_id = _user AND status = 'pending'
      AND ((template = 'notice' AND payload->>'type' = _type) OR (_type = 'task_reminder' AND template = 'task_reminder'));
  END IF;
END $function$;

-- Profile > Notifications lists "message"; the daily summary's "Stop these emails" link works for it.
CREATE OR REPLACE FUNCTION public.get_notification_settings()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_accepted_privacy_notice() THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'task_reminder_emails', public.wants_task_reminder_emails(auth.uid()),
    'types', (SELECT jsonb_agg(public.notification_setting(auth.uid(), t) || jsonb_build_object('type', t,
        'locked', public.notification_type_locked(t), 'email_timing', public.notification_email_timing(t)) ORDER BY o)
      FROM unnest(ARRAY['task_assigned', 'mention', 'review', 'task_status', 'task_note', 'task_reminder', 'meeting', 'request_decided', 'media', 'message'])
        WITH ORDINALITY AS x(t, o)));
END $function$;

CREATE OR REPLACE FUNCTION public.notice_email_unsubscribe(p_user uuid, p_type text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user AND deleted_at IS NULL)
    OR p_type NOT IN ('task_assigned', 'mention', 'review', 'task_status', 'task_note', 'task_reminder', 'meeting', 'request_decided', 'media', 'message') THEN
    RETURN 'invalid';
  END IF;
  PERFORM public.notification_email_set(p_user, p_type, false);
  RETURN 'unsubscribed';
END $function$;

-- A new type's email follows the person's current Email choice (Profile > Notifications: all / important only / none):
-- until they set it, "message" emails are on exactly when their "Decisions on my requests" emails are (both are
-- daily-summary types), so nobody who chose fewer emails starts getting these.
CREATE OR REPLACE FUNCTION public.notification_email_on(_user uuid, _type text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN _type = 'task_reminder' THEN public.wants_task_reminder_emails(_user)
    ELSE coalesce((SELECT (p.types->_type->>'email')::boolean FROM public.notification_preferences p WHERE p.user_id = _user),
      CASE WHEN _type = 'message' THEN coalesce((SELECT (p.types->'request_decided'->>'email')::boolean
          FROM public.notification_preferences p WHERE p.user_id = _user), true)
        ELSE _type <> 'media' END) END
$function$;

-- Push: the sender's name for message notices (read at send time; never for a deleted account), never the text.
DROP FUNCTION public.claim_push_batch(integer);
CREATE FUNCTION public.claim_push_batch(p_max integer DEFAULT 50)
 RETURNS TABLE(id uuid, endpoint text, p256dh text, auth text, attempts integer, kind text, payload jsonb, link text,
   notification_id uuid, language text, actor_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('push_outbox_claim'));
  UPDATE public.push_outbox o SET status = 'pending', claimed_at = NULL
  WHERE o.status = 'sending' AND o.claimed_at < now() - interval '5 minutes';
  UPDATE public.push_outbox o SET status = 'skipped', last_error = 'expired'
  WHERE o.status = 'pending' AND o.created_at < now() - interval '1 day';
  DELETE FROM public.push_outbox o WHERE o.id IN (SELECT x.id FROM public.push_outbox x
    WHERE x.status IN ('sent', 'skipped', 'failed') AND x.created_at < now() - interval '7 days' LIMIT 1000);
  UPDATE public.push_outbox o SET status = 'skipped', last_error = 'no_longer_applies'
  FROM public.notifications n, public.profiles p
  WHERE o.status = 'pending' AND n.id = o.notification_id AND p.id = o.user_id
    AND (n.read_at IS NOT NULL OR p.status <> 'active' OR p.deleted_at IS NOT NULL
      OR NOT (public.notification_setting(o.user_id, o.type) @> '{"enabled": true, "push": true}'::jsonb));
  RETURN QUERY
  WITH picked AS (
    SELECT o.id FROM public.push_outbox o
    WHERE o.status = 'pending' AND coalesce(o.not_before, '-infinity') <= now()
    ORDER BY o.created_at, o.id LIMIT least(greatest(coalesce(p_max, 50), 0), 100) FOR UPDATE SKIP LOCKED),
  claimed AS (
    UPDATE public.push_outbox o SET status = 'sending', claimed_at = now(), attempts = o.attempts + 1
    FROM picked WHERE o.id = picked.id RETURNING o.*)
  SELECT c.id, s.endpoint, s.p256dh, s.auth, c.attempts, n.kind, n.payload, n.link, n.id, p.preferred_language::text,
    CASE WHEN n.kind = 'message_received' THEN
      (SELECT a.full_name FROM public.profiles a WHERE a.id = n.actor_id AND a.deleted_at IS NULL) END
  FROM claimed c
  JOIN public.push_subscriptions s ON s.id = c.subscription_id
  JOIN public.notifications n ON n.id = c.notification_id
  JOIN public.profiles p ON p.id = c.user_id
  ORDER BY c.created_at, c.id;
END $function$;
REVOKE ALL ON FUNCTION public.claim_push_batch(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_push_batch(integer) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Retention (service role, nightly): conversations nobody keeps any more or idle for 24 months; Contact us threads idle
-- for 24 months; reports older than 24 months.

CREATE FUNCTION public.purge_expired_conversations() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _n integer; _m integer; _r integer;
BEGIN
  DELETE FROM public.conversations c
  WHERE c.last_message_at < now() - interval '24 months'
    OR NOT EXISTS (SELECT 1 FROM public.conversation_members m WHERE m.conversation_id = c.id AND m.left_at IS NULL
      AND (m.hidden_at IS NULL OR m.hidden_at < c.last_message_at));
  GET DIAGNOSTICS _n = ROW_COUNT;
  DELETE FROM public.notifications n WHERE n.entity_type = 'conversation'
    AND NOT EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = n.entity_id);
  DELETE FROM public.contact_messages WHERE deleted_at IS NULL AND last_post_at < now() - interval '24 months';
  GET DIAGNOSTICS _m = ROW_COUNT;
  DELETE FROM public.message_reports WHERE created_at < now() - interval '24 months';
  GET DIAGNOSTICS _r = ROW_COUNT;
  RETURN _n + _m + _r;
END $$;
REVOKE ALL ON FUNCTION public.purge_expired_conversations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_conversations() TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Read state of the Contact us threads that already exist (new table only): read up to the first unread notice about
-- the thread, else up to now, for the sender and the people who answer for its branch, so existing threads do not all
-- show as unread.
INSERT INTO public.contact_message_reads (message_id, user_id, last_read_at)
SELECT m.id, u.user_id,
  coalesce((SELECT min(n.created_at) - interval '1 millisecond' FROM public.notifications n
    WHERE n.user_id = u.user_id AND n.entity_type = 'contact_message' AND n.entity_id = m.id AND n.read_at IS NULL), now())
FROM public.contact_messages m
CROSS JOIN LATERAL (SELECT m.sender_id AS user_id UNION SELECT unnest(public.contact_recipients(m.branch_id))) u
WHERE m.deleted_at IS NULL AND u.user_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.user_id)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------
-- Privacy notice 1.8: direct messages and Contact us (who reads them, how long they are kept). Everyone confirms again.
CREATE OR REPLACE FUNCTION public.privacy_notice_version() RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$ SELECT '1.8' $$;
