import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigation, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { googleMapsLinks, splitVenue, type VenuePoint } from "@/lib/event-key-info";

// Leaflet only loads in the browser, once the map is near the screen.
const EventVenueMap = lazy(() => import("./EventVenueMap"));

/** Becomes true once the element is close to the viewport (at once where IntersectionObserver is missing). */
function useNearScreen<T extends Element>() {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near) return;
    if (typeof IntersectionObserver === "undefined" || !ref.current) {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: "200px" },
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [near]);
  return [ref, near] as const;
}

/**
 * The venue of an in-person event: a map with a pin when the venue was located (`point`), and the "Open in Google
 * Maps" and "Directions" buttons (always, from the address text). Online and "to be announced" events never get
 * this section: the caller leaves it out.
 */
export function EventLocationMap({
  location,
  point,
}: {
  location: string;
  point: VenuePoint | null;
}) {
  const { t } = useTranslation();
  const [ref, near] = useNearScreen<HTMLDivElement>();
  if (!location.trim()) return null;
  const links = googleMapsLinks(location);
  const venue = splitVenue(location).venue;
  return (
    <section
      data-testid="event-location-map"
      aria-label={t("events.keyInfo.mapTitle")}
      className="space-y-3"
    >
      {point && (
        <div
          ref={ref}
          data-testid="event-venue-map"
          className="h-[220px] overflow-hidden rounded-xl border bg-muted sm:h-72"
        >
          {near && (
            <Suspense
              fallback={
                <p className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  {t("events.keyInfo.mapLoading")}
                </p>
              }
            >
              <EventVenueMap point={point} label={venue} />
            </Suspense>
          )}
        </div>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button asChild variant="outline" className="h-11">
          <a
            data-testid="event-map-open"
            href={links.search}
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLink />
            {t("events.keyInfo.openInMaps")}
          </a>
        </Button>
        <Button asChild variant="outline" className="h-11">
          <a
            data-testid="event-map-directions"
            href={links.directions}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Navigation />
            {t("events.keyInfo.directions")}
          </a>
        </Button>
      </div>
    </section>
  );
}
