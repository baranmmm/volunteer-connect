-- The home page (/) footer and "Stay connected" (request 2, PR A): per-branch public details, edited in Branch settings.
-- * branches.charity_number, contact_email and five social links (Facebook, Instagram, X, YouTube, LinkedIn: https on
--   the network's own host). Empty means not shown: no charity number appears until one is entered.
-- * get_branch_settings returns them; set_branch_public_info (the branch's BM or the region's RD, as the donate link)
--   sets the keys it is given (empty clears).
-- * public_branch_home(name): the home branch's public details for the server-rendered home page (service role only,
--   as public_landing_data). Nothing personal: name, donate link, charity number, contact email, social links.

ALTER TABLE public.branches
  ADD COLUMN charity_number text
    CONSTRAINT branches_charity_number_check CHECK (charity_number IS NULL OR charity_number ~ '^[A-Za-z0-9][A-Za-z0-9 /-]{0,29}$'),
  ADD COLUMN contact_email text
    CONSTRAINT branches_contact_email_check CHECK (contact_email IS NULL OR (char_length(contact_email) <= 254
      AND contact_email ~ '^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$')),
  ADD COLUMN facebook_url text
    CONSTRAINT branches_facebook_url_check CHECK (facebook_url IS NULL OR (char_length(facebook_url) <= 500
      AND facebook_url ~* '^https://([a-z0-9-]+\.)*facebook\.com(/[^\s]*)?$')),
  ADD COLUMN instagram_url text
    CONSTRAINT branches_instagram_url_check CHECK (instagram_url IS NULL OR (char_length(instagram_url) <= 500
      AND instagram_url ~* '^https://([a-z0-9-]+\.)*instagram\.com(/[^\s]*)?$')),
  ADD COLUMN x_url text
    CONSTRAINT branches_x_url_check CHECK (x_url IS NULL OR (char_length(x_url) <= 500
      AND x_url ~* '^https://([a-z0-9-]+\.)*(x|twitter)\.com(/[^\s]*)?$')),
  ADD COLUMN youtube_url text
    CONSTRAINT branches_youtube_url_check CHECK (youtube_url IS NULL OR (char_length(youtube_url) <= 500
      AND youtube_url ~* '^https://(([a-z0-9-]+\.)*youtube\.com|youtu\.be)(/[^\s]*)?$')),
  ADD COLUMN linkedin_url text
    CONSTRAINT branches_linkedin_url_check CHECK (linkedin_url IS NULL OR (char_length(linkedin_url) <= 500
      AND linkedin_url ~* '^https://([a-z0-9-]+\.)*linkedin\.com(/[^\s]*)?$'));

-- The public details of a branch row (the settings and the home page share it).
CREATE FUNCTION public.branch_public_info_json(_b public.branches) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT jsonb_build_object('donate_url', _b.donate_url, 'charity_number', _b.charity_number,
    'contact_email', _b.contact_email, 'facebook_url', _b.facebook_url, 'instagram_url', _b.instagram_url,
    'x_url', _b.x_url, 'youtube_url', _b.youtube_url, 'linkedin_url', _b.linkedin_url)
$$;

CREATE OR REPLACE FUNCTION public.get_branch_settings(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _b public.branches;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  SELECT * INTO _b FROM public.branches WHERE id = p_branch AND deleted_at IS NULL;
  IF NOT FOUND OR NOT public.can_manage_event_scope('branch', _b.id, _b.region_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  RETURN jsonb_build_object('branch_id', _b.id, 'name', _b.name) || public.branch_public_info_json(_b);
END $$;

-- Sets the keys present in p (charity_number, contact_email, facebook_url, instagram_url, x_url, youtube_url,
-- linkedin_url); an empty value clears one. The donate link keeps its own function.
CREATE FUNCTION public.set_branch_public_info(p_branch uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _b public.branches;
  _v text;
  _k text;
BEGIN
  PERFORM public.require_privacy_accepted();
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'Invalid input'; END IF;
  SELECT * INTO _b FROM public.branches WHERE id = p_branch AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_event_scope('branch', _b.id, _b.region_id) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  FOR _k IN SELECT jsonb_object_keys(p) LOOP
    IF _k NOT IN ('charity_number', 'contact_email', 'facebook_url', 'instagram_url', 'x_url', 'youtube_url', 'linkedin_url') THEN
      RAISE EXCEPTION 'Invalid input';
    END IF;
  END LOOP;

  IF p ? 'charity_number' THEN
    _v := nullif(btrim(coalesce(p->>'charity_number', '')), '');
    IF _v IS NOT NULL AND _v !~ '^[A-Za-z0-9][A-Za-z0-9 /-]{0,29}$' THEN RAISE EXCEPTION 'Invalid charity number'; END IF;
    _b.charity_number := _v;
  END IF;
  IF p ? 'contact_email' THEN
    _v := lower(nullif(btrim(coalesce(p->>'contact_email', '')), ''));
    IF _v IS NOT NULL AND (char_length(_v) > 254 OR _v !~ '^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$') THEN
      RAISE EXCEPTION 'Invalid contact email';
    END IF;
    _b.contact_email := _v;
  END IF;
  IF p ? 'facebook_url' THEN
    _v := nullif(btrim(coalesce(p->>'facebook_url', '')), '');
    IF _v IS NOT NULL AND (char_length(_v) > 500 OR _v !~* '^https://([a-z0-9-]+\.)*facebook\.com(/[^\s]*)?$') THEN
      RAISE EXCEPTION 'Invalid social link';
    END IF;
    _b.facebook_url := _v;
  END IF;
  IF p ? 'instagram_url' THEN
    _v := nullif(btrim(coalesce(p->>'instagram_url', '')), '');
    IF _v IS NOT NULL AND (char_length(_v) > 500 OR _v !~* '^https://([a-z0-9-]+\.)*instagram\.com(/[^\s]*)?$') THEN
      RAISE EXCEPTION 'Invalid social link';
    END IF;
    _b.instagram_url := _v;
  END IF;
  IF p ? 'x_url' THEN
    _v := nullif(btrim(coalesce(p->>'x_url', '')), '');
    IF _v IS NOT NULL AND (char_length(_v) > 500 OR _v !~* '^https://([a-z0-9-]+\.)*(x|twitter)\.com(/[^\s]*)?$') THEN
      RAISE EXCEPTION 'Invalid social link';
    END IF;
    _b.x_url := _v;
  END IF;
  IF p ? 'youtube_url' THEN
    _v := nullif(btrim(coalesce(p->>'youtube_url', '')), '');
    IF _v IS NOT NULL AND (char_length(_v) > 500 OR _v !~* '^https://(([a-z0-9-]+\.)*youtube\.com|youtu\.be)(/[^\s]*)?$') THEN
      RAISE EXCEPTION 'Invalid social link';
    END IF;
    _b.youtube_url := _v;
  END IF;
  IF p ? 'linkedin_url' THEN
    _v := nullif(btrim(coalesce(p->>'linkedin_url', '')), '');
    IF _v IS NOT NULL AND (char_length(_v) > 500 OR _v !~* '^https://([a-z0-9-]+\.)*linkedin\.com(/[^\s]*)?$') THEN
      RAISE EXCEPTION 'Invalid social link';
    END IF;
    _b.linkedin_url := _v;
  END IF;

  UPDATE public.branches SET charity_number = _b.charity_number, contact_email = _b.contact_email,
    facebook_url = _b.facebook_url, instagram_url = _b.instagram_url, x_url = _b.x_url,
    youtube_url = _b.youtube_url, linkedin_url = _b.linkedin_url
  WHERE id = p_branch;
  RETURN public.get_branch_settings(p_branch);
END $$;

-- The home page's branch (by name, case-insensitive; a deleted branch is none): its public details, or NULL.
CREATE FUNCTION public.public_branch_home(p_name text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('branch_id', b.id, 'name', b.name) || public.branch_public_info_json(b)
  FROM public.branches b
  WHERE lower(b.name) = lower(btrim(p_name)) AND b.deleted_at IS NULL
  ORDER BY b.id LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.branch_public_info_json(public.branches) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.public_branch_home(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.public_branch_home(text) TO service_role;
REVOKE ALL ON FUNCTION public.get_branch_settings(uuid), public.set_branch_public_info(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_branch_settings(uuid), public.set_branch_public_info(uuid, jsonb) TO authenticated;
