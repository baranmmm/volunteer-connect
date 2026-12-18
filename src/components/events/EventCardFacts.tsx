import { useTranslation } from "react-i18next";
import { CalendarDays, MapPin, Video } from "lucide-react";
import type { EventTime } from "@/lib/event-rules";
import { dateLocale } from "@/lib/i18n";
import { cardWhen, dateBadge, splitVenue } from "@/lib/event-key-info";
import { cn } from "@/lib/utils";

/** The day number and short month of an event's start, as a small calendar leaf on cards. */
export function DateBadge({ event, className }: { event: EventTime; className?: string }) {
  const { i18n } = useTranslation();
  const badge = dateBadge(event, dateLocale(i18n.language));
  if (!badge) return null;
  return (
    <span
      data-testid="event-date-badge"
      aria-hidden
      className={cn(
        "flex w-12 shrink-0 flex-col items-center justify-center rounded-lg border-2 border-primary bg-background py-1 leading-none text-foreground",
        className,
      )}
    >
      <span className="text-xl font-bold">{badge.day}</span>
      <span className="mt-0.5 text-[11px] font-semibold uppercase tracking-wide text-primary">
        {badge.month}
      </span>
    </span>
  );
}

/**
 * Date, time and venue on a card or in a list: one strong line each, with icons (never small muted text). `place`
 * replaces the venue line (a meeting's pending place).
 */
export function EventCardFacts({
  event,
  location,
  locationTba,
  online,
  place,
  className,
}: {
  event: EventTime;
  location: string | null | undefined;
  locationTba: boolean;
  online: boolean;
  place?: React.ReactNode;
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  const when = cardWhen(event, dateLocale(i18n.language), t);
  const spot = location?.trim() ? splitVenue(location) : null;
  return (
    <div className={cn("space-y-1 text-sm font-medium text-foreground", className)}>
      <p data-testid="event-card-when" className="flex items-start gap-2">
        <CalendarDays className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0">{when ?? t("events.unscheduled")}</span>
      </p>
      {place ??
        (online ? (
          <p data-testid="event-card-online" className="flex items-start gap-2">
            <Video className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <span>{t("events.keyInfo.online")}</span>
          </p>
        ) : locationTba ? (
          <p data-testid="event-card-location-tba" className="flex items-start gap-2">
            <MapPin className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <span>{t("events.keyInfo.venueTba")}</span>
          </p>
        ) : (
          spot && (
            <div className="flex items-start gap-2">
              <MapPin className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <div className="min-w-0">
                <p data-testid="event-card-location" className="break-words">
                  {spot.venue}
                </p>
                {spot.address && (
                  <p
                    data-testid="event-card-address"
                    className="break-words font-normal text-foreground/80"
                  >
                    {spot.address}
                  </p>
                )}
              </div>
            </div>
          )
        ))}
    </div>
  );
}
