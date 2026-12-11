import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/components/app/head";
import { ConversationView } from "@/components/messages/MessagesParts";

export const Route = createFileRoute("/_app/messages_/$id")({
  ssr: false,
  head: () => pageHead("Messages", "A conversation in the Dialogue Society Platform."),
  component: ConversationPage,
});

function ConversationPage() {
  const { id } = Route.useParams();
  return (
    <div className="max-w-3xl">
      <ConversationView key={id} id={id} />
    </div>
  );
}
