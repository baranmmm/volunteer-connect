# Mailing list

Event updates by email for people who follow a branch. Schema and rules: `20270101090000_mailing_list.sql`,
`20270101090100_mailing_list_full_control.sql`, `20270102090000_mailing_list_members.sql`; database tests:
`src/test/mailing-list-db.test.ts`; e2e: `e2e/tests/ui/mailing-list.spec.ts`.

## Who is on a branch's list

A **contact** is a confirmed subscriber (`subscribers`, not unsubscribed) who follows the branch
(`subscriber_branches`). People join in three ways (`subscribers.source`):

- `landing`: "Get event updates" on the public pages. A branch is required (there is no "any branch"); double opt-in.
- `event_registration`: a guest ticks "Keep me informed" when registering. The branch is the event's branch, every
  branch of the event's region, or (national events) the branch the guest picks. Confirmed with the registration.
- `member_registration`: a member ticks "Keep me informed" when registering, or turns on Profile > "Email me about
  upcoming events". The switch **is** the subscription: on = subscribed (their branch, or the branches they follow;
  following another branch later adds it), off = unsubscribed. An unsubscribe link turns the switch off.

Each contact's history (`subscriber_events`) holds the public events they registered for or attended, kept by a
trigger on `event_registrations`. Answers to event questions are read from `registration_answers`. Unsubscribing
deletes their branches, tags and history.

## Branch Managers (`/mailing-list`)

An active Branch Manager (`mailing_branch()`) has full control of their branch's list:

- **Contacts**: search by name or email, filter (the segment builder), open a contact (edit the name, tag them,
  their events with answers, who added each tag), remove a contact from the branch's list (they keep their other
  branches), export the filtered list as CSV (UTF-8 with a BOM).
- **Tags**: any name (1–40 characters), at most 100 a branch. Deleting a tag also removes it from saved segments.
- **Segments**: saved filters (at most 50 a branch). Every condition must match: tags (any of / none of), how they
  joined, joined between dates, registered for or attended any of some public events (any branch), attended at least
  N events, attended an event since a date, follows any of some branches, answers to event questions (an option,
  "Other", yes/no, or text contains; up to 10).

Regional Directors and National Coordinators see only the number of contacts per branch (`get_mailing_counts`).

## Announcing (event page > "Announce to subscribers")

- **Branch Managers** send to their branch's whole list or a saved segment (`announce_event_to_segment`). The preview
  (a dry run) shows new recipients, how many already got this event's announcement (each contact gets it once), the
  days the send takes and its last day, and a warning when the last day is not before the event's day.
- **Regional Directors / NCs** keep the branch / region / everyone targets (`announce_event`).
- **Send me a test** (`queue_announcement_test`): the announcement to the manager only, marked "[Test]".
- **Send log** (`get_event_announcements`): each send with its target or segment name, who sent it and progress
  (sent, waiting, skipped, failed), updated by a trigger on `email_outbox`.

Sending: at most 150 announcement emails a London day (`email_announcement_daily_limit()`), inside the 300 a day of
every email (docs/email.md); the rest wait for the next day.
