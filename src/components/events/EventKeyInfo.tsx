import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays, Clock, MapPin, Video } from "lucide-react";
import type { EventTime } from "@/lib/event-rules";
import { dateLocale } from "@/lib/i18n";
import { keyInfoText, splitVenue } from "@/lib/event-key-info";

export type KeyInfoEvent = EventTime & {
  /** The venue text (in-person events; empty or null when there is none). */
  location: string | null;
  location_tba: boolean;
  is_online: boolean;
};

/** The test ids of one page (kept from the earlier layout so existing tests and page objects still find them). */
export type KeyInfoIds = { when: string; location: string; tba: string; online: string };

/**
 * Date, time and place of an event, directly under the title of the member and public event pages: one step below
 * the title in size, full contrast. `calendar` (Add to calendar) sits next to the date; `online` replaces the plain
 * "Online" line (the member page's join link); `place` replaces the whole location line (a meeting's pending place).
 */
export function EventKeyInfo({
  event,
  ids,
  calendar,
  online,
  place,
  note,
}: {
  event: KeyInfoEvent;
  ids: KeyInfoIds;
  calendar?: ReactNode;
  online?: ReactNode;
  place?: ReactNode;
  /** A line under the date and time (the repeat rule of a series). */
  note?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const text = keyInfoText(event, dateLocale(i18n.language), t);
  const venue = event.location?.trim() ? splitVenue(event.location) : null;
  return (
    <section
      data-testid="event-key-info"
      className="space-y-4 rounded-xl border bg-card p-4 text-card-foreground sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <CalendarDays className="mt-0.5 size-6 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0">
            <p className="sr-only">{t("events.keyInfo.date")}</p>
            <p data-testid={ids.when} className="text-lg font-semibold leading-snug sm:text-xl">
              <span data-testid="event-key-date">{text ? text.date : t("events.unscheduled")}</span>
            </p>
            {text?.time && (
              <p
                data-testid="event-key-time"
                className="mt-1 flex items-center gap-2 text-base font-medium sm:text-lg"
              >
                <Clock className="size-4 shrink-0 text-primary" aria-hidden />
                <span className="sr-only">{t("events.keyInfo.time")}</span>
                {text.time}
              </p>
            )}
            {note}
          </div>
        </div>
        {calendar && <div className="w-full sm:w-auto sm:shrink-0">{calendar}</div>}
      </div>
      {place ??
        (event.is_online ? (
          <div data-testid={ids.online} className="flex items-start gap-3">
            <Video className="mt-0.5 size-6 shrink-0 text-primary" aria-hidden />
            <div className="min-w-0 text-lg font-semibold">
              <span className="sr-only">{t("events.keyInfo.location")}</span>
              {online ?? t("events.keyInfo.online")}
            </div>
          </div>
        ) : event.location_tba ? (
          <p
            data-testid={ids.tba}
            data-tba="true"
            className="flex items-start gap-3 text-lg font-semibold"
          >
            <MapPin className="mt-0.5 size-6 shrink-0 text-primary" aria-hidden />
            <span className="sr-only">{t("events.keyInfo.location")}</span>
            <span>{t("events.keyInfo.venueTba")}</span>
          </p>
        ) : (
          venue && (
            <div data-testid={ids.location} className="flex items-start gap-3">
              <MapPin className="mt-0.5 size-6 shrink-0 text-primary" aria-hidden />
              <div className="min-w-0">
                <span className="sr-only">{t("events.keyInfo.location")}</span>
                <p data-testid="event-key-venue" className="break-words text-lg font-semibold">
                  {venue.venue}
                </p>
                {venue.address && (
                  <p data-testid="event-key-address" className="break-words text-base">
                    {venue.address}
                  </p>
                )}
              </div>
            </div>
          )
        ))}
    </section>
  );
}
