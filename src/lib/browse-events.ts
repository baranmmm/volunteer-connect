import { filterEvents, isMeetingEvent, type HubEvent } from "@/lib/event-rules";
import { branchIdsFromSlugs, type PublicEvent } from "@/lib/public-events";
import { isPastEvent } from "@/lib/events-map";
import { inFollowedBranches, type FollowedBranch } from "@/lib/followed-branches";

/** A listed event: the public fields, plus (signed in) whether only members see it. */
export type BrowseEvent = PublicEvent & {
  /** A members-only event (signed-in view): a "Members only" badge. */
  members_only?: boolean;
  /** No registration state to show (members-only events: the event page has it). */
  registration_hidden?: boolean;
};

export type EventsStructure = {
  regions: { id: string; name: string }[];
  branches: {
    id: string;
    name: string;
    region_id: string;
    latitude: number | null;
    longitude: number | null;
  }[];
};

/** A members-only event in the public page's shape (names and the map point from the public structure). */
export function toBrowseEvent(
  e: HubEvent,
  structure: EventsStructure | undefined,
): BrowseEvent | null {
  if (!e.start_at && !e.start_date) return null;
  // As public_event_json: the event's own branch and region (by id).
  const branch = structure?.branches.find((b) => b.id === e.branch_id);
  const region = structure?.regions.find((r) => r.id === e.region_id);
  const inPerson = e.location_type === "in_person";
  // Where the public map draws an event (event_map_point): the venue, else the branch's location.
  const map = !inPerson
    ? null
    : !e.location_tba && e.latitude !== null && e.longitude !== null
      ? { latitude: e.latitude, longitude: e.longitude, precision: "venue" as const }
      : branch && branch.latitude !== null && branch.longitude !== null
        ? { latitude: branch.latitude, longitude: branch.longitude, precision: "branch" as const }
        : null;
  return {
    id: e.id,
    title: e.title,
    description: e.description,
    status: "published",
    scope: e.scope as BrowseEvent["scope"],
    all_day: e.all_day,
    start_at: e.start_at,
    end_at: e.end_at,
    start_date: e.start_date,
    end_date: e.end_date,
    branch_id: e.branch_id,
    branch: branch?.name ?? null,
    region_id: e.region_id,
    region: region?.name ?? null,
    category: e.category,
    location: inPerson && !e.location_tba ? e.location.trim() || null : null,
    is_online: e.location_type === "online",
    organizer: e.is_external ? e.organizer : null,
    registration: e.registration_enabled ? "open" : "closed",
    // Members-only covers are private (the public preview route refuses them): the story card shows its gradient.
    has_image: false,
    location_tba: e.location_tba,
    past_record: e.past_record,
    map,
    members_only: true,
    registration_hidden: true,
  };
}

/** The branch chips: national events, the chosen branches' own events and their regions' events; no choice = all. */
export function branchMatcher(branch: string | undefined, structure: EventsStructure | undefined) {
  const branches = structure?.branches ?? [];
  const ids = branch ? branchIdsFromSlugs(branch, branches) : null;
  const regions = new Set(branches.filter((b) => ids?.includes(b.id)).map((b) => b.region_id));
  return (e: { scope: string; branch_id: string | null; region_id: string | null }) =>
    !ids ||
    e.scope === "national" ||
    (!!e.branch_id && ids.includes(e.branch_id)) ||
    (e.scope === "region" && !!e.region_id && regions.has(e.region_id));
}

export type ManagedGroup = "drafts" | "cancelled" | "past";
/**
 * The events the Calendar shows and the /events list leaves out: drafts (undated ones too), cancelled events, and past
 * ones (latest first). Meetings' calendar entries stay on the Calendar.
 */
export function managedGroups(events: HubEvent[], now: Date): Record<ManagedGroup, HubEvent[]> {
  const own = events.filter((e) => !isMeetingEvent(e));
  const of = (past: boolean | null, keep: (e: HubEvent) => boolean) =>
    filterEvents(own.filter(keep), past, "all", "all", now);
  return {
    drafts: of(null, (e) => e.status === "draft"),
    cancelled: of(null, (e) => e.status === "cancelled"),
    past: of(true, (e) => e.status === "published"),
  };
}

/**
 * The signed-in /events lists. Public events come from the public functions (as signed out); members-only events the
 * user can see (listEvents, RLS) are added: published ones only, never meetings' calendar entries, upcoming ones in
 * the list and those of the last 12 months on the map. Followers (`followed` given): the public events of the
 * branches they follow. The branch chips filter as get_public_events does: national events, the chosen branches'
 * own events and their regions' events.
 */
export function memberBrowseLists(o: {
  members: HubEvent[];
  publicUpcoming: BrowseEvent[];
  publicPast: BrowseEvent[];
  structure: EventsStructure | undefined;
  followed: FollowedBranch[] | null;
  branch: string | undefined;
  now: Date;
}): { upcoming: BrowseEvent[]; past: BrowseEvent[] } {
  const yearAgo = new Date(o.now);
  yearAgo.setMonth(yearAgo.getMonth() - 12);
  const membersOnly = o.followed
    ? []
    : o.members
        .filter(
          (e) => e.audience !== "public" && e.status === "published" && e.category !== "meeting",
        )
        .map((e) => toBrowseEvent(e, o.structure))
        .filter((e): e is BrowseEvent => !!e);
  const startMs = (e: BrowseEvent) => Date.parse(e.start_at ?? `${e.start_date}T12:00:00Z`);
  const upcoming = [...o.publicUpcoming, ...membersOnly.filter((e) => !isPastEvent(e, o.now))];
  const past = [
    ...o.publicPast,
    ...membersOnly.filter((e) => isPastEvent(e, o.now) && startMs(e) >= yearAgo.getTime()),
  ];
  const followed = o.followed;
  const follows = (e: BrowseEvent) =>
    !followed || inFollowedBranches({ ...e, audience: "public" }, followed);
  const inBranches = branchMatcher(o.branch, o.structure);
  const keep = (e: BrowseEvent) => follows(e) && inBranches(e);
  return { upcoming: upcoming.filter(keep), past: past.filter(keep) };
}
