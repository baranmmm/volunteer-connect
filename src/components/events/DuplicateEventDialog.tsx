import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { EventDialog } from "@/components/events/EventDialog";
import { EventForm } from "@/components/events/EventForm";
import { useAuth } from "@/lib/auth";
import { eventCopy, isDuplicable } from "@/lib/event-duplicate";
import { getEventQuestions } from "@/lib/event-questions.functions";
import type { EventMedia } from "@/lib/event-rules";
import { getEvent } from "@/lib/events.functions";
import { translateError } from "@/lib/i18n";
import { getTicketSettings } from "@/lib/tickets.functions";

/** The cover as a new file: it goes through the form's own upload, so the copy never shares the original's file. */
async function coverFile(media: EventMedia[]): Promise<{ file: File | null; failed: boolean }> {
  const cover = media.filter((m) => m.kind === "image").sort((a, b) => a.position - b.position)[0];
  if (!cover) return { file: null, failed: false };
  try {
    if (!cover.url) throw new Error("No link");
    const response = await fetch(cover.url);
    if (!response.ok) throw new Error(`Cover ${response.status}`);
    const blob = await response.blob();
    const name = cover.original_name || cover.storage_path.split("/").pop() || "cover";
    return { file: new File([blob], name, { type: blob.type }), failed: false };
  } catch {
    return { file: null, failed: true };
  }
}

/**
 * "Duplicate": the create form filled from an event (text, place, audience, registration settings, ticket types,
 * questions and cover), with no date. Nothing is saved until Save draft or Publish. Registrations, attendees,
 * feedback and the other files are not copied; an occurrence of a series becomes a single event.
 */
export function DuplicateEventDialog({
  eventId,
  onClose,
  onSaved,
}: {
  eventId: string;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const eventFn = useServerFn(getEvent),
    questionsFn = useServerFn(getEventQuestions),
    ticketsFn = useServerFn(getTicketSettings);
  const copy = useQuery({
    queryKey: ["event-duplicate", session?.user.id, eventId],
    queryFn: async () => {
      const [loaded, questions, tickets] = await Promise.all([
        eventFn({ data: { id: eventId } }),
        questionsFn({ data: { eventId } }),
        ticketsFn({ data: { eventId } }),
      ]);
      if (!loaded?.event || !loaded.canManage || !isDuplicable(loaded.event))
        throw new Error("Not allowed");
      return eventCopy(loaded.event, questions, tickets, await coverFile(loaded.event.media));
    },
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  if (copy.data) return <EventForm copy={copy.data} onClose={onClose} onSaved={onSaved} />;
  return (
    <EventDialog
      open
      onClose={onClose}
      title={t("events.duplicateTitle")}
      testId="event-duplicate-loading"
    >
      {copy.isError ? (
        <p role="alert" className="text-destructive">
          {translateError(copy.error)}
        </p>
      ) : (
        <p className="text-muted-foreground">{t("common.loading")}</p>
      )}
    </EventDialog>
  );
}
