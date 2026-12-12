import { useMemo, useState } from "react";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { isFollowerRoles, isNationalCoordinator } from "@/lib/roles";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useNarrowScreen } from "@/hooks/use-narrow-screen";
import { Button } from "@/components/ui/button";
import { FAB_CLEARANCE, FloatingActionButton } from "@/components/app/CompactToolbar";
import { EventForm } from "@/components/events/EventForm";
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
 * the public events of the branches they follow. Those who can create events (as on the Calendar: branch managers,
 * regional directors, National Coordinators) get the Calendar's "Create event" button and form here too.
 */
export function MemberEventsBrowse({
  search,
  setSearch,
}: {
  search: EventsSearch;
  setSearch: (next: EventsSearchPatch) => void;
}) {
  const { t } = useTranslation();
  const { session, profile, roles, isManager } = useAuth();
  const userId = session?.user.id;
  const follower = isFollowerRoles(roles);
  const canCreate = isManager || isNationalCoordinator(roles);
  const narrow = useNarrowScreen();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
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

  // EventForm has already refreshed the members' events ("events"); the public lists are refreshed here, so a new
  // published event shows without a reload. A draft or members-only event is not on the public list: say so, with a
  // link to it.
  async function onCreated(id: string) {
    setCreating(false);
    await Promise.all(
      ["public-events", "public-past-events"].map((key) =>
        qc.invalidateQueries({ queryKey: [key] }),
      ),
    );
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
  const createForm = useMemo(
    () =>
      creating ? (
        <EventForm onClose={() => setCreating(false)} onSaved={(id) => void onCreated(id)} />
      ) : null,
    // onCreated reads the latest caches when it runs; the open form is not re-rendered by list updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [creating],
  );

  return (
    <div className={cn(narrow && canCreate && FAB_CLEARANCE)}>
      <EventsBrowser
        member
        actions={
          canCreate && !narrow ? (
            <Button
              data-testid="events-create-event-button"
              className="h-11"
              onClick={() => setCreating(true)}
            >
              <Plus />
              {t("events.create")}
            </Button>
          ) : undefined
        }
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
      {narrow && canCreate && (
        <FloatingActionButton
          testId="events-create-event-button"
          label={t("events.create")}
          onClick={() => setCreating(true)}
        />
      )}
      {createForm}
    </div>
  );
}
