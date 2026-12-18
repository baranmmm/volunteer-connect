import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink, Navigation } from "lucide-react";
import { Button } from "@/components/ui/button";
import { googleMapsLinks, type VenuePoint } from "@/lib/event-key-info";
import { pageBasemapTiles } from "@/lib/map-tiles";
import { getMapKeys } from "@/lib/map-keys.functions";
import {
  loadArcgisKey,
  readVenueMapLayer,
  refuseSatellite,
  satelliteRefused,
  saveVenueMapLayer,
  type VenueMapLayer,
} from "@/lib/satellite-tiles";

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
 * The small square map of the key info card (160 px on phones, 240 px wider): a still picture with the venue pin.
 * Tapping it opens Google Maps (the same link as "Open in Google Maps"); it has no zoom controls. With the ArcGIS key
 * configured, a small Map / Satellite toggle sits in its top right corner (the choice is kept for the browser
 * session). The tile credit of the shown layer sits under it in small print.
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
  const [arcgis, setArcgis] = useState<string | null>(null);
  const [layer, setLayer] = useState<VenueMapLayer>("map");
  useEffect(() => {
    if (!near) return;
    let live = true;
    void loadArcgisKey(() => getMapKeys()).then((key) => {
      if (!live || !key || satelliteRefused()) return;
      setArcgis(key);
      setLayer(readVenueMapLayer());
    });
    return () => {
      live = false;
    };
  }, [near]);
  const choose = (next: VenueMapLayer) => {
    setLayer(next);
    saveVenueMapLayer(next);
  };
  const refused = () => {
    refuseSatellite();
    setArcgis(null);
    setLayer("map");
  };
  const satellite = arcgis && layer === "satellite" ? arcgis : null;
  // Known in the browser only (the CARTO key depends on the host): no credit before the map itself loads.
  const provider = near ? pageBasemapTiles().provider : null;
  const link = "underline-offset-2 hover:underline";
  return (
    <figure data-testid="event-location-map" className="m-0 shrink-0">
      <div
        ref={ref}
        data-testid="event-venue-map"
        data-layer={satellite ? "satellite" : "map"}
        className="relative isolate size-40 overflow-hidden rounded-lg border bg-muted sm:size-60"
      >
        {near && (
          <Suspense fallback={null}>
            <EventVenueMap
              point={point}
              label={venue}
              still
              satellite={satellite}
              onSatelliteError={refused}
            />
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
        {arcgis && (
          <div
            role="group"
            aria-label={t("events.keyInfo.mapLayer")}
            data-testid="event-venue-map-layer"
            className="absolute right-1.5 top-1.5 z-20 flex rounded-md border bg-background/95 p-0.5 text-[11px] font-semibold leading-none shadow-sm"
          >
            {(["map", "satellite"] as const).map((option) => (
              <button
                key={option}
                type="button"
                data-testid={`event-venue-map-layer-${option}`}
                aria-pressed={layer === option}
                onClick={() => choose(option)}
                className={`min-h-6 rounded px-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  layer === option
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground hover:bg-muted"
                }`}
              >
                {t(option === "map" ? "events.keyInfo.layerMap" : "events.keyInfo.layerSatellite")}
              </button>
            ))}
          </div>
        )}
      </div>
      {provider && (
        <figcaption
          data-testid="event-venue-map-credit"
          className="mt-0.5 w-40 text-[10px] leading-tight text-muted-foreground sm:w-60"
        >
          {satellite ? (
            <>
              Powered by{" "}
              <a
                className={link}
                href="https://www.esri.com"
                target="_blank"
                rel="noopener noreferrer"
              >
                Esri
              </a>{" "}
              · Esri, Maxar, Earthstar Geographics, TomTom, Garmin, FAO, NOAA, USGS, ©{" "}
              <a
                className={link}
                href="https://www.openstreetmap.org/copyright"
                target="_blank"
                rel="noopener noreferrer"
              >
                OpenStreetMap
              </a>{" "}
              contributors and the GIS User Community
            </>
          ) : (
            <>
              ©{" "}
              <a
                className={link}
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
                  <a
                    className={link}
                    href="https://carto.com/attributions"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    CARTO
                  </a>
                </>
              )}
            </>
          )}
        </figcaption>
      )}
    </figure>
  );
}
