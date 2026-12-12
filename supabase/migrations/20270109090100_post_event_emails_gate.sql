-- Post-event emails, gated: the deployed app skips email templates it does not know (and the dedupe key stops them
-- being queued again), so nothing is queued until the app that renders event_thank_you / event_no_show is live.
-- * app_flags: server-side switches (RLS on, no client grants). 'post_event_emails' starts off; a later migration turns
--   it on once the code is published.
-- * enqueue_post_event_emails: as in 20270109090000, returning 0 while the flag is off.

CREATE TABLE public.app_flags (
  key text PRIMARY KEY CHECK (key ~ '^[a-z_]{1,60}$'),
  enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_flags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_flags FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_flags TO service_role;
INSERT INTO public.app_flags (key, enabled) VALUES ('post_event_emails', false);

CREATE OR REPLACE FUNCTION public.enqueue_post_event_emails() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _n integer := 0; _x record;
BEGIN
  -- Off until the app that renders these emails is live (the sender skips templates it does not know).
  IF NOT coalesce((SELECT enabled FROM public.app_flags WHERE key = 'post_event_emails'), false) THEN RETURN 0; END IF;
  FOR _x IN
    SELECT r.id, r.event_id, CASE r.status WHEN 'attended' THEN 'event_thank_you' ELSE 'event_no_show' END AS template
    FROM public.events e JOIN public.event_registrations r ON r.event_id = e.id
    WHERE public.event_sends_emails(e) AND e.status = 'published' AND e.deleted_at IS NULL
      AND public.event_ends(e) <= now() - interval '6 hours' AND public.event_ends(e) > now() - interval '3 days'
      AND ((r.status = 'attended' AND e.thank_you_email_enabled) OR (r.status = 'no_show' AND e.no_show_email_enabled))
      AND public.registration_reachable(r)
    ORDER BY r.id
  LOOP
    IF public.enqueue_email(_x.template, _x.id, NULL, _x.event_id, '{}'::jsonb, _x.template || ':' || _x.id) IS NOT NULL THEN
      _n := _n + 1;
    END IF;
  END LOOP;
  RETURN _n;
END $$;
