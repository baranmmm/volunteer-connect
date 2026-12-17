import { EventAttendeesLink } from "@/components/events/EventAttendeesLink";
import { EventCard } from "@/components/events/EventCard";
import type { HubEvent } from "@/lib/event-rules";

/** A listed event of the Calendar and of "Manage events" on /events: its card, and the attendees link. */
export function EventListItem({
  event,
  now,
  coverUrl,
  attendees,
}: {
  event: HubEvent;
  now: Date;
  coverUrl: string | undefined;
  attendees: boolean;
}) {
  const card = <EventCard event={event} now={now} coverUrl={coverUrl} />;
  if (!attendees) return card;
  return (
    <div className="space-y-1">
      {card}
      <EventAttendeesLink eventId={event.id} />
    </div>
  );
}
