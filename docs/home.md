# Home page (/)

The signed-out home page, modelled on dialoguesociety.org for one branch. Members are sent on to /dashboard behind the
splash (`src/routes/index.tsx`); the join form itself lives at /join, and every "Join us" on the home page goes there.

## Config: `src/content/home.ts`
- `homeBranch` (Medway): whose public events and gallery photos are shown, and whose Branch settings give the footer
  details.
- `fallbackEmail`: the contact address until the branch's contact email is set.
- `ogImage`: a fixed link-preview image in `public/` (1200 × 630 JPEG); `null` keeps `/auth/join-preview.jpg`.
- `projects`: the four project cards. `url` is the project page on dialoguesociety.org; the photo is `image` (a file in
  `public/`) when set, else the newest gallery photo of one of our events whose title contains one of `keywords`
  (the home branch first), else a brand-colour card. Titles and texts: `home.projects.items.<id>` in the locales.

## Data
- Events and photos: the landing data (`public_landing_data`, service role, signed 5-minute image links), filtered to the
  home branch (`src/lib/home.ts`): the next 6 public events, gallery photos ticked "Show in public gallery" (at most 6
  per event). The grid shows 1, an even number below 6, or 6 / 12 photos, so no slot is empty.
- Branch details: `public_branch_home(name)` (service role only, `20270119090000_branch_public_info.sql`): donate link,
  charity number, contact email, Facebook / Instagram / X / YouTube / LinkedIn. Edited in Profile > Branch settings
  (`set_branch_public_info`, the branch's BM or the region's RD). Empty fields are not shown; Donate (header, Support us,
  footer) needs the donate link; no charity number is ever hardcoded.
- The page is server-rendered (`Cache-Control: private, no-store` because of the signed links). Below About, the
  sections are a separate chunk (`HomeSections.tsx`) so their code does not delay the first paint; the server still
  renders them.

## Sections
Header (the home variant of `PublicTopBar`: About, Events, Projects, Get involved, Donate, Sign in, Join us; below
1024 px logo, Sign in (compact outline), Join us and a menu with the nav items, never Sign in), hero mosaic, About,
Upcoming events, Join the dialogue, Past events and photos, Projects, Support us, Stay connected (the "Get event
updates" double opt-in form and a mailto Contact button), footer (with the language switch, as on every signed-out
page: `LanguageToggle`, "Language: English | Türkçe"; the other public pages show Home first in their nav and the
small `PublicFooter`).
On phones a "Join us" bar appears at the bottom once the hero has scrolled away; closing it hides it for the browser
session (`sessionStorage`, `ds-home-join-bar-dismissed`).

## Test ids
`home-page`, `home-hero` (data-photos), `home-hero-join`, `home-hero-events`, `home-hero-free`, `home-about`,
`home-events`, `home-event-card` (data-event-id), `home-event-register`, `home-events-all`, `home-join-panel`,
`home-panel-join`, `home-gallery`, `home-gallery-grid` (data-columns), `home-gallery-photo`, `home-gallery-all`,
`home-projects`, `home-project` (data-project, data-photo), `home-project-link`, `home-support`, `home-support-donate`,
`home-connect`, `home-contact`, `home-subscribe`, `home-footer` (`-email`, `-charity`, `-socials`, `-social`
data-network, `-donate`, `-ds`, `-privacy`, ...), `home-sticky-join` (`-link`, `-close`); header `public-topbar`
(data-current="home"), `public-topbar-{about,events,projects,get-involved,donate,sign-in,join}`,
`public-topbar-menu-button`, `public-topbar-menu` (`public-topbar-menu-*`). Every Join link has `data-join-link` and
`data-join-source` (header, hero, panel, footer, sticky); there is no sign-up source tracking yet.
Branch settings: `branch-settings-public` with `branch-settings-{charity-number,contact-email,facebook-url,...}`,
`branch-settings-public-save`, `branch-settings-public-error`.
