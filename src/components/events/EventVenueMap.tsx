// The venue map of an event (loaded lazily, in the browser only): CARTO Positron tiles (OpenStreetMap without a key)
// and one pin on the venue. With `onMove` the pin can be dragged (the event form's pin picker). With `satellite` (the
// ArcGIS key) Esri imagery and its labels replace the map tiles; an error before the first tile loads (a refused key)
// calls `onSatelliteError`.
import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "@/components/regions/branch-map.css";
import "./event-venue-map.css";
import { themedBasemap } from "@/lib/map-tiles";
import { useTheme } from "@/lib/theme";
import { satelliteTiles, type TileSpec } from "@/lib/satellite-tiles";
import type { VenuePoint } from "@/lib/event-key-info";

const PIN = L.divIcon({
  className: "event-venue-pin",
  html: '<svg viewBox="0 0 24 32" width="32" height="42" aria-hidden="true"><path d="M12 0C5.4 0 0 5.2 0 11.7 0 20.4 12 32 12 32s12-11.6 12-20.3C24 5.2 18.6 0 12 0z"/><circle cx="12" cy="11.5" r="4.5" fill="#fff"/></svg>',
  iconSize: [32, 42],
  iconAnchor: [16, 42],
});
const ZOOM = 16;

type Props = {
  point: VenuePoint;
  /** The marker's accessible name (the venue). */
  label: string;
  onMove?: ((point: VenuePoint) => void) | undefined;
  /** A still picture of the place (the key info card): no controls, no panning or zooming, no attribution (the card
   *  shows it under the map), the pin not focusable. */
  still?: boolean | undefined;
  /** The ArcGIS key while Satellite is chosen; null or missing: the map tiles. */
  satellite?: string | null | undefined;
  onSatelliteError?: (() => void) | undefined;
};

export default function EventVenueMap({
  point,
  label,
  onMove,
  still = false,
  satellite = null,
  onSatelliteError,
}: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const marker = useRef<L.Marker | null>(null);
  const base = useRef<ReturnType<typeof themedBasemap> | null>(null);
  const { dark } = useTheme();
  const darkNow = useRef(dark);
  darkNow.current = dark;
  const move = useRef(onMove);
  move.current = onMove;
  const failed = useRef(onSatelliteError);
  failed.current = onSatelliteError;
  const draggable = !!onMove;

  useEffect(() => {
    if (!el.current) return;
    const m = L.map(
      el.current,
      still
        ? {
            zoomControl: false,
            attributionControl: false,
            dragging: false,
            touchZoom: false,
            doubleClickZoom: false,
            scrollWheelZoom: false,
            boxZoom: false,
            keyboard: false,
          }
        : {
            scrollWheelZoom: false,
            keyboard: true,
            // On touch screens one finger scrolls the page (the picker drags the pin).
            dragging: draggable || !L.Browser.mobile,
          },
    );
    if (!still)
      m.attributionControl.setPrefix(
        '<a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a>',
      );
    // The Map layer: CARTO light or dark with the theme (OpenStreetMap without a key or when CARTO fails).
    base.current = themedBasemap(L, el.current, { dark: darkNow.current, maxZoom: 19 });
    base.current.layer.addTo(m);
    const mk = L.marker([point.latitude, point.longitude], {
      icon: PIN,
      title: label,
      alt: label,
      keyboard: draggable,
      interactive: !still,
      draggable,
      autoPan: true,
    }).addTo(m);
    mk.on("dragend", () => {
      const p = mk.getLatLng();
      move.current?.({ latitude: p.lat, longitude: p.lng });
    });
    m.setView([point.latitude, point.longitude], ZOOM);
    map.current = m;
    marker.current = mk;
    // The container can get its size after the first layout (a dialog or a section opening): measure again then.
    const resize = new ResizeObserver(() => m.invalidateSize());
    resize.observe(el.current);
    const frame = requestAnimationFrame(() => m.invalidateSize());
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      m.remove();
      map.current = null;
      marker.current = null;
      base.current = null;
    };
    // The map is built once; later points move the pin below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Map or Satellite. The imagery and the labels come straight from ArcGIS (the key's referrer restriction needs the
  // browser's own request); a layer that fails before any of its tiles loaded means the key was refused.
  useEffect(() => {
    const m = map.current;
    const box = el.current;
    if (!m || !box) return;
    if (!satellite) {
      if (base.current && !m.hasLayer(base.current.layer)) base.current.layer.addTo(m);
      if (base.current) box.dataset["basemap"] = base.current.provider();
      return;
    }
    const tiles = satelliteTiles(satellite);
    const layer = (spec: TileSpec) => {
      let loaded = false;
      const t = L.tileLayer(spec.url, {
        maxZoom: 19,
        maxNativeZoom: spec.maxNativeZoom,
        tileSize: spec.tileSize,
        zoomOffset: spec.zoomOffset,
        attribution: spec.attribution,
        detectRetina: false,
      });
      t.on("tileload", () => {
        loaded = true;
      });
      t.on("tileerror", () => {
        if (!loaded) failed.current?.();
      });
      return t;
    };
    const imagery = layer(tiles.imagery);
    const labels = layer(tiles.labels);
    base.current?.layer.remove();
    imagery.addTo(m);
    labels.addTo(m);
    box.dataset["basemap"] = "satellite";
    return () => {
      imagery.remove();
      labels.remove();
    };
  }, [satellite]);

  // Light or dark Map tiles with the theme (Satellite stays as it is).
  useEffect(() => base.current?.setDark(dark), [dark]);

  // A new point (another postcode): move the pin and the view.
  useEffect(() => {
    const m = map.current;
    const mk = marker.current;
    if (!m || !mk) return;
    const current = mk.getLatLng();
    if (current.lat === point.latitude && current.lng === point.longitude) return;
    mk.setLatLng([point.latitude, point.longitude]);
    m.setView([point.latitude, point.longitude], Math.max(m.getZoom(), ZOOM - 1));
  }, [point.latitude, point.longitude]);

  return (
    <div
      ref={el}
      data-testid="event-venue-map-canvas"
      data-draggable={draggable ? "true" : undefined}
      // isolate: Leaflet's layers (z-index 400-1000) stay inside the map, under dialogs, menus and suggestions.
      className="branch-map event-venue-map relative isolate z-0 h-full w-full"
    />
  );
}
