import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/components/app/head";
import { AttendeesPage } from "@/components/events/AttendeesPage";

// The attendee list of one event (organisers and the people it is shared with); the database decides who may read it.
export const Route = createFileRoute("/_app/events_/$id_/attendees")({
  ssr: false,
  head: () => pageHead("Attendees", "The attendee list of an event."),
  component: AttendeesRoute,
});

function AttendeesRoute() {
  const { id } = Route.useParams();
  return <AttendeesPage key={id} eventId={id} />;
}
