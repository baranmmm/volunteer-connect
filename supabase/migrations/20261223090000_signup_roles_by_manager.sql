-- Shorter sign-up; the Branch Manager decides the role (docs/roles.md).
--
-- * Every new account is a follower of the chosen branch (as before). The branch's active Branch Managers get a notice
--   ("<name> joined <branch>. Choose their role.", kind member_joined, in the app and push), linking to the person.
--   Sign-up no longer asks for a phone number (it was never required by the database). Earlier app versions may still
--   send a volunteer application with the account: it is still accepted.
-- * Branch Managers see the followers of their branch on the Users page (profiles and roles, read only:
--   can_see_branch_follower) and choose the role of their branch's followers, volunteers and trustees in any direction
--   (set_user_role): follower → volunteer/trustee puts the person in the branch; volunteer/trustee → follower takes them
--   out of it (they keep following it). Audited as every role change (role_change, and branch_change when the branch
--   changes). Branch Manager and higher roles stay with Regional Directors and the National Coordinator. An open
--   volunteer application of a follower made a volunteer or trustee this way is marked approved.
-- * The person whose role changed gets a notice (kind role_changed).
-- * "I'd like to volunteer" is one step: an optional note (at most 500 characters); the earlier questions are still
--   accepted from earlier app versions. volunteer_applications.motivation may now be empty.
-- No existing row is changed. Read-only preview: scripts/signup-roles/preview.sql.

-- ---------------------------------------------------------------------------------------------------------------
-- Notices

ALTER TABLE public.notifications DROP CONSTRAINT notifications_entity_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_entity_type_check
  CHECK (entity_type IN ('task', 'meeting', 'task_request', 'meeting_request', 'review', 'digest', 'volunteer_application',
    'email_budget', 'media_upload_request', 'media_download_request', 'event', 'user'));

-- As in 20261217090000, plus member_joined (a request for the Branch Manager: always in the app, push on) and
-- role_changed (account news, like a decided request).
CREATE OR REPLACE FUNCTION public.notification_type(_kind text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN _kind IN ('task_assigned', 'task_group_created') THEN 'task_assigned'
    WHEN _kind = 'task_note_mention' THEN 'mention'
    WHEN _kind IN ('review_waiting', 'task_request_received', 'meeting_request_received', 'member_joined') THEN 'review'
    WHEN _kind = 'task_status_changed' THEN 'task_status'
    WHEN _kind = 'task_note_added' THEN 'task_note'
    WHEN _kind = 'task_reminder' THEN 'task_reminder'
    WHEN _kind LIKE 'meeting\_%' ESCAPE '\' AND _kind NOT LIKE 'meeting\_request\_%' ESCAPE '\' THEN 'meeting'
    WHEN _kind IN ('task_request_accepted', 'task_request_declined', 'meeting_request_approved', 'meeting_request_declined',
      'volunteer_application_approved', 'volunteer_application_declined',
      'media_upload_approved', 'media_upload_declined', 'media_download_approved', 'media_download_declined',
      'role_changed') THEN 'request_decided'
    WHEN _kind = 'media_photo_nudge' THEN 'media'
    ELSE 'other' END
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Followers of a Branch Manager's branch

-- True when the caller is an active Branch Manager (not a director or the National Coordinator, whose access is
-- unchanged) and the person is an active follower who follows the manager's branch.
CREATE FUNCTION public.can_see_branch_follower(_actor uuid, _target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _actor IS NOT NULL AND _target IS NOT NULL AND _actor = auth.uid() AND _actor <> _target
    AND public.has_role(_actor, 'branch_manager')
    AND NOT public.has_any_role(_actor, ARRAY['regional_director', 'national_coordinator']::public.app_role[])
    AND EXISTS (SELECT 1 FROM public.profiles WHERE id = _actor AND status = 'active' AND deleted_at IS NULL AND branch_id IS NOT NULL)
    AND EXISTS (SELECT 1 FROM public.profiles WHERE id = _target AND deleted_at IS NULL)
    AND public.is_follower(_target)
    AND EXISTS (SELECT 1 FROM public.user_followed_branches f
                WHERE f.user_id = _target AND f.branch_id = public.get_user_branch(_actor))
$$;
REVOKE EXECUTE ON FUNCTION public.can_see_branch_follower(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_see_branch_follower(uuid, uuid) TO authenticated;

CREATE POLICY "Branch Managers read their branch's followers" ON public.profiles FOR SELECT TO authenticated
  USING (public.can_see_branch_follower(auth.uid(), id));
CREATE POLICY "Branch Managers read their branch's followers' roles" ON public.user_roles FOR SELECT TO authenticated
  USING (public.can_see_branch_follower(auth.uid(), user_id));

-- ---------------------------------------------------------------------------------------------------------------
-- Roles

CREATE OR REPLACE FUNCTION public.set_user_role(_target uuid, _role public.app_role, _region uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _actor uuid := auth.uid(); _old public.app_role; _old_region uuid; _nc boolean; _bm boolean := false;
  _actor_branch uuid; _old_branch uuid; _branch_name text;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF _role IS NULL OR _role = 'national_coordinator' THEN RAISE EXCEPTION 'This role cannot be assigned in the app'; END IF;
  IF _actor IS NULL OR _actor = _target THEN RAISE EXCEPTION 'You cannot change your own role'; END IF;
  PERFORM id FROM public.profiles WHERE id = _actor FOR UPDATE;
  _nc := public.is_nc();
  PERFORM id FROM public.profiles WHERE id = _target FOR UPDATE;
  SELECT role, region_id INTO _old, _old_region FROM public.user_roles
  WHERE user_id = _target AND role IN ('follower', 'volunteer', 'trustee', 'branch_manager', 'regional_director')
  ORDER BY CASE role WHEN 'regional_director' THEN 0 WHEN 'branch_manager' THEN 1 WHEN 'follower' THEN 3 ELSE 2 END LIMIT 1;
  SELECT branch_id INTO _old_branch FROM public.profiles WHERE id = _target;
  IF NOT _nc THEN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _actor AND status = 'active') THEN
      RAISE EXCEPTION 'Only active Regional Directors can change roles';
    ELSIF public.has_role(_actor, 'regional_director') THEN
      IF _role NOT IN ('volunteer', 'trustee', 'branch_manager') THEN RAISE EXCEPTION 'Role must be Volunteer or Branch Manager; Regional Director cannot be assigned'; END IF;
    ELSIF public.has_role(_actor, 'branch_manager') THEN
      -- A Branch Manager chooses Follower, Volunteer or Trustee for their branch's followers, volunteers and trustees.
      IF _role NOT IN ('follower', 'volunteer', 'trustee') OR _old IS NULL OR _old NOT IN ('follower', 'volunteer', 'trustee') THEN
        RAISE EXCEPTION 'Branch Managers can choose Follower, Volunteer or Trustee';
      END IF;
      _bm := true;
    ELSE
      RAISE EXCEPTION 'Only active Regional Directors can change roles';
    END IF;
  END IF;
  IF _role = 'follower' AND NOT _bm THEN RAISE EXCEPTION 'This role cannot be assigned in the app'; END IF;
  IF _bm AND _old = 'follower' THEN
    IF NOT public.can_see_branch_follower(_actor, _target) THEN RAISE EXCEPTION 'You cannot manage this user'; END IF;
  ELSIF NOT public.can_manage_user(_actor, _target) THEN
    RAISE EXCEPTION 'You cannot manage this user';
  END IF;
  IF _role = 'regional_director' THEN
    _region := coalesce(_region, _old_region);
    IF _region IS NULL OR NOT EXISTS (SELECT 1 FROM public.regions WHERE id = _region AND deleted_at IS NULL) THEN RAISE EXCEPTION 'Choose a region'; END IF;
  ELSE
    _region := NULL;
    IF NOT _bm AND public.get_user_branch(_target) IS NULL THEN RAISE EXCEPTION 'Assign a branch first'; END IF;
  END IF;
  IF _old = _role AND _old_region IS NOT DISTINCT FROM _region
     AND (SELECT count(*) FROM public.user_roles WHERE user_id = _target) = 1 THEN RETURN; END IF;
  DELETE FROM public.user_roles WHERE user_id = _target AND role IN ('follower', 'volunteer', 'trustee', 'branch_manager', 'regional_director');
  INSERT INTO public.user_roles (user_id, role, region_id) VALUES (_target, _role, _region);
  INSERT INTO public.user_audit_log (actor_id, target_id, action, old_value, new_value)
  VALUES (_actor, _target, 'role_change', _old::text, _role::text);
  IF _bm THEN
    _actor_branch := public.get_user_branch(_actor);
    IF _old = 'follower' THEN
      -- Into the manager's branch (they already follow it).
      UPDATE public.profiles SET branch_id = _actor_branch WHERE id = _target;
      INSERT INTO public.user_audit_log (actor_id, target_id, action, old_value, new_value)
      VALUES (_actor, _target, 'branch_change', NULL, _actor_branch::text);
      UPDATE public.volunteer_applications SET status = 'approved', reviewer_id = _actor, reviewed_at = now()
      WHERE user_id = _target AND status = 'submitted' AND deleted_at IS NULL;
    ELSIF _role = 'follower' THEN
      -- Out of the branch; still following it.
      UPDATE public.profiles SET branch_id = NULL WHERE id = _target;
      IF _old_branch IS NOT NULL THEN
        INSERT INTO public.user_followed_branches (user_id, branch_id) VALUES (_target, _old_branch) ON CONFLICT DO NOTHING;
      END IF;
      INSERT INTO public.user_audit_log (actor_id, target_id, action, old_value, new_value)
      VALUES (_actor, _target, 'branch_change', _old_branch::text, NULL);
    END IF;
  END IF;
  SELECT b.name INTO _branch_name FROM public.branches b
  WHERE b.id = coalesce(public.get_user_branch(_target), _old_branch);
  PERFORM public.notify(_target, 'role_changed', 'user', _target, coalesce(_branch_name, ''), '/dashboard',
    jsonb_build_object('role', _role::text, 'previous', _old::text)
      || CASE WHEN _branch_name IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('branch', _branch_name) END);
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Sign-up: as in 20261202090000, plus the notice to the branch's Branch Managers

CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _branch uuid;
  _branch_name text;
  _lang text := NEW.raw_user_meta_data->>'preferred_language';
  _app jsonb := NEW.raw_user_meta_data->'volunteer_application';
  _name text := btrim(COALESCE(NEW.raw_user_meta_data->>'full_name', ''));
  _bm uuid;
BEGIN
  IF NEW.raw_user_meta_data->>'privacy_notice_version' IS DISTINCT FROM public.privacy_notice_version() THEN
    RAISE EXCEPTION 'Privacy notice must be accepted';
  END IF;
  BEGIN _branch := NULLIF(NEW.raw_user_meta_data->>'branch_id','')::uuid; EXCEPTION WHEN others THEN _branch := NULL; END;
  SELECT name INTO _branch_name FROM public.branches WHERE id = _branch AND deleted_at IS NULL;
  IF _branch IS NULL OR _branch_name IS NULL THEN
    RAISE EXCEPTION 'Choose a branch to follow';
  END IF;
  IF _lang IS NULL OR _lang NOT IN ('en','tr') THEN _lang := 'en'; END IF;
  -- Earlier app versions: the volunteer choice at sign-up (the same rules as before).
  IF _app IS NOT NULL AND jsonb_typeof(_app) = 'object' THEN
    PERFORM public.check_volunteer_answers(_app->>'help', _app->>'time', (_app->>'commitment')::boolean);
  ELSIF _app IS NOT NULL AND jsonb_typeof(_app) <> 'null' THEN
    RAISE EXCEPTION 'Invalid volunteer application';
  END IF;
  INSERT INTO public.profiles (id, full_name, email, phone, branch_id, status, preferred_language)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'full_name',''), NEW.email,
    nullif(btrim(coalesce(NEW.raw_user_meta_data->>'phone', '')), ''), NULL, 'active', _lang);
  INSERT INTO public.user_roles (user_id, role) VALUES (NEW.id, 'follower');
  INSERT INTO public.user_followed_branches (user_id, branch_id) VALUES (NEW.id, _branch);
  PERFORM public.record_privacy_choices(NEW.id,
    (NEW.raw_user_meta_data->>'photo_consent') = 'true', (NEW.raw_user_meta_data->>'updates_email_consent') = 'true');
  IF _app IS NOT NULL AND jsonb_typeof(_app) = 'object' THEN
    INSERT INTO public.volunteer_applications (user_id, branch_id, motivation, phone, time_commitment, commitment_accepted_at)
    VALUES (NEW.id, _branch, btrim(_app->>'help'), nullif(btrim(coalesce(NEW.raw_user_meta_data->>'phone', '')), ''), _app->>'time', now());
  END IF;
  -- "<name> joined <branch>. Choose their role." for the branch's active Branch Managers. A notice never stops a sign-up.
  FOR _bm IN SELECT p.id FROM public.profiles p
      WHERE p.branch_id = _branch AND p.status = 'active' AND p.deleted_at IS NULL AND public.has_role(p.id, 'branch_manager') LOOP
    BEGIN
      PERFORM public.notify(_bm, 'member_joined', 'user', NEW.id, _name, '/users/' || NEW.id,
        jsonb_build_object('branch', _branch_name));
    EXCEPTION WHEN others THEN NULL;
    END;
  END LOOP;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------------------------------------------------
-- "I'd like to volunteer": one step with an optional note

ALTER TABLE public.volunteer_applications ALTER COLUMN motivation DROP NOT NULL;
ALTER TABLE public.volunteer_applications DROP CONSTRAINT volunteer_applications_motivation_check;
ALTER TABLE public.volunteer_applications ADD CONSTRAINT volunteer_applications_motivation_check
  CHECK (motivation IS NULL OR length(btrim(motivation)) BETWEEN 1 AND 1000);

CREATE OR REPLACE FUNCTION public.submit_volunteer_application(p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _uid uuid := auth.uid(); _branch uuid; _id uuid; _note text;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  PERFORM id FROM public.profiles WHERE id = _uid AND status = 'active' AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT public.is_follower(_uid) THEN RAISE EXCEPTION 'Only followers can apply to volunteer'; END IF;
  BEGIN _branch := nullif(p->>'branch_id', '')::uuid; EXCEPTION WHEN others THEN _branch := NULL; END;
  IF _branch IS NULL OR NOT EXISTS (SELECT 1 FROM public.branches WHERE id = _branch AND deleted_at IS NULL) THEN RAISE EXCEPTION 'Branch not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.volunteer_applications WHERE user_id = _uid AND status = 'submitted' AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'You already have an open application';
  END IF;
  IF p ? 'time_commitment' OR p ? 'commitment' THEN
    -- Earlier app versions: the three questions, checked as before.
    PERFORM public.check_volunteer_answers(p->>'motivation', p->>'time_commitment', (p->>'commitment')::boolean);
    INSERT INTO public.volunteer_applications (user_id, branch_id, motivation, availability, skills, phone, time_commitment, commitment_accepted_at)
    VALUES (_uid, _branch, btrim(p->>'motivation'), nullif(btrim(coalesce(p->>'availability', '')), ''),
      nullif(btrim(coalesce(p->>'skills', '')), ''), nullif(btrim(coalesce(p->>'phone', '')), ''), p->>'time_commitment', now())
    RETURNING id INTO _id;
  ELSE
    _note := nullif(btrim(coalesce(p->>'note', '')), '');
    IF char_length(_note) > 500 THEN RAISE EXCEPTION 'The note can be at most 500 characters'; END IF;
    INSERT INTO public.volunteer_applications (user_id, branch_id, motivation)
    VALUES (_uid, _branch, _note)
    RETURNING id INTO _id;
  END IF;
  RETURN _id;
END $$;
