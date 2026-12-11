-- Event, guest and subscriber emails in English or Turkish (registration improvements, phase 1).
-- The language a guest registered in and a subscriber subscribed in (the site's language at the time). Set by the
-- server functions after guest_register / subscriber_signup (service role); read by the email sender at send time.
-- Members use profiles.preferred_language. NULL (older rows) means English.
-- Additive: two nullable columns, no function or policy changes (both tables stay server-only).

ALTER TABLE public.event_guests ADD COLUMN language text CHECK (language IN ('en', 'tr'));
ALTER TABLE public.subscribers ADD COLUMN language text CHECK (language IN ('en', 'tr'));
