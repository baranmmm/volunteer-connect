# Meetings

Meetings belong to a scope: a **branch**, a **region** or **national**. The database enforces every rule below through
RLS and SECURITY DEFINER RPCs (`supabase/migrations/20261125090200_meetings.sql`, then
`20261126090000_meeting_calendar_link.sql` and `20261126090100_recurring_meetings.sql`). The screens only reflect those
rules. Followers have no access to meetings or meeting requests.

## One calendar

Every meeting is also a calendar entry: `meetings.event_id` links it to an event with the category `meeting`.
- The entry is members-only, has no registration, capacity or waitlist, and is visible to exactly the people who can
  see the meeting. It never appears in `get_public_events`, `get_public_event` or the ICS feed, and upcoming-event
  counts leave it out.
- Title, description, start/end, place and cancellation are mirrored both ways by triggers in the same transaction.
- Deleting and restoring go through the meeting: its entry disappears and comes back with it. Deleting the entry
  directly is refused.
- The meeting page links to its entry ("Open in calendar", `/events/<event_id>`).

## Visibility

Only these people can see a meeting:
- the **creator**;
- the **invitees**;
- for a branch meeting for **All volunteers** or **Core team only**, the people that audience includes (below);
- for a branch meeting, the branch's **trustees** (read only);
- the **managers of its scope**:
  - branch meeting: the branch's Branch Manager and the region's Regional Director;
  - region meeting: the Regional Director;
  - national meeting: National Coordinators.

Everyone else gets nothing. This applies to:
- the `meetings` rows and the agenda, decision, invitee and file rows;
- the RPCs, counts and files;
- dashboard cards.

Meetings never appear on the public `/events` pages or the ICS feed.

### Who is it for? (Core team)

Migration `20261226090100_core_team_meeting_audience.sql`. Every **branch** meeting has `audience`: `all` (All
volunteers) or `core` (Core team only), or `private` (Only me, below). Since `20270115090000` the choice is optional:
a new branch meeting starts on All volunteers and a branch meeting saved without one is stored as `all`; invitees are
optional for every role. Recurring occurrences copy it. Region and national meetings keep `NULL` (or `private`).

- **The Core team** is a per-person, branch-level flag (`profiles.core_team`), only for volunteers and trustees. The
  branch's BM or the region's RD sets it on the user page (`set_core_team`, audited `core_team_change`, the person gets
  a `core_team_changed` notice). It is cleared on a branch move or a role change to anything else. Neutral wording
  only; nothing about nationality or ethnicity is recorded.
- **Core team only** (`core`, and `NULL` on a branch meeting, which counts as Core team only until a manager chooses):
  seen by the creator and invitees only while they are Core team eligible (`core_eligible`: a volunteer with the flag,
  any trustee or BM of the branch, the region's RD), the branch's trustees, and the managers of its scope. Someone
  taken out of the Core team keeps the invitee row but loses the meeting.
- Only Core team eligible people may create or keep a Core team only meeting (`list_meeting_people.core_ok`; the
  form hides the picker for it since `20270118090000`). New invitees who are not eligible are refused ("Only Core team members can be
  invited to this meeting"). Switching to Core team only with outsiders invited is refused by `update_meeting`
  ("Some invitees are not in the Core team"); the form lists them and removes them after confirmation.
- **Decisions and tasks** of a Core team only meeting follow the meeting (`work_core_only`, `work_source_open_to`):
  hidden from other volunteers on every task list, board, calendar, dashboard count, task file and notice. A person
  directly assigned to such a task still sees the task, without the meeting or decision (`task_json.team_meeting`,
  shown as "From a team meeting"). A copy of the decision in a non-deleted All volunteers meeting opens its tasks to
  the branch. "@all" groups from a Core team only decision include only eligible people.
- **Carry-over** from a Core team only meeting into an All volunteers one needs `p_open_to_all` ("Confirm making these
  decisions visible to all volunteers"); the UI asks first. Carrying into a Core team only meeting needs nothing.
- **Existing meetings** saved before the choice existed (`NULL` on a branch meeting) stay Core team only; editing one
  preselects Core team only. The banner that asked managers to choose is gone (`list_meetings_needing_audience` returns
  nothing; `set_meeting_audience` is unused).
- Test ids: `<form>-audience` (fieldset, data-value) with `-audience-all|core|private`, and `-audience-none|private`
  for region and national meetings (`meeting-form`, `event-form-meeting`), `<form>-invitees-none`,
  `meeting-form-core-remove` (+ `-names`),
  `meeting-form-carry-open`, `meeting-add-from-open-all`, `meeting-card-core`, `meeting-core`,
  `meeting-form-carry-meeting-core`; users
  `users-row-core-badge`, `users-filter-core`, `user-details-core-team-button` (data-core), `user-details-core-team`,
  `user-details-core-badge`; tasks `task-panel-team-meeting`, section kind `team`.

### The audience includes the people

Migration `20270118090000_meetings_audience_includes_people.sql`. An All volunteers or Core team only branch meeting
is seen by everyone it is for, invited by name or not (`meeting_rule_includes`, added to `can_view_meeting`, so lists,
counts, the calendar, tasks and files follow):
- `all`: every active member of the branch from Volunteer up (trustees and managers included) and the region's RDs;
- `core`: every Core team eligible person (`core_eligible`).
A branch meeting with a blank audience (`NULL`, saved before audiences) and `private` meetings are unchanged. Edit
rights and file uploads stay with the creator, the managers and the invitees named in the meeting.

- **Invitations:** when the meeting is created, or its audience is switched so that it includes more people, everyone
  the rule newly includes gets one `meeting_invited` (one per recurring series; never for past meetings; nothing to
  people who lose access). People who join the branch later just see upcoming meetings, without an invitation.
- **Changes** (time, place, link) reach the people included only by the rule in the app only
  (`payload.in_app_only`: no email, no daily summary line, no push). **Cancellations** reach them as usual. Invitees
  named in the meeting and guests keep the behaviour below.
- **Email budget:** invitation emails to people included by the rule are `bulk` (priority 3) and wait while fewer than
  `email_bulk_reserve()` (60) of the day's emails are left, so registration and other emails go first; they are sent
  by the every-minute flush, or the next London day.
- **The form** hides the invitee picker for All volunteers and Core team only and says who is included
  (`get_meeting_audience_count`, the caller not counted): "All 14 volunteers of Medway will be invited" (new meeting
  or changed audience) or "... can see it" (unchanged). Invitees named earlier stay invited ("2 people invited by
  name stay invited"). The meeting page shows the same line from `get_meeting.audience_count`.
- **Cards** show "Invited" only to invitees named in the meeting; people included by the rule see an "All volunteers"
  or "Core team" marker instead (`meeting_json.included`), and the meeting page says "Open to all volunteers of the
  branch" / "Open to the branch's Core team".
- Test ids: `<form>-reach` (data-count, data-audience; `meeting-form-reach`, `event-form-meeting-reach`),
  `<form>-invitees-kept` (data-count), `meeting-reach`, `meeting-card-included` (data-audience), `meeting-included`.

### Only me (private)

Migration `20270115090000_meetings_private_and_guests.sql`. `audience = 'private'` on any scope: only the creator and
the invitees see the meeting (`can_view_meeting`), never the scope's managers or trustees, and only the creator edits,
cancels or deletes it (`can_edit_meeting`). Only the creator can make a meeting private ("Only the person who created
this meeting can make it private"). Its decisions and tasks follow it (`work_private`): seen by the task's creator,
its assignees and the meeting's creator; no "@all" groups ("Tasks from a private meeting cannot be assigned to a
group"), and the task form preselects the creator. Carry-over from a private meeting goes only into a private
meeting (the form says so first). The Recycle Bin hides other people's private meetings and tasks; a volunteer has no
Recycle Bin, so deleting their private meeting says "This private meeting cannot be restored". Test ids:
`meeting-private`, `meeting-card-private`, `meeting-delete-private-note`, `meeting-scope-note`.

### Guests from outside

`meeting_guests` (RLS on, no client grants): people without an account, added in the form under "Add a person from
outside": name (required), organisation and email (optional). Enter in any field adds the row; each row can be
removed. The form sends the whole list (`p.guests`, at most 100; guests left out are removed). Guests have no access
and are never task assignees. `get_meeting` returns them for everyone who sees the meeting, with the email and
`invited_at` only for editors.

- **Emails** (English, single sender, the branch or region named in the text; attendee privacy notice 1.4): the
  "Send them an email invitation" box (off by default, only with an email) queues `meeting_guest_invite` with an
  `.ics` (UID `meeting-guest-<id>`); a guest already invited at that address shows "Invitation sent" instead. After
  a date, time or place change, invited guests get "Updated: …" (the same template, `updated`). Cancelling the meeting
  or moving it to the Recycle Bin sends `meeting_guest_cancelled` (a snapshot, CANCEL `.ics`); restoring does not
  invite again. The online link goes only in the email body. Recurring copies get the guests without invitations.
  Edits of a series ("following" / "all") change guests only on the meeting edited.
- The meeting page lists guests next to the invitees with a "Guest" badge (`meeting-guests`, `meeting-guest`
  data-guest-id, `meeting-guest-badge`, `meeting-guest-organisation`, `meeting-guest-email`). Form test ids:
  `<form>-guests` (data-count), `-guests-name|organisation|email|add|error`, `-guests-row` (data-guest-name) with
  `-row-invite`, `-row-invited`, `-row-remove`.

## Who can do what

Trustees (`docs/roles.md#trustees`) see every meeting of their own branch (branch scope; `can_view_meeting`,
`20261210090300_trustee_branch_meetings.sql`), read only: the agenda, decisions, files, invitees and the calendar entry.
Region and national meetings only when they created them or are invited, as for volunteers. They create and edit
nothing (no edit, status, invitees, agenda, decisions, files or carry-over). Only the managers of the
meeting's scope (the branch's Branch Manager, the region's Regional Director) invite them (`meeting_invitee_ok`, also
for a series edit); volunteers' invitee pickers leave them out. Trustees send meeting requests like volunteers.

| | Volunteer | Branch Manager | Regional Director | National Coordinator (MFA) |
|---|---|---|---|---|
| Create | In their branch | In their branch | In their region, or a branch in it | National |
| Invite | People of their branch and the region's RD | Same | People in the region | Regional Directors, Branch Managers and National Coordinators. Never volunteers. |
| Edit (details, invitees, agenda, decisions, files, status) | Meetings they created | Meetings they created, or of their branch | Meetings they created, or in their region | Meetings they created, or national |
| Read only | Meetings they are invited to | Same | Same | Same |

## Fields

| Field | Rule |
|---|---|
| Title | Required, at most 200 characters |
| Description | At most 5000 characters |
| Start and end | Required. The end is after the start, and at most 7 days later. Entered in London time. |
| Place | In person (location required) or online. An online link must start with `https://`. |
| Status | `scheduled`, `completed` or `cancelled` |
| Invitees | At most 100 |

**Agenda.** Ordered items, each with a title and notes. Each item has decisions (text). The creator and the scope's
managers edit them; invitees read only. Editors can mark an item **resolved**; items copied from a series template are
**standing** (badge "Standing").

On the meeting page each agenda item is a toggle row (Notion-style), collapsed by default:
- The row shows a chevron, the number and title, small counts ("2 decisions, 3 tasks", plural forms in both languages;
  nothing when both are zero) and the Standing / Resolved badges.
- Click, Enter or Space expands it: notes, the resolved checkbox, reorder/edit/delete (editors), the decisions and the
  tasks created from them with their status badges. The toggle is a button with `aria-expanded` and `aria-controls`.
- "Expand all / Collapse all" opens or closes every item and every decision's task list. A just-added item opens
  expanded, ready for its decisions.
- A decision with linked tasks shows a chevron and a count ("3 tasks"; an "@all" group counts once); the chevron or the
  count opens its task list (title, assignee names, status, due date, created date on wider screens), collapsed by
  default. Decisions without tasks have no chevron. A task or group made with "+ Task" opens its decision. Open and
  closed states last while the page is open.

**Decision editor.** Enter saves the decision and Shift+Enter adds a new line (Enter is ignored while an input
method is composing text, so IME users can confirm characters).

**Decision to task.** "Create task" on a decision opens the task form prefilled:
- the title comes from the decision;
- the scope is the meeting's scope;
- the meeting and the decision are linked.

The decision then shows the linked task and its status, and the task links back to the meeting.
- **Side panel.** Clicking a task under a decision (and in "From last meeting" and the series tasks) opens it in the
  task side panel on the meeting page, with every detail and action (`/meetings/<id>?task=<task id>`, so a refresh
  keeps it open). Closing the panel reads the meeting again.
- **Edit and Delete.** Each task row under a decision has Edit (the task form) and Delete (asks first; the task goes
  to the Recycle Bin) icon buttons, shown when the caller may edit that task (`can_edit` from `get_task`; the
  database checks again in `update_task` / `delete_task`).
- **On the calendar entry.** The meeting's calendar entry (`/events/<event_id>`) lists these tasks under "Linked
  tasks", next to the tasks linked to the event itself. There the scope, branch and region are under a collapsed
  "Details" toggle.

**Files.** Files go in the private bucket `meeting-files`, which the migration creates only when it is missing.
- Limits: 25 MB per file, at most 20 per meeting. Types: PDF, JPEG/PNG/WebP, DOCX, PPTX, XLSX.
- The original name is stored.
- Who uploads: the meeting's editors (creator and the scope's managers) and its invitees, not trustees
  (`can_upload_meeting_file`, `get_meeting` flag `can_upload_files`; `20261224090000_task_take_join_and_work_files.sql`).
- Upload: a slot is reserved first (`add_meeting_file`), then the browser uploads to that path. Storage policies only
  accept reserved paths: the editors', or the uploader's own slot while they may still upload.
- Download: signed URLs valid for 5 minutes, only for people who can see the meeting. Each file shows "Added by".
- Deleting: the uploader deletes their own file; the meeting's editors delete any (`can_delete` per file). A stored
  file goes to the Recycle Bin (type `meeting_file`, under the Meetings filter, title "<file> · <meeting>") for 30 days;
  nobody can read it there. A reserved slot whose upload never arrived is removed at once. Clients cannot delete
  stored objects any more: on permanent deletion the server removes the object first, then the row (`purge_work_file`,
  service role), from "Delete permanently" or the nightly cleanup. A file restores only while its meeting is not
  deleted.

## The meeting form

Visible: title, start and end (the end follows start + 1 hour until it is changed), in person or online with the
place or link, and invitees. In person is the default, so a meeting saves with title, date, time and location. Times
are London time.

- **Scope.** The "Where" field shows only when the user can create in more than one scope (`useWorkScopes().single`
  from `list_my_work_scopes`). With one scope (for example a volunteer or a Branch Manager) it is used automatically.
- **Invitees.** A collapsible section, collapsed every time the form opens. Its header shows the count and the first
  three names ("Invitees (8): Ali, Ayse, John +5"); inside is the searchable people picker with chips.

"More options" is collapsed every time the form opens. It holds the description and, when creating:
- **Agenda**: titles added one by one, sent as `agenda` (standing items for a recurring meeting).
- **Files**: picked before saving and uploaded with the usual reserve-then-upload flow once the meeting exists (to the
  first occurrence of a series). Rejected files are listed one by one; the meeting is still created.
- **Repeat**: does not repeat, weekly or monthly; every 1-4 weeks/months; 2-52 meetings, the last at most 12 months
  after the first. Sent as `recurrence`.

**Carry over** (`20261222090000_carry_over_anywhere.sql`): any unresolved agenda item of another meeting of the same
place that the caller may edit, past or upcoming, carried before or not, can be copied with its chosen decisions into
a meeting, in two places that share one picker (`MeetingCarryPicker`):
- *New meeting form* (`meeting-form-carry`, shown when there is something to carry, collapsed): `list_meeting_carry_over`;
  the copies are made after the meeting is created.
- *Meeting page*, for people who can edit it: "Add from other meetings" next to the agenda (`meeting-add-from-open`,
  dialog `meeting-add-from-dialog`, `meeting-add-from-submit`): `list_meeting_carry_in`. The items go after the
  meeting's agenda.

Each copied item points to its source (`meeting_agenda_items.carried_from`; it replaced the single `carried_to` link),
so an item can be carried into several meetings and its copies form a tree. The picker offers a tree once, as its most
recently created copy, and only while that copy is unresolved (a copy in a deleted meeting does not count). It never
offers a tree that already has a copy in the target meeting: `carry_over_agenda` refuses that too. The list is the
100 newest meetings with something to carry, newest first, 10 at a time ("Show more"), with a search box that filters
by agenda item title and decision text (every word, ignoring case and accents). Ticking an item ticks all its
decisions; each can be unticked. A ticked decision lists its open tasks read-only (an "@all" group is one entry).
`carry_over_agenda` copies the chosen items (title, notes) and decisions in one transaction (everything or nothing)
with the same permission checks in both places. "From last meeting" shows the previous meeting's open items that
were not carried anywhere. When an item is deleted for good, its copies point to the item it was copied from
(trigger `meeting_agenda_items_pass_on`).

**Tasks are shared, never moved or copied** (`20261221090000_carry_over_shared_tasks.sql`). Each copied decision points
to its original (`meeting_decisions.carried_from`). A task stays on the decision (and meeting) where it was created and
shows under that decision and under every later copy, never earlier ones (`decision_lineage` in `get_meeting` and
`list_meeting_carry_over`): one task, so status, assignees, notes and dates are the same everywhere, and the counts
include it in every meeting. A task made with "+ Task" on a copy belongs to the copy and shows on its later copies.
The Tasks page lists each task once, under its own meeting: Group by Meeting is meeting > its tasks (no decision
headers), in agenda/decision order so a decision's tasks stay together, the meeting's tasks from no decision last.
A task from a decision has a small icon next to its title (`tasks-row-decision-info`, data-decision-id; hover or tap):
the decision text, the meeting (title, date) and "Also in: …" naming the later meetings (`list_task_sources` →
`also_in`; `tasks-row-decision-also-in`, data-count). The task panel shows the same (`task-panel-decision-text`,
`-meeting`, `-also-in`). When a
decision is deleted for good, its tasks, groups and place in the chain pass to its earliest copy (trigger
`meeting_decisions_pass_on`; a copy in a meeting that is not deleted first), and its other copies then hang under that
copy. Both delete triggers read the link afresh, so the nightly purge can remove a chain spread over several meetings
in one statement. Carry-overs made before this migration had
moved the tasks; the migration put them back, matching each copy by the item link (one decision carried) or by
identical text within that item pair (several), and stopped without changes if anything could not be matched
(`scripts/carry-over-repair/preview.sql` previewed the same logic read-only). If the carry-over is refused, the meeting
stays and an error toast says why. Test ids (prefix `meeting-form` or `meeting-add-from`): `-carry` and `-carry-toggle`
(form only), `-carry-search`, `-carry-no-match`, `-carry-more`, `-carry-meeting` (data-meeting-id), `-carry-item`
(data-item-id), `-carry-decision` (data-decision-id), `-carry-task` (data-task-id or data-group-id).

Approving a meeting request uses the same form without the people picker and the create-only options.

## Recurring meetings

`create_meeting` with `recurrence` creates every occurrence at once (`meeting_series`). Each occurrence is an ordinary
meeting with its own calendar entry, agenda, decisions, notes and files. London wall-clock time is kept across clock
changes. Invitees are copied to every occurrence and told once (about the first one).

- **Who.** The same rights as single meetings: whoever may create a meeting in a scope may create a recurring one.
- **Edit.** Editing an occurrence asks: this meeting, this and following, or all (`update_meeting_series`). A time
  change moves every chosen occurrence by the same amount. Only the edited occurrence's invitees are notified.
- **Cancel and delete.** Both ask the same question. Delete uses `delete_meeting_series` (each occurrence goes to the
  Recycle Bin). Cancel sets each chosen occurrence that is still scheduled to cancelled (each notifies its invitees).
  Rescheduling a cancelled occurrence changes that occurrence only.
- **Standing agenda items.** The series template (`set_meeting_series_agenda`, editors). New items are added to the
  upcoming occurrences that do not have them yet.
- **From last meeting.** On an occurrence with an earlier one, `get_meeting` returns `from_last`: the previous
  occurrence's unresolved agenda items and its open (not done) tasks, read live. Resolving the item or finishing the
  task removes it.
- **Series tasks.** `get_meeting_series_tasks` lists every task created from a decision in any occurrence (only tasks
  the caller can see), with a status filter on the page (open by default).
- The page shows "Meeting n of N" with links to the previous and next occurrence; list cards show a repeat icon.

## Pages

- `/meetings` is one timeline, oldest at the top: older past meetings behind "Show earlier meetings (N)", the two
  most recent past meetings (faded: dashed border and muted background, no opacity), the next three upcoming meetings
  (prominent, under "Coming up"), then the later upcoming ones behind "Show more upcoming (N)"
  (`meetingTimeline` in `src/lib/meetings.ts`). The old `?tab=past` link opens the same page.
- `/meetings/<id>` shows, in order: details (with "Open in calendar" and, for a series, its position and links), the
  editor actions, "From last meeting", the agenda with decisions, invitees, files, and for a series the series tasks
  and (editors) the standing agenda items.
- The dashboard card "Upcoming meetings" shows the next 3 meetings the user can see.
- **Single scope.** Users with one possible scope see no scope/branch label on meeting cards or the meeting page
  (every meeting they see comes from that place). The same applies to the branch name in a volunteer's event request
  form; region requests and reviewers still see where a request goes.
- **Invitees** on the meeting page are a collapsible section, collapsed by default, with the same header as the form
  ("Invitees (8): Ali, Ayse, John +5"); expanding it lists the invitees.

## Meeting requests

A lower role asks a higher role in their chain to hold a meeting. The chain is the same as for task requests:
- volunteer → their Branch Manager or Regional Director;
- Branch Manager → their Regional Director;
- Regional Director → a National Coordinator.

A request has a topic, up to 3 proposed times and a note. The target either:
- **approves**: the meeting form opens prefilled and editable before saving, and creates a scheduled meeting owned by
  the target with the requester invited. The scope is the requester's branch, or national for a Regional Director's
  request.
- **declines** with a note of at least 10 characters, which the requester sees.

## Notifications

Settings, the daily summary, grouping and the "Waiting for you" card: see [notifications.md](notifications.md).
For meetings in short:

| Event | Who is notified | Notice |
|---|---|---|
| Invited (on create or when added; once for a recurring meeting) | The invitee, and everyone an All volunteers / Core team only meeting newly includes | `meeting_invited` |
| Time or place changed | Every invitee (people included only by the audience: in the app only) | `meeting_changed` |
| Cancelled | Every invitee and everyone the audience includes | `meeting_cancelled` |
| Meeting request waits for review | The target, in one grouped notice | `review_waiting` (always on) |
| Meeting request approved or declined | The requester | `meeting_request_approved` / `meeting_request_declined` |

Meeting notices (type `meeting`) can be turned off in the app; invitations are emailed at once, changes and cancellations
come in the daily summary email (email switch in Profile > Notifications). Opening the meeting marks its
notices read.

## Recycle Bin

A deleted meeting goes to the Recycle Bin for 30 days.
- **Restore.** The managers of its scope can restore it.
- **Files while deleted.** The files stay in Storage, but nobody can read them while the meeting is deleted. A deleted
  file of a meeting that is itself deleted is not listed separately.
- **Permanent deletion.** It removes the stored files first, then the row: the server calls `purge_meeting` with the
  service role, from "Delete permanently" or from the nightly cleanup.
- **Branches and regions.** A branch or region with meetings stays archived.

## Test ids

All kebab-case, never derived from text. Lists expose `data-meeting-id`, `data-item-id`, `data-decision-id`,
`data-file-id` and `data-user-id`.

- **List** (`/meetings`):
  - Header: `meetings-new`
  - Timeline: `meetings-timeline`, `meetings-list`, `meetings-show-earlier` / `meetings-show-later` (aria-expanded, data-count), `meetings-earlier`, `meetings-recent`, `meetings-next` (with `meetings-empty-upcoming`), `meetings-later`; `meetings-empty` (no meetings at all), `meetings-retry`
  - Cards: `meeting-card` (data-meeting-id, data-status), with `meeting-card-title`, `meeting-card-status`, `meeting-card-invited`, `meeting-card-scope` (only with more than one scope), `meeting-card-recurring`
- **Detail**:
  - Page: `meeting-detail` (data-meeting-id, data-status), `meeting-not-found`, `meeting-back`
  - Facts: `meeting-title`, `meeting-status`, `meeting-invited`, `meeting-when`, `meeting-online-link`, `meeting-location`, `meeting-scope` (only with more than one scope), `meeting-creator`, `meeting-description`, `meeting-open-calendar`
  - Series: `meeting-series-info` (data-position, data-count), `meeting-series-previous`, `meeting-series-next`
  - From last meeting: `meeting-from-last` (data-meeting-id), `meeting-from-last-item` (data-item-id), `meeting-from-last-task` (data-task-id, data-status), `meeting-from-last-link`, `meeting-from-last-empty`
  - Series panel: `meeting-series` (data-series-id), `meeting-series-tasks` (data-filter), `meeting-series-tasks-filter`, `meeting-series-task` (data-task-id, data-status, data-meeting-id), `meeting-series-tasks-empty`; editors: `meeting-series-agenda`, `meeting-series-agenda-input` (one item per line), `meeting-series-agenda-save`, `meeting-series-agenda-error`
  - Scope dialog (series edit, cancel, delete): `meeting-scope-dialog`, `meeting-scope-this|following|all` (radios), `meeting-scope-confirm`, `meeting-scope-dismiss`, `meeting-scope-error`
  - Invitees: `meeting-invitees`, `meeting-invitees-toggle` (aria-expanded, data-count; collapsed by default), then `meeting-invitee` (data-user-id) or `meeting-invitees-empty` inside
  - Editors: `meeting-edit`, `meeting-complete`, `meeting-cancel`, `meeting-reschedule`, `meeting-reopen`, `meeting-delete`
  - Confirm dialog: `meeting-confirm-dialog`, `meeting-cancel-confirm`, `meeting-delete-confirm`, `meeting-confirm-dismiss`, `meeting-confirm-error`
- **Agenda**:
  - `meeting-agenda`, `meeting-agenda-empty`, `meeting-agenda-expand-all` (aria-pressed)
  - Row (always visible): `meeting-agenda-item` (data-item-id, data-resolved, data-standing, data-expanded), `meeting-agenda-item-toggle` (aria-expanded, aria-controls), `meeting-agenda-item-title`, `meeting-agenda-item-counts` (data-decisions, data-tasks), `meeting-agenda-standing`, `meeting-agenda-resolved-badge` (read only)
  - Body (`meeting-agenda-item-body`, rendered only when expanded; tests expand first): `meeting-agenda-item-notes`, the resolved checkbox (editors) `meeting-agenda-resolved`, the editing buttons below and the decisions
  - Editing: `meeting-agenda-add`, `meeting-agenda-form`, `meeting-agenda-title`, `meeting-agenda-notes`, `meeting-agenda-save`, `meeting-agenda-cancel`, `meeting-agenda-edit`, `meeting-agenda-up`, `meeting-agenda-down`
  - Delete: `meeting-agenda-delete`, then `meeting-agenda-delete-dialog`, `-confirm`, `-cancel`
- **Decisions**:
  - `meeting-decision` (data-decision-id), `meeting-decision-text-value`, `meeting-decisions-empty`
  - Editing: `meeting-decision-add`, `meeting-decision-form`, `meeting-decision-text`, `meeting-decision-save`, `meeting-decision-cancel`, `meeting-decision-edit`, `meeting-decision-delete`
  - Tasks: `meeting-decision-task-row` with `meeting-decision-task` (data-task-id, data-status; opens the side panel), `meeting-decision-task-edit`, `meeting-decision-task-delete`, then `meeting-decision-task-delete-dialog` with `-confirm` / `-cancel`; `meeting-decision-create-task`
  - Side panel on the meeting page: `task-panel` (see docs/tasks.md)
  - Calendar entry: `event-meeting-details` with `event-meeting-details-toggle` (aria-expanded, collapsed by default)
- **Files**: `meeting-files`, `meeting-files-empty`, `meeting-file-upload`, `meeting-file-input`, `meeting-file` (data-file-id), `meeting-file-name`, `meeting-file-by`, `meeting-file-download`, `meeting-file-delete`, `meeting-file-errors`
- **Form** (prefix `meeting-form`, or `work-review-meeting` when approving a request, or `meeting-reschedule-form`):
  - Shell and scope: `-dialog`, `-scope` (or `-scope-fixed`); neither is shown when the user has one scope
  - Fields: `-title`, `-description`, `-start-date`, `-start-time`, `-end-date`, `-end-time`
  - Place: `-place-in-person`, `-place-online`, `-location`, `-online-url`
  - Invitees: `-invitees-toggle` (aria-expanded, data-count; collapsed on open), then inside `-invitees` (PeopleCombobox, data-count) with `-invitees-open`, `-invitees-search`, `-invitees-option` (data-user-id), `-invitees-chip` (data-user-id), `-invitees-chip-remove`, `-invitees-empty`
  - More options: `-more` (data-state), `-more-content`; agenda `-agenda` (data-count), `-agenda-input`, `-agenda-add`, `-agenda-item`, `-agenda-remove`; files `-files` (data-count), `-files-input`, `-files-pick`, `-file`, `-file-remove`, `-file-errors`; repeat `-repeat-none|weekly|monthly`, `-repeat-interval`, `-repeat-count`, `-repeat-error`
  - After a create with rejected files: `-file-errors` and `-submit` (continue)
  - Errors and buttons: `-<field>-error`, `-submit`, `-cancel`, `-error`
- **Dashboard**: `dashboard-upcoming-meetings`, `dashboard-upcoming-meeting-item` (data-meeting-id, data-status), `dashboard-upcoming-meetings-empty`, `dashboard-upcoming-meetings-link`
- **Meeting request form**:
  - `request-type-card-meeting` (plus `-hint`), `meeting-request-form`, `-target` (with `-target-option`), `-topic`, `-note`
  - Proposed times: `meeting-request-time-<n>` with `-start-date|start-time|end-date|end-time`, `meeting-request-add-time`, `-remove-time`
  - Buttons: `-error`, `-submit`, `-cancel`
- **Requests lists** (shared with tasks): `work-request-row`, `work-request-open-meeting`, `work-review-row`, `work-review-approve`, `work-review-decline`, `work-review-open-meeting`
- **Badges**: `nav-meetings-badge`, `mobile-nav-meetings-badge` (data-count)
