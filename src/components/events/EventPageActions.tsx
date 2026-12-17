import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { History, ListChecks, Plus, Send } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { isFollowerRoles, isNationalCoordinator } from "@/lib/roles";
import { useCanRequestEvents } from "@/lib/use-event-requests";
import { useNarrowScreen } from "@/hooks/use-narrow-screen";
import { Button } from "@/components/ui/button";
import {
  FloatingActionButton,
  OverflowMenu,
  OverflowMenuItem,
} from "@/components/app/CompactToolbar";
import { offersAttendeeList } from "@/lib/attendee-list";
import { offersDuplicate } from "@/lib/event-duplicate";
import type { HubEvent } from "@/lib/event-rules";
import { listMyWorkScopes } from "@/lib/work-scopes";
import { DuplicateEventDialog } from "@/components/events/DuplicateEventDialog";
import { EventCardActions } from "@/components/events/EventCardActions";
import { EventForm } from "@/components/events/EventForm";
import { PastEventDialog } from "@/components/events/PastEventDialog";
import { RequestEventButton, RequestEventDialog } from "@/components/requests/RequestEventButton";

/**
 * The event actions of the Calendar and of /events, with the same buttons, dialogs and permission checks: Create event
 * and Add past event (managers and National Coordinators), Request an event and My requests (members, not followers or
 * National Coordinators). Wider screens: `buttons` in the page header. Phones (< 640px): `more` is the "More actions"
 * menu and Create event a floating button (in `overlays`, with the dialogs). `cardActions`: what goes under an event's
 * card (the attendee list, Duplicate), for the event's own managers.
 * Test ids start with the page: `calendar-create-event-button`, `events-create-event-button`...
 */
export function useEventPageActions({
  page,
  onCreated,
}: {
  page: "calendar" | "events";
  /** After Create event; by default the new event's page opens. */
  onCreated?: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { session, profile, roles, isManager } = useAuth();
  const navigate = useNavigate();
  const narrow = useNarrowScreen();
  const follower = isFollowerRoles(roles),
    nc = isNationalCoordinator(roles),
    canCreate = isManager || nc;
  const canRequest = useCanRequestEvents();
  const [creating, setCreating] = useState(false),
    [addingPast, setAddingPast] = useState(false),
    [requesting, setRequesting] = useState(false);
  // "Duplicate" on a card: the create form filled from that event.
  const [duplicating, setDuplicating] = useState<string | null>(null);
  const scopesFn = useServerFn(listMyWorkScopes);
  const scopes = useQuery({
    queryKey: ["work-scopes", session?.user.id],
    queryFn: () => scopesFn(),
    enabled: canCreate && !!session,
    staleTime: 60000,
  });
  const created = useRef(onCreated);
  created.current = onCreated;
  // The open form is not re-rendered by the page (the Calendar's clock, list updates), so its lists and pickers stay
  // still while in use.
  const createForm = useMemo(
    () =>
      creating ? (
        <EventForm
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            if (created.current) created.current(id);
            else void navigate({ to: "/events/$id", params: { id } });
          }}
        />
      ) : null,
    [creating, navigate],
  );
  const duplicateForm = useMemo(
    () =>
      duplicating ? (
        <DuplicateEventDialog
          eventId={duplicating}
          onClose={() => setDuplicating(null)}
          onSaved={(id) => {
            setDuplicating(null);
            if (created.current) created.current(id);
            else void navigate({ to: "/events/$id", params: { id } });
          }}
        />
      ) : null,
    [duplicating, navigate],
  );
  /** The actions under an event's card (none for those who do not run the event). */
  const cardActions = (event: HubEvent) => (
    <EventCardActions
      eventId={event.id}
      attendees={offersAttendeeList(event, roles, profile?.branch_id)}
      onDuplicate={
        offersDuplicate(event, canCreate, scopes.data ?? [])
          ? () => setDuplicating(event.id)
          : undefined
      }
    />
  );
  // The dialogs opened from the menu unmount on close, so focus is put back on ⋯ by hand.
  const moreButton = useRef<HTMLButtonElement>(null);
  const focusMore = () => window.setTimeout(() => moreButton.current?.focus(), 0);
  const showMyRequests = !follower && !nc;
  const showRequest = showMyRequests && canRequest;

  const buttons = narrow ? null : (
    <>
      {showMyRequests && (
        <Button asChild variant="link" className="h-11">
          <Link to="/requests" search={{ tab: "mine" }} data-testid={`${page}-my-requests-link`}>
            {t("requests.myTitle")}
          </Link>
        </Button>
      )}
      {showMyRequests && <RequestEventButton variant={isManager ? "outline" : "default"} />}
      {canCreate && (
        <Button
          data-testid={`${page}-add-past-event-button`}
          variant="outline"
          className="h-11"
          onClick={() => setAddingPast(true)}
        >
          <History />
          {t("pastEvents.add")}
        </Button>
      )}
      {canCreate && (
        <Button
          data-testid={`${page}-create-event-button`}
          className="h-11"
          onClick={() => setCreating(true)}
        >
          <Plus />
          {t("events.create")}
        </Button>
      )}
    </>
  );
  const more = narrow && (showMyRequests || canCreate) && (
    <OverflowMenu testId={`${page}-more-actions`} triggerRef={moreButton}>
      {showRequest && (
        <OverflowMenuItem
          data-testid="event-request-open-button"
          onAction={() => setRequesting(true)}
        >
          <Send aria-hidden />
          {t("requests.open")}
        </OverflowMenuItem>
      )}
      {canCreate && (
        <OverflowMenuItem
          data-testid={`${page}-add-past-event-button`}
          onAction={() => setAddingPast(true)}
        >
          <History aria-hidden />
          {t("pastEvents.add")}
        </OverflowMenuItem>
      )}
      {showMyRequests && (
        <OverflowMenuItem asChild>
          <Link to="/requests" search={{ tab: "mine" }} data-testid={`${page}-my-requests-link`}>
            <ListChecks aria-hidden />
            {t("requests.myTitle")}
          </Link>
        </OverflowMenuItem>
      )}
    </OverflowMenu>
  );
  const overlays = (
    <>
      {narrow && (
        <RequestEventDialog
          open={requesting}
          onClose={() => {
            setRequesting(false);
            focusMore();
          }}
        />
      )}
      {narrow && canCreate && (
        <FloatingActionButton
          testId={`${page}-create-event-button`}
          label={t("events.create")}
          onClick={() => setCreating(true)}
        />
      )}
      {createForm}
      {duplicateForm}
      {addingPast && (
        <PastEventDialog
          onClose={() => {
            setAddingPast(false);
            // Opened from the phone menu: focus back on ⋯ (desktop keeps its behaviour).
            if (narrow) focusMore();
          }}
          onSaved={(id) => {
            setAddingPast(false);
            void navigate({ to: "/events/$id", params: { id } });
          }}
        />
      )}
    </>
  );
  return { canCreate, buttons, more, overlays, cardActions };
}
