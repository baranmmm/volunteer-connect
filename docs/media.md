# Media tab

The members-only photo gallery of a branch (`/media`). Migration: `20261216090000_media_library.sql`; code:
`src/lib/media*.ts`, `src/components/media/`, `src/routes/_app/media.tsx`.

## What it shows
- One gallery per branch, filtered in the database (`can_view_media`): the branch's volunteers, trustees and Branch
  Manager, the region's Regional Directors (they switch between the region's branches), and followers of the branch
  (`20261219090000_media_followers.sql`: read-only; a switcher when they follow several, the first followed by
  default; like everywhere for followers, only public events, plus albums). National Coordinators see nothing. Other
  branches' events and albums never appear, public ones included.
- **Chapters**, newest first: the branch's own events (scope `branch`, published or cancelled, not meetings) with their
  event page photos (`event_media`, still added in the event form) and their Media-only photos, plus the branch's
  **albums** (title, optional date and description, cover: set by a manager, default the first photo).
- **Order** (one rule everywhere): chapters by date, newest first. An event's date is its start; an album's is its
  album date, or the day it was created when it has none; events and albums interleave by that date
  (`get_media_chapters`' `sort_at`, `compareChaptersNewestFirst` in `src/lib/media.ts`). Inside a chapter: the cover
  first (an event's first event-page image, an album's chosen cover), then the photos' own order. The desktop
  timeline, the phone stories row and photo grid, the year rail, the gallery slideshow and the dashboard's "Latest
  photos" (the first 12 photos in that order) all follow it: the photo grid and the strip load a page of chapters
  and list every photo of each (`chapterPhotosInOrder`), so the upload time never changes the order.
- Volunteers and trustees get only the 640/1280 px WebP copies of album and Media-only photos (Storage policy); the
  full-size original is for managers. Event page photos keep their event page visibility.

## Who does what
| | Follower | Volunteer | Trustee | Branch Manager / Regional Director |
|---|---|---|---|---|
| See, slideshow, story viewer | Branches they follow | Yes | Yes | Yes |
| Upload | — | Upload request (≤ 20 photos, album/event or a proposed album, note) | — | Directly ("Add photos") |
| Full-size photos | — | Download request (24-hour link) | Download request | Direct download |
| Albums, cover, order, delete, stars | — | — | — | Yes (album deletion: type its name) |
| Move photos | — | — | — | Album ↔ album / event chapter; event page photo → album (not the cover; it becomes members-only) |
| Review upload and download requests | — | — | — | In Requests: approve (all / some), decline with a reason |

Deleted and declined photos are removed at once (hard delete: Storage first, then the rows; no Recycle Bin).
Duplicates (same SHA-256 in the same album or event) are skipped and reported. The nightly cleanup
(`/api/public/cleanup-deleted-events`) sweeps leftovers (`media_cleanup_paths`, `clear_deleted_media`).

## Files
Private bucket `media-library`: `<branch id>/<photo id>.webp` plus `.w640.webp` and `.w1280.webp`, made in the browser
(canvas re-encode, long side ≤ 2000 px, no EXIF). Pending request files use the same layout; approval keeps the path.

## Event cover from Media
In the event form's Files section, "Choose from Media" (`event-form-cover-from-media`) sits next to the file input
for branch events, when the person editing can see that branch's gallery and it has photos (the form itself is open
only to people who can create or edit the event). It opens a picker of the branch's chapters in the order above, with
a title search and the note "This photo will be visible on the public event page." Choosing a photo downloads it
through the person's own signed link (the original for Media managers, else the 1280 copy) and hands it to the form as
a file: the same pipeline as an uploaded cover (canvas re-encode without metadata, size limits, reserve-then-upload
into `event-media` with its 640/1280 copies), placed first so it becomes the cover. The cover is an independent copy:
the Media photo stays private in `media-library`, and later changes to it (move, delete) never touch the cover. No
database change: it uses `get_media_home`, `get_media_chapters`/`get_media_chapter` and `add_event_media`.
Test ids: `event-form-cover-media-dialog`, `-note`, `-search`, `-chapter` (data-chapter-id, data-kind), `-photo`
(data-photo-id), `-more` (show the whole chapter), `-load-more`, `-empty`, `-error` (all `event-form-cover-media-*`).

## Local sample data
`cd e2e && npm run local:seed-media` (after `local:seed`, local stack only): three Medway events and two albums with
placeholder photos, a Brighton event that must never show in Medway's gallery, and a pending upload request.
The sample events are past records, which are public (they appear on the public events page and map), so reset the
stack (`npm run local:reset && npm run local:seed`) before running the Playwright suite.

## Back button and links
Every view opened on the Media screen is in the URL: `?album=`/`?event=` (chapter view), `?story=album:<id>` (story
viewer), `?photo=<id>&pc=album:<id>[&lb=grid]` (lightbox), `?slideshow=gallery|album:<id>`, `?menu=1` (⋯ menu on phones).
Opening one pushes a history entry, so the phone's Back button closes it and returns to the same place (scroll,
filters); closing with X, swipe down or Esc goes back too. Moving between photos or chapters replaces the entry. A
shared or reloaded link opens the same view for members who can see it.

## Phone navigation
The bottom bar is Dashboard · Calendar · Tasks · Media for members; Meetings is the first item under More (its badge
counts towards More's). Followers: Dashboard · Calendar · Requests · Media (Media read-only: no add, upload request,
download request or star). National Coordinators keep Dashboard · Calendar · Tasks · Meetings (`mobileNavFor` in
`src/components/app/nav.ts`).
