# Email

The hub sends its emails from one queue, `email_outbox`, through the [Brevo](https://www.brevo.com) transactional
API. Everything stays on free tiers: Brevo's free plan allows **300 emails a day**, and the sender never goes over it.

## What is sent

| Template | When | Recipient | Calendar file |
| --- | --- | --- | --- |
| `guest_confirm` | a guest registers for a public event | the guest | none (no seat yet) |
| `registration_confirmed` | registered, waitlisted, promoted from the waitlist, or a guest registers again (resent) | member or confirmed guest | `METHOD:REQUEST` (not for the waitlist) |
| `event_update` | a published public event's time or place changes (also "To be announced" → a real place) | registered and waitlisted | `METHOD:REQUEST`, same UID, new SEQUENCE (not for the waitlist) |
| `event_reminder` | two London days before the start (`when: two_days`), and on the morning of the event (`when: today`, for people registered before that day); not when the organiser turned reminders off on the attendees page (`events.reminders_enabled`) | registered (not waitlisted) | `METHOD:REQUEST`, same UID and SEQUENCE; plus a map link (in-person) and "Add to Google Calendar" |
| `event_thank_you` / `event_no_show` | queued by `enqueue_post_event_emails()` (called by `enqueue_event_reminders()`) once the event ended 6 hours ago (up to 3 days); only while `app_flags.post_event_emails` is on, and per event unless the organiser turned it off (`events.thank_you_email_enabled` / `no_show_email_enabled`) | attended (thank-you) or no_show; walk-ins only with an email | none; the branch's donate link (Profile → Branch settings, `branches.donate_url`) else `/e/donate`, the landing gallery when the event has gallery photos (thank-you), the feedback form's signed link `/e/feedback?t=` (thank-you; link purpose `feedback`, open from the end until 14 days after), up to 3 next public events (no-show); read at send time from `email_post_event_context` |
| `registration_cancelled` | the person cancels | member or guest | `METHOD:CANCEL`, SEQUENCE + 1 |
| `event_cancelled` | the event is cancelled or removed | registered and waitlisted | `METHOD:CANCEL` (not for the waitlist) |
| `subscriber_confirm` | "Get event updates" (double opt-in) | the subscriber | none |
| `event_announcement` | a manager announces an upcoming public event | confirmed subscribers in the target | none |
| `event_announcement_test` | "Send me a test" in the Announce dialog (at most 5 an hour) | the manager only; subject and heading start "[Test]" | none |
| `task_reminder` | task reminders (`docs/tasks.md`) | the assignee | none |
| `notice` | at once: a task assigned to me, a mention, a meeting invitation, requests waiting for my review; for volunteers also meeting changes and cancellations, decisions on their requests, role and Core team changes (`docs/notifications.md`) | the member | none |
| `daily_digest` | 08:00 London, when the member has new unread notices of daily-summary types (`docs/notifications.md`); never for volunteers | the member (not volunteers) | none |

Event emails go only to public events (not meetings, not past-event records). The database queues them with
triggers; the sender renders them **at send time** from the current data, so an email always shows the latest time
and place. Every email is in English or Turkish (`src/lib/email/templates.ts`), read at send time: members get their
`preferred_language` (notice emails through `notice_email_context`; type names come from the app's locale files);
guests the language of the site when they registered (`event_guests.language`); subscribers the language they
subscribed in (`subscribers.language`), else a member's with the same address, else their latest guest registration's.
Unknown means English. Calendar files stay in English. Each has a branded HTML part (inline CSS, real
text with a heading, no images) and a plain-text part. Times are Europe/London.

- **Guests** get signed links (`src/lib/email/links.server.ts`): `/e/confirm` (valid 48 hours) and `/e/cancel`
  (shown until the event starts). **Members** get a link to `/events/<id>` in the app and the same signed
  "Can't make it?" `/e/cancel` link (no sign-in needed; cancelling needs a click on the page, never on load). A seat
  freed by a cancel goes to the first on the waitlist, who gets a "you have a place" confirmation.
- **QR check-in**: confirmations and reminders of a place at an in-person event show a QR code: an image from
  `/api/public/ticket-qr?t=<code>`, where the code is a signed registration id (purpose `check-in`, drawn only when the
  signature is valid, no database read). Members also see it on the event page ("Show my QR code"). Scan mode on the
  attendees page (organisers and shared people, after the start) reads it with the camera or as typed text and checks
  the person in through `mark_attendance` (`scanCheckIn` in `src/lib/event-managers.functions.ts`).
- **Online events**: the joining link is never in an email or calendar file; the place reads "Online — the organisers
  will share the joining details".
- **Calendar files** (`src/lib/email/ics.ts`): UID `<registration id>@dialoguesociety-hub` (one entry per attendee and
  event; the registration row is reused when someone registers again), SEQUENCE from `events.ics_sequence`, which the
  database bumps on every time/place change and on cancel.
- **Member notice emails**: `notice` is rendered from the notice itself at send time (title, actor, link to the item
  on `APP_URL`); it is skipped when the notice was read or removed meanwhile, or the type's email was turned off.
  `daily_digest`: at most one per member and London day, never empty, the counts per kind of the unread notices since
  the last one (`payload {count, kinds, types, day}`) and a button to `/notifications`.
- **Stop links** (`src/lib/email/links.server.ts`): every member notice email carries a signed link
  `/e/notices?t=<user>.<type>.<expiry day>.<signature>` (HMAC with `EMAIL_LINK_SECRET`, never stored, valid 60 days)
  that turns that type's emails off without signing in (a click on the page confirms; `notice_email_unsubscribe`,
  service role only), the `List-Unsubscribe` / `List-Unsubscribe-Post` headers for `notice` and `task_reminder`
  (`POST /api/public/notice-unsubscribe?t=`; Brevo's `headers` field), and a link to `/profile#notifications`. The
  daily summary has one stop link per type in it and no `List-Unsubscribe` header (it covers several types).
- **Announcements** carry an unsubscribe link (`/updates/unsubscribe`) and `List-Unsubscribe` /
  `List-Unsubscribe-Post` headers pointing at the one-click endpoint `POST /api/public/unsubscribe?t=…`.

## Sending

`flushOutbox()` in `src/lib/email/outbox.server.ts` claims rows with `claim_email_batch`, renders them and sends them:

- **Priorities** (`email_priority`, lower first; oldest first within one):
  1. transactional: guest and subscriber confirmations, registration confirmations, event updates and cancellations;
  2. member notice emails (`notice`);
  3. reminders: `task_reminder` and `event_reminder` (event reminders are queued two days ahead, so a delay still
     reaches people before the event);
  4. announcements (`event_announcement`);
  5. the daily summary (`daily_digest`), lowest: it may slip to the next day.
- **Reserve for Supabase Auth**: sign-up confirmations and password resets are sent by Supabase Auth through the same
  Brevo account and share its 300 a day. The app never uses all of it: it stops at `email_daily_limit()` = **280**
  a London day, leaving 20 for Auth. Change it in that one function (`email_provider_daily_limit()` = 300 is only used
  in the warning text).
- **Warning at 250**: when the app has sent `email_budget_warning_at()` = 250 in a London day, National Coordinators
  and Branch Managers get one in-app notice that day (`email_budget_warning`, `docs/notifications.md`).
- **Daily limit**: 280 per London day (`email_daily_limit()`, the reserve above), counting sent and in-flight rows. Whatever does not fit
  stays pending for the next run or the next day.
- **Results**: `finish_email` marks a row `sent`, `skipped` (no longer applies: unsubscribed, cancelled, event closed,
  or the recipient is rejected by Brevo) or `retry` (rate limit, Brevo error, network: back-off of attempts × 10 minutes;
  `failed` after 5 attempts). A crashed run's claims return after 15 minutes.
- **When it runs**:
  - right after a member action that queues notice emails (task create/edit, task groups, meetings and invitees,
    task notes with mentions, task/meeting/event requests, accepting or approving a request): up to 60 emails of
    priorities 1–2
    (`flushNoticeEmails`, `src/lib/notice-emails.server.ts`, which sends the same notices' push notifications alongside,
    `docs/push.md`); anything else waits for the outbox tick;
  - right after an action, for its transactional emails (member register/cancel, guest and subscriber forms, event
    changes; announcements send up to 50 at once);
  - **every minute, from the outbox tick** (pg_cron job `outbox-flush` → `public.outbox_flush_tick()` → `POST
    /api/public/outbox-flush` with `SCHEDULED_JOBS_SECRET`, only while something is due: `public.outbox_flush_due()`):
    up to 300 emails of **every priority** (so reminders, announcements and the daily summaries, priorities 3–5, which
    pg_cron queues with `run_task_reminders` / `run_notification_digest`), within the daily limit and in priority order,
    side by side with the waiting push notifications (which never count toward the email limit); each part about 10
    seconds. This replaces the GitHub workflow as the sender of priorities 3–5. Setup and checks: `docs/push.md`
    "Production setup / troubleshooting";
  - the queueing runs on pg_cron: `notification-digest` (daily summaries, from 08:00 London), `task-reminders` (from
    09:00 London) and `event-reminders` (`enqueue_event_reminders()`, 2 days before and the morning reminders of the day (first run 07:20 UTC), at :20 past 07, 08, 09, 13 and
    18 UTC); all idempotent. Announcements over the daily limit continue the next day. Announcements also have their own cap of 150 a London day
  (`email_announcement_daily_limit()`); the Announce dialog shows how many days a send takes (docs/mailing-list.md).
  - by hand only, the "Task reminders" GitHub workflow (`/api/public/task-reminders`, manual fallback with
    `SCHEDULED_JOBS_SECRET`): it queues the same summaries and reminders, then sends up to 300 of every priority and
    the waiting push notifications.
- Each call is bounded (at most 300 rows, about 20 seconds) and never throws. Logs contain only template names and
  error codes, never addresses or content.

## Configuration (server environment, never `VITE_*`)

| Variable | Required | Meaning |
| --- | --- | --- |
| `BREVO_API_KEY` | yes, to send | Brevo API key (SMTP & API → API keys). |
| `EMAIL_FROM` | yes, to send | Sender, `Dialogue Society <events@example.org>` or a bare address; must be a sender verified in Brevo (authenticate the domain with SPF/DKIM there). |
| `APP_URL` | recommended | Public origin for links in emails, e.g. `https://hub.example.org`. Without it the request origin is used. |
| `EMAIL_LINK_SECRET` | optional | Secret for signed email links. Without it a secret is derived from the service role key; rotating either invalidates links already sent. |
| `EMAIL_TRANSPORT` | tests only | `capture`: render and store instead of sending (below). |

Without `BREVO_API_KEY` or `EMAIL_FROM`, nothing is claimed: the rows stay `pending` (no attempt is used, nothing is
marked failed) and go out once the sender is configured (subject to the daily limit and the usual skip rules). The
outbox tick then logs `[email] flush skipped: BREVO_API_KEY or EMAIL_FROM not set` once per call and answers
`"email": "not_configured"`; while such rows wait, pg_cron keeps calling the tick every minute (a cheap no-op).

## Capture mode (tests)

The e2e app server (`e2e/setup/start-app.ts`) runs with `EMAIL_TRANSPORT=capture`, a fixed `EMAIL_LINK_SECRET` and
`APP_URL` set to the app's base URL. A claimed email is rendered and stored on its row with `capture_email`
(`payload.captured`: to, subject, text, html, attachments with the `.ics` text) and counts as sent. No Brevo key or
GitHub secret is needed. Tests read emails with `e2e/api/outbox.ts` (`waitForEmail`, `linkFrom`, `icsFrom`,
`triggerScheduledRun`); the scheduled routes use the fixed test `SCHEDULED_JOBS_SECRET` from `e2e/setup/email-capture.ts`.

## Retention

`purge_guest_data()` (nightly: pg_cron `purge-guest-data`, and again from `/api/public/cleanup-deleted-events`, which
pg_cron `recycle-bin-cleanup` calls nightly) deletes guest registrations 12 months after the event ended, unconfirmed guests
after 48 hours, unconfirmed subscribers after 7 days, finished outbox rows after 30 days and rate-limit windows after
2 days.
