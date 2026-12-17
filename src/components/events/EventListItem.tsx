import type { ReactNode } from "react";
import { EventCard } from "@/components/events/EventCard";
import type { HubEvent } from "@/lib/event-rules";

/** A listed event of the Calendar and of "Manage events" on /events: its card, and its actions below. */
export function EventListItem({
  event,
  now,
  coverUrl,
  actions,
}: {
  event: HubEvent;
  now: Date;
  coverUrl: string | undefined;
  actions: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <EventCard event={event} now={now} coverUrl={coverUrl} />
      {actions}
    </div>
  );
}
