import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Building2, CalendarDays, Clock, MapPin, Video } from "lucide-react";
import { BranchName } from "@/components/app/BranchName";
import type { EventTime } from "@/lib/event-rules";
import { dateLocale } from "@/lib/i18n";
import { keyInfoText, splitVenue, type VenuePoint } from "@/lib/event-key-info";
import { EventLocationMap, MapButtons } from "./EventLocationMap";

export type KeyInfoEvent = EventTime & {
  /** The venue text (in-person events; empty or null when there is none). */
  location: string | null;
  location_tba: boolean;
  is_online: boolean;
};

/** The test ids of one page (kept from the earlier layout so existing tests and page objects still find them). */
export type KeyInfoIds = { when: string; location: string; tba: string; online: string };

/**
 * Date, time and place of an event, under the title and the photos of the member and public event pages: one step
 * below the title in size, full contrast; then the branch line and Share, and the small map on the right. `calendar` (Add to calendar) sits next to the date; `online` replaces the plain
 * "Online" line (the member page's join link); `place` replaces the whole location line (a meeting's pending place).
 */
export function EventKeyInfo({
  event,
  ids,
  calendar,
  online,
  place,
  note,
  point = null,
  branch,
  share,
}: {
  event: KeyInfoEvent;
  ids: KeyInfoIds;
  calendar?: ReactNode;
  online?: ReactNode;
  place?: ReactNode;
  /** A line under the date and time (the repeat rule of a series). */
  note?: ReactNode;
  /** The venue's own point (never the branch's): the small map on the right. */
  point?: VenuePoint | null;
  /** "Branch, Region" under the place (`testId` on the line). */
  branch?: { text: string; testId: string } | null;
  /** The Share button, last in the card. */
  share?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const text = keyInfoText(event, dateLocale(i18n.language), t);
  const venue = event.location?.trim() ? splitVenue(event.location) : null;
  // In person with a venue (not "to be announced"): the Google Maps buttons, and the small map when it was located.
  const mapped =
    !place && !event.is_online && !event.location_tba && venue ? event.location! : null;
  return (
    <section
      data-testid="event-key-info"
      className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-4 text-card-foreground sm:p-5"
    >
      <div className="min-w-[14rem] flex-1 space-y-4">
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
            {calendar && <div className="pt-2">{calendar}</div>}
          </div>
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
                  {mapped && <MapButtons location={mapped} />}
                </div>
              </div>
            )
          ))}
        {branch?.text && (
          <p
            data-testid={branch.testId}
            className="flex min-w-0 items-center gap-3 text-sm text-muted-foreground"
          >
            <span className="flex w-6 shrink-0 justify-center">
              <Building2 className="size-4" aria-hidden />
            </span>
            <span className="sr-only">{t("publicEvents.branch")}</span>
            <BranchName name={branch.text} />
          </p>
        )}
        {share && <div className="pl-9">{share}</div>}
      </div>
      {mapped && point && <EventLocationMap location={mapped} point={point} venue={venue!.venue} />}
    </section>
  );
}
