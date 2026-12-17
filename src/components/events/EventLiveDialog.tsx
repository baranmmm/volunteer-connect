import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { EventDialog } from "@/components/events/EventDialog";
import { ShareEventOptions } from "@/components/events/ShareEvent";
import { eventWhen } from "@/lib/event-rules";
import { dateLocale } from "@/lib/i18n";
import { setLiveEvent, useLiveEvent } from "@/lib/live-event";

/**
 * "Your event is live": shown once, right after a public event is published (created, or a draft or members-only event
 * made public), on whichever page the form was open. In the app shell, so it stays open while the page moves on.
 */
export function EventLiveDialog() {
  const { t, i18n } = useTranslation();
  const event = useLiveEvent();
  if (!event) return null;
  const close = () => setLiveEvent(null);
  return (
    <EventDialog open onClose={close} title={t("share.liveTitle")} testId="event-live-dialog">
      <div className="space-y-5">
        <div className="space-y-1">
          <p data-testid="event-live-title" className="break-words font-semibold">
            {event.title}
          </p>
          <p className="text-sm text-muted-foreground">
            {eventWhen(event, dateLocale(i18n.language))?.text}
          </p>
        </div>
        <p className="text-muted-foreground">{t("share.liveText")}</p>
        <ShareEventOptions event={event} />
        <div className="flex justify-end">
          <Button data-testid="event-live-close" className="h-11" onClick={close}>
            {t("events.close")}
          </Button>
        </div>
      </div>
    </EventDialog>
  );
}
