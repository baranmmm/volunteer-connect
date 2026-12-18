import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink, Navigation } from "lucide-react";
import { Button } from "@/components/ui/button";
import { googleMapsLinks, type VenuePoint } from "@/lib/event-key-info";
import { pageBasemapTiles } from "@/lib/map-tiles";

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

/** "Open in Google Maps" and "Directions" as small buttons (under the venue in the key info card). */
export function MapButtons({ location }: { location: string }) {
  const { t } = useTranslation();
  const links = googleMapsLinks(location);
  return (
    <div className="flex flex-wrap gap-2 pt-1">
      <Button asChild variant="outline" size="sm" className="h-9">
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
      <Button asChild variant="outline" size="sm" className="h-9">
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
  );
}

/**
 * The small square map of the key info card (120 px on phones, 160 px wider): a still picture with the venue pin.
 * Tapping it opens Google Maps (the same link as "Open in Google Maps"); it has no controls. The tile credit sits
 * under it in small print.
 */
export function EventLocationMap({
  location,
  point,
  venue,
}: {
  location: string;
  point: VenuePoint;
  venue: string;
}) {
  const { t } = useTranslation();
  const [ref, near] = useNearScreen<HTMLDivElement>();
  const links = googleMapsLinks(location);
  // Known in the browser only (the CARTO key depends on the host): no credit before the map itself loads.
  const provider = near ? pageBasemapTiles().provider : null;
  return (
    <figure data-testid="event-location-map" className="m-0 shrink-0">
      <div
        ref={ref}
        data-testid="event-venue-map"
        className="relative isolate size-[120px] overflow-hidden rounded-lg border bg-muted sm:size-40"
      >
        {near && (
          <Suspense fallback={null}>
            <EventVenueMap point={point} label={venue} still />
          </Suspense>
        )}
        <a
          data-testid="event-venue-map-link"
          href={links.search}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${t("events.keyInfo.openInMaps")}: ${venue}`}
          className="absolute inset-0 z-10 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
      {provider && (
        <figcaption className="mt-0.5 w-[120px] truncate text-[10px] leading-tight text-muted-foreground sm:w-40">
          ©{" "}
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
          >
            OpenStreetMap
          </a>
          {provider === "carto" && (
            <>
              {" "}
              ©{" "}
              <a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer">
                CARTO
              </a>
            </>
          )}
        </figcaption>
      )}
    </figure>
  );
}
