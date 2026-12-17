import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays, Clock, MapPin, Video } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { dateLocale } from "@/lib/i18n";
import { keyInfoText, splitVenue } from "@/lib/event-key-info";
import type { KeyInfoEvent } from "./EventKeyInfo";

/**
 * A month-view entry's hover tooltip: date, time and venue in the key info block's wording, from the fields the entry
 * already has (no fetch). Mouse hover and keyboard focus only: a tap on a phone opens the event page as before
 * (Radix tooltips ignore touch). Needs a TooltipProvider above it.
 */
export function EventHoverInfo({
  event,
  children,
}: {
  event: KeyInfoEvent;
  /** The entry's link (the tooltip's trigger). */
  children: ReactElement;
}) {
  const { t, i18n } = useTranslation();
  const text = keyInfoText(event, dateLocale(i18n.language), t);
  const venue = event.location?.trim() ? splitVenue(event.location) : null;
  const row = "flex items-start gap-2";
  const icon = "mt-0.5 size-3.5 shrink-0";
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        data-testid="calendar-entry-tooltip"
        side="top"
        className="max-w-72 space-y-1 border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-md"
      >
        <p className={`${row} font-semibold`}>
          <CalendarDays className={`${icon} text-primary`} aria-hidden />
          <span>{text ? text.date : t("events.unscheduled")}</span>
        </p>
        {text?.time && (
          <p className={row}>
            <Clock className={`${icon} text-primary`} aria-hidden />
            <span>{text.time}</span>
          </p>
        )}
        {event.is_online ? (
          <p className={row}>
            <Video className={`${icon} text-primary`} aria-hidden />
            <span>{t("events.keyInfo.online")}</span>
          </p>
        ) : event.location_tba ? (
          <p className={row}>
            <MapPin className={`${icon} text-primary`} aria-hidden />
            <span>{t("events.keyInfo.venueTba")}</span>
          </p>
        ) : (
          venue && (
            <p className={row}>
              <MapPin className={`${icon} text-primary`} aria-hidden />
              <span className="min-w-0 break-words">
                <span className="font-semibold">{venue.venue}</span>
                {venue.address && <span className="block">{venue.address}</span>}
              </span>
            </p>
          )
        )}
      </TooltipContent>
    </Tooltip>
  );
}
