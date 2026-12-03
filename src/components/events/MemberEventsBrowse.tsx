import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/auth";
import { isFollowerRoles } from "@/lib/roles";
import { useFollowedBranches } from "@/lib/followed-branches";
import { listEvents } from "@/lib/events.functions";
import { getPublicEvents, getPublicStructure } from "@/lib/public-events.functions";
import { getPastPublicEvents } from "@/lib/events-map.functions";
import { memberBrowseLists } from "@/lib/browse-events";
import { branchFilterParam, branchesStorageKey } from "@/lib/events-branch-filter";
import { branchSlug } from "@/lib/public-events";
import {
  EventsBrowser,
  type EventsSearch,
  type EventsSearchPatch,
  type EventsStructure,
} from "@/components/public/EventsBrowser";

/**
 * /events signed in (inside the app shell): the public page's filters, map and list/month with every event the user
 * can see. Public events come from the same public functions as the signed-out page (registration state, map point,
 * cover); members-only events come from listEvents (the Calendar's read: RLS decides) and carry a "Members only"
 * badge. Drafts, cancelled events and meetings' calendar entries are left out, as on the public page. Followers see
 * the public events of the branches they follow.
 */
export function MemberEventsBrowse({
  search,
  setSearch,
}: {
  search: EventsSearch;
  setSearch: (next: EventsSearchPatch) => void;
}) {
  const { session, profile, roles } = useAuth();
  const userId = session?.user.id;
  const follower = isFollowerRoles(roles);
  const fetchEvents = useServerFn(listEvents);
  // The same caches as the Calendar and the signed-out page.
  const members = useQuery({
    queryKey: ["events", userId, profile?.status],
    queryFn: () => fetchEvents(),
    enabled: profile?.status === "active" && !follower,
    staleTime: 240000,
  });
  const publicUpcoming = useQuery({
    queryKey: ["public-events", ""],
    queryFn: () => getPublicEvents({ data: {} }),
    staleTime: 300_000,
  });
  const publicPast = useQuery({
    queryKey: ["public-past-events", ""],
    queryFn: () => getPastPublicEvents({ data: {} }),
    staleTime: 600_000,
  });
  const structure = useQuery({
    queryKey: ["public-structure"],
    queryFn: () => getPublicStructure(),
    staleTime: 600_000,
  });
  // Followers' events and everyone's default branch choice: the user's own and followed branches.
  const followed = useFollowedBranches(userId);
  const defaultSlugs = useMemo(
    () =>
      followed.isError
        ? []
        : followed.data
          ? followed.data.map((b) => branchSlug(b.name))
          : undefined,
    [followed.data, followed.isError],
  );

  const branchParam = branchFilterParam(search);
  const data = useMemo(
    () =>
      memberBrowseLists({
        members: members.data ?? [],
        publicUpcoming: publicUpcoming.data ?? [],
        publicPast: publicPast.data?.events ?? [],
        structure: structure.data as EventsStructure | undefined,
        followed: follower ? (followed.data ?? []) : null,
        branch: branchParam,
        now: new Date(),
      }),
    [
      members.data,
      publicUpcoming.data,
      publicPast.data,
      structure.data,
      followed.data,
      follower,
      branchParam,
    ],
  );

  return (
    <EventsBrowser
      member
      defaultSlugs={defaultSlugs}
      storageKey={branchesStorageKey(userId)}
      search={search}
      setSearch={setSearch}
      structure={structure.data as EventsStructure | undefined}
      upcoming={data.upcoming}
      past={data.past}
      loading={publicUpcoming.isLoading || (members.isLoading && !follower)}
      error={publicUpcoming.isError || members.isError}
    />
  );
}
