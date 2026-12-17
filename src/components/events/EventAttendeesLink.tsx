import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

/** "Open attendees" under an event's card (offersAttendeeList: the event's own organisers). */
export function EventAttendeesLink({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  return (
    <Link
      to="/events/$id/attendees"
      params={{ id: eventId }}
      data-testid="event-card-attendees-link"
      data-event-id={eventId}
      className="inline-flex min-h-11 items-center px-1 text-sm text-primary underline-offset-4 hover:underline"
    >
      {t("attendees.open")}
    </Link>
  );
}
