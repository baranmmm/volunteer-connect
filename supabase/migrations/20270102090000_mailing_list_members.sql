-- Mailing list, members (PR E of the registration forms / mailing list plan; approved 2026-12-11):
-- * The profile's "email updates" consent (consent_preferences.updates_email_consent) is the member's mailing-list
--   subscription: on = a confirmed subscriber (their email is verified) following their branch, or the branches they
--   follow; off = unsubscribed. Following another branch later adds it while subscribed. An unsubscribe link turns the
--   switch off. "Keep me informed" at a registration (keep_me_informed) turns it on.
-- * Members who already said yes become subscribers now.
-- * Privacy notice 1.9 (mailing list, event questions and attendee-list sharing). Everyone confirms again. Applied right
--   before the app with the 1.9 text is published.

CREATE OR REPLACE FUNCTION public.privacy_notice_version() RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$ SELECT '1.9' $$;

-- A member's subscription: confirmed now, following _branches (added to any they already follow). Returns its id.
CREATE FUNCTION public.member_event_updates_subscribe(_user uuid, _branches uuid[]) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _p public.profiles; _sub uuid;
BEGIN
  SELECT * INTO _p FROM public.profiles WHERE id = _user AND deleted_at IS NULL;
  IF NOT FOUND OR _p.email IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.subscribers AS s (email, full_name, consent_at, source, confirmed_at)
  VALUES (lower(btrim(_p.email)), _p.full_name, now(), 'member_registration', now())
  ON CONFLICT (email) DO UPDATE SET confirmed_at = coalesce(s.confirmed_at, now()), unsubscribed_at = NULL,
    consent_at = CASE WHEN s.unsubscribed_at IS NOT NULL OR s.confirmed_at IS NULL THEN now() ELSE s.consent_at END,
    source = CASE WHEN s.unsubscribed_at IS NOT NULL OR s.confirmed_at IS NULL THEN 'member_registration' ELSE s.source END,
    full_name = coalesce(s.full_name, excluded.full_name), updated_at = now()
  RETURNING id INTO _sub;
  UPDATE public.email_outbox SET status = 'cancelled' WHERE subscriber_id = _sub AND template = 'subscriber_confirm' AND status = 'pending';
  INSERT INTO public.subscriber_branches (subscriber_id, branch_id)
  SELECT _sub, b FROM unnest(coalesce(_branches, '{}'::uuid[])) b
  WHERE EXISTS (SELECT 1 FROM public.branches WHERE id = b AND deleted_at IS NULL)
  ON CONFLICT DO NOTHING;
  PERFORM public.subscriber_history_backfill(_sub);
  RETURN _sub;
END $$;

-- The branches a member's switch follows: their branch, or the branches they follow.
CREATE FUNCTION public.member_event_updates_branches(_user uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN p.branch_id IS NOT NULL THEN ARRAY[p.branch_id]
    ELSE ARRAY(SELECT f.branch_id FROM public.user_followed_branches f WHERE f.user_id = _user ORDER BY f.branch_id) END
  FROM public.profiles p WHERE p.id = _user
$$;

CREATE FUNCTION public.member_active_subscriber(_user uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id FROM public.subscribers s JOIN public.profiles p ON s.email = lower(btrim(p.email))
  WHERE p.id = _user AND s.confirmed_at IS NOT NULL AND s.unsubscribed_at IS NULL
$$;

-- The switch: on subscribes (unless already subscribed), off unsubscribes.
CREATE FUNCTION public.consent_preferences_event_updates() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _sub uuid := public.member_active_subscriber(NEW.user_id);
BEGIN
  IF NEW.updates_email_consent THEN
    IF _sub IS NULL THEN
      PERFORM public.member_event_updates_subscribe(NEW.user_id, public.member_event_updates_branches(NEW.user_id));
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD.updates_email_consent AND _sub IS NOT NULL THEN
    PERFORM public.subscriber_unsubscribe(_sub);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER consent_preferences_event_updates AFTER INSERT OR UPDATE OF updates_email_consent ON public.consent_preferences
  FOR EACH ROW EXECUTE FUNCTION public.consent_preferences_event_updates();

-- Following a branch while subscribed adds it.
CREATE FUNCTION public.user_followed_branches_event_updates() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _sub uuid := public.member_active_subscriber(NEW.user_id);
BEGIN
  IF _sub IS NOT NULL AND EXISTS (SELECT 1 FROM public.consent_preferences c WHERE c.user_id = NEW.user_id AND c.updates_email_consent) THEN
    INSERT INTO public.subscriber_branches (subscriber_id, branch_id) VALUES (_sub, NEW.branch_id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER user_followed_branches_event_updates AFTER INSERT ON public.user_followed_branches
  FOR EACH ROW EXECUTE FUNCTION public.user_followed_branches_event_updates();

-- Unsubscribe: as in 20270101090000_mailing_list.sql, and a member's switch turns off.
CREATE OR REPLACE FUNCTION public.subscriber_unsubscribe(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _email text;
BEGIN
  UPDATE public.subscribers SET unsubscribed_at = coalesce(unsubscribed_at, now()), full_name = NULL, updated_at = now() WHERE id = p_id
  RETURNING email INTO _email;
  IF NOT FOUND THEN RAISE EXCEPTION 'Link is no longer valid'; END IF;
  UPDATE public.email_outbox SET status = 'cancelled' WHERE subscriber_id = p_id AND status = 'pending';
  DELETE FROM public.subscriber_branches WHERE subscriber_id = p_id;
  DELETE FROM public.subscriber_tags WHERE subscriber_id = p_id;
  DELETE FROM public.subscriber_events WHERE subscriber_id = p_id;
  UPDATE public.consent_preferences SET updates_email_consent = false, updates_email_consent_changed_at = now(), updated_at = now()
  WHERE updates_email_consent AND user_id IN (SELECT id FROM public.profiles WHERE lower(btrim(email)) = _email);
  RETURN jsonb_build_object('state', 'unsubscribed');
END $$;

-- "Keep me informed" at a registration: as in 20270101090000_mailing_list.sql, and the profile switch turns on.
CREATE OR REPLACE FUNCTION public.keep_me_informed(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _e public.events; _p public.profiles; _branches uuid[];
BEGIN
  PERFORM public.require_privacy_accepted();
  SELECT * INTO _p FROM public.profiles WHERE id = auth.uid() AND status = 'active' AND deleted_at IS NULL;
  IF NOT FOUND OR _p.email IS NULL THEN RAISE EXCEPTION 'Not allowed'; END IF;
  SELECT * INTO _e FROM public.events WHERE id = p_event;
  IF NOT FOUND OR NOT public.is_public_event(_e) OR _e.past_record THEN RAISE EXCEPTION 'Event not found'; END IF;
  _branches := public.keep_informed_branches(_e, _p.branch_id);
  IF cardinality(_branches) = 0 THEN _branches := public.member_event_updates_branches(_p.id); END IF;
  IF cardinality(coalesce(_branches, '{}'::uuid[])) = 0 THEN RAISE EXCEPTION 'Please choose a branch'; END IF;
  PERFORM public.member_event_updates_subscribe(_p.id, _branches);
  INSERT INTO public.consent_preferences AS c (user_id, updates_email_consent, updates_email_consent_changed_at)
  VALUES (_p.id, true, now())
  ON CONFLICT (user_id) DO UPDATE SET updates_email_consent = true,
    updates_email_consent_changed_at = CASE WHEN c.updates_email_consent THEN c.updates_email_consent_changed_at ELSE now() END,
    updated_at = now();
  RETURN jsonb_build_object('subscribed', true, 'branches', cardinality(_branches));
END $$;

-- Members who already said yes.
SELECT public.member_event_updates_subscribe(c.user_id, public.member_event_updates_branches(c.user_id))
FROM public.consent_preferences c JOIN public.profiles p ON p.id = c.user_id
WHERE c.updates_email_consent AND p.status = 'active' AND p.deleted_at IS NULL AND public.member_active_subscriber(c.user_id) IS NULL;

REVOKE ALL ON FUNCTION public.member_event_updates_subscribe(uuid, uuid[]), public.member_event_updates_branches(uuid),
  public.member_active_subscriber(uuid), public.consent_preferences_event_updates(), public.user_followed_branches_event_updates()
FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.subscriber_unsubscribe(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.subscriber_unsubscribe(uuid) TO service_role;
