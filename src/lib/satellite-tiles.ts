// The Satellite layer of the venue map: Esri World Imagery with ArcGIS's imagery labels on top (street and place
// names), both requested by the browser with the public, referrer-restricted ARCGIS_API_KEY. No imports: safe in any
// chunk.

export type VenueMapLayer = "map" | "satellite";

export type TileSpec = {
  url: string;
  attribution: string;
  maxNativeZoom: number;
  tileSize: number;
  zoomOffset: number;
};

const ESRI_IMAGERY_ATTRIBUTION =
  "Powered by Esri | Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community";
const ESRI_LABELS_ATTRIBUTION =
  "Esri, TomTom, Garmin, FAO, NOAA, USGS, © OpenStreetMap contributors, and the GIS User Community";

/** The imagery (256 px tiles) and the labels (the static basemap tiles service: 512 px tiles, one zoom level less). */
export function satelliteTiles(key: string): { imagery: TileSpec; labels: TileSpec } {
  const token = encodeURIComponent(key.trim());
  return {
    imagery: {
      url: `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${token}`,
      attribution: ESRI_IMAGERY_ATTRIBUTION,
      maxNativeZoom: 19,
      tileSize: 256,
      zoomOffset: 0,
    },
    labels: {
      url: `https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/v1/arcgis/imagery/labels/static/tile/{z}/{y}/{x}?token=${token}`,
      attribution: ESRI_LABELS_ATTRIBUTION,
      maxNativeZoom: 22,
      tileSize: 512,
      zoomOffset: -1,
    },
  };
}

const CHOICE_KEY = "dsvh.venue-map-layer";

/** The layer chosen earlier in this browser session (Map when none, or when sessionStorage is unavailable). */
export function readVenueMapLayer(): VenueMapLayer {
  try {
    return sessionStorage.getItem(CHOICE_KEY) === "satellite" ? "satellite" : "map";
  } catch {
    return "map";
  }
}

export function saveVenueMapLayer(layer: VenueMapLayer) {
  try {
    sessionStorage.setItem(CHOICE_KEY, layer);
  } catch {
    // Private mode or storage blocked: the choice lasts for this page only.
  }
}

let keyRequest: Promise<string | null> | null = null;

/** The ArcGIS key, asked of the server once per page load (null when it is not configured or the request fails). */
export function loadArcgisKey(
  load: () => Promise<{ arcgis: string | null }>,
): Promise<string | null> {
  keyRequest ??= load().then(
    (k) => k.arcgis,
    () => null,
  );
  return keyRequest;
}

let refused = false;

/** A satellite layer failed before any tile loaded (the key was refused): Map only, for the rest of the page load. */
export function refuseSatellite() {
  refused = true;
}

export function satelliteRefused() {
  return refused;
}

/** Tests only: forget the cached key and a refusal. */
export function resetSatelliteForTests() {
  keyRequest = null;
  refused = false;
}
