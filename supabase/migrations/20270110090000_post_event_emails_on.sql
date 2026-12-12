-- Post-event emails: on. The thank-you and "Sorry we missed you" templates are live in the app (#165), so the
-- reminders job may now queue them (enqueue_post_event_emails, gated by app_flags since 20270109090100).
-- Events that ended between 6 hours and 3 days before the next reminders run are included, once each (dedupe key);
-- organisers can still turn either email off per event on the attendees page.
UPDATE public.app_flags SET enabled = true, updated_at = now() WHERE key = 'post_event_emails';
