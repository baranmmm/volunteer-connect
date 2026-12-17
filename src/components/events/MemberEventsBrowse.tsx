import { useEffect, useMemo } from "react";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { offersAttendeeList } from "@/lib/attendee-list";
import { rememberEventsHome } from "@/lib/events-home";
import { isFollowerRoles } from "@/lib/roles";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useNarrowScreen } from "@/hooks/use-narrow-screen";
import { FAB_CLEARANCE } from "@/components/app/CompactToolbar";
import { useEventPageActions } from "@/components/events/EventPageActions";
import { ManageEvents } from "@/components/events/ManageEvents";
import { useFollowedBranches } from "@/lib/followed-branches";
import { listEvents } from "@/lib/events.functions";
import { getPublicEvents, getPublicStructure } from "@/lib/public-events.functions";
import { getPastPublicEvents } from "@/lib/events-map.functions";
import { branchMatcher, memberBrowseLists } from "@/lib/browse-events";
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
 * the public events of the branches they follow. The Calendar's event actions are here too (useEventPageActions), and
 * those who can create events get "Manage events": the drafts, cancelled and past events (ManageEvents).
 */
export function MemberEventsBrowse({
  search,
  setSearch,
}: {
  search: EventsSearch;
  setSearch: (next: EventsSearchPatch) => void;
}) {
  const { t } = useTranslation();
  const { session, profile, roles } = useAuth();
  const userId = session?.user.id;
  const follower = isFollowerRoles(roles);
  const narrow = useNarrowScreen();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const actions = useEventPageActions({ page: "events", onCreated });
  const canCreate = actions.canCreate;
  useEffect(() => rememberEventsHome("/events"), []);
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

  // Those who manage events: what the list leaves out (drafts, cancelled, past), and the attendee links on the cards.
  const managed = useMemo(
    () =>
      canCreate
        ? (members.data ?? []).filter(branchMatcher(branchParam, structure.data as EventsStructure))
        : [],
    [canCreate, members.data, branchParam, structure.data],
  );
  const attendeeLists = useMemo(
    () =>
      new Set(
        (members.data ?? [])
          .filter((e) => offersAttendeeList(e, roles, profile?.branch_id))
          .map((e) => e.id),
      ),
    [members.data, roles, profile?.branch_id],
  );

  // EventForm has already refreshed every list, so a new published event shows without a reload (and a public one gets
  // the "Your event is live" dialog). A draft or members-only event is not on the public list: say so, with a link.
  function onCreated(id: string) {
    const saved = qc
      .getQueryData<Awaited<ReturnType<typeof listEvents>>>(["events", userId, profile?.status])
      ?.find((e) => e.id === id);
    if (saved?.status === "published" && saved.audience === "public") return;
    toast.success(t("events.createdNotListed"), {
      description: (
        <a
          href={`/events/${id}`}
          data-testid="events-created-open-link"
          className="font-medium underline underline-offset-4"
          onClick={(e) => {
            e.preventDefault();
            void navigate({ to: "/events/$id", params: { id } });
          }}
        >
          {t("events.openEvent")}
        </a>
      ),
    });
  }

  return (
    <div className={cn(narrow && canCreate && FAB_CLEARANCE)}>
      <EventsBrowser
        member
        actions={
          actions.more || (
            <div className="flex flex-wrap items-center gap-2 empty:hidden">{actions.buttons}</div>
          )
        }
        manage={canCreate ? <ManageEvents events={managed} /> : undefined}
        attendeeLists={attendeeLists}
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
      {actions.overlays}
    </div>
  );
}
