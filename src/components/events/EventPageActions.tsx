import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { History, ListChecks, Plus, Send } from "lucide-react";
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
import { EventForm } from "@/components/events/EventForm";
import { PastEventDialog } from "@/components/events/PastEventDialog";
import { RequestEventButton, RequestEventDialog } from "@/components/requests/RequestEventButton";

/**
 * The event actions of the Calendar and of /events, with the same buttons, dialogs and permission checks: Create event
 * and Add past event (managers and National Coordinators), Request an event and My requests (members, not followers or
 * National Coordinators). Wider screens: `buttons` in the page header. Phones (< 640px): `more` is the "More actions"
 * menu and Create event a floating button (in `overlays`, with the dialogs).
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
  const { roles, isManager } = useAuth();
  const navigate = useNavigate();
  const narrow = useNarrowScreen();
  const follower = isFollowerRoles(roles),
    nc = isNationalCoordinator(roles),
    canCreate = isManager || nc;
  const canRequest = useCanRequestEvents();
  const [creating, setCreating] = useState(false),
    [addingPast, setAddingPast] = useState(false),
    [requesting, setRequesting] = useState(false);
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
  return { canCreate, buttons, more, overlays };
}
