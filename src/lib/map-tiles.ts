// Basemap tiles shared by the Leaflet maps (Regions & branches, the event venue maps). Only a type import: safe in any
// chunk.
import type * as Leaflet from "leaflet";

const OSM_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>';
const CARTO_ATTRIBUTION = `${OSM_ATTRIBUTION}, © <a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer">CARTO</a>`;

/**
 * The CARTO basemap key: public and referer-restricted to Lovable's domains (*.lovable.app, *.lovableproject.com,
 * lovable.dev), so it is not a secret. It is used only when the page is served from one of those domains — elsewhere
 * (local dev, e2e) CARTO refuses it and the map uses the OpenStreetMap tiles. VITE_CARTO_BASEMAP_KEY overrides it.
 */
export const CARTO_PUBLIC_KEY = "cb1_5f7m_1_d38212198bd936a3d7e4b91c";
const CARTO_HOSTS = [/\.lovable\.app$/, /\.lovableproject\.com$/, /(^|\.)lovable\.dev$/];

/** The CARTO key for this page: the env override, else the public key on an allowed host, else none (OSM). */
export function cartoKey(hostname: string, envKey: string | undefined): string | undefined {
  const own = envKey?.trim();
  if (own) return own;
  return CARTO_HOSTS.some((h) => h.test(hostname.toLowerCase())) ? CARTO_PUBLIC_KEY : undefined;
}

export type BasemapTiles = {
  url: string;
  subdomains: string;
  attribution: string;
  provider: "carto" | "osm";
};

/**
 * The basemap: CARTO Positron (light) or Dark Matter (dark mode, `dark_all`), retina tiles, with the public,
 * domain-restricted key from VITE_CARTO_BASEMAP_KEY; without a key, the OpenStreetMap standard tiles (light only: in
 * dark mode a CSS filter on the tile layer dims them, branch-map.css).
 */
export function basemapTiles(key: string | undefined, dark = false): BasemapTiles {
  const k = key?.trim();
  if (!k)
    return {
      url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      subdomains: "abc",
      attribution: OSM_ATTRIBUTION,
      provider: "osm",
    };
  return {
    // CARTO's raster endpoint with the key as the `key` query parameter (keyless requests get "API KEY REQUIRED"
    // tiles); {r} = "@2x" on retina screens.
    url: `https://basemaps.cartocdn.com/rastertiles/${dark ? "dark_all" : "light_all"}/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(k)}`,
    subdomains: "",
    attribution: CARTO_ATTRIBUTION,
    provider: "carto",
  };
}

/** This page's CARTO key: the Lovable domains (the key is restricted to them), else none (OSM). */
export function pageCartoKey(): string | undefined {
  return cartoKey(
    typeof window === "undefined" ? "" : window.location.hostname,
    import.meta.env["VITE_CARTO_BASEMAP_KEY"] as string | undefined,
  );
}

/** The basemap for this page: CARTO on the Lovable domains, else OSM. */
export function pageBasemapTiles(dark = false): BasemapTiles {
  return basemapTiles(pageCartoKey(), dark);
}

/**
 * The Map layer of a Leaflet map, following the theme: CARTO light_all or dark_all; if CARTO fails before any tile
 * loaded, the light OpenStreetMap tiles take over for this map. `box` gets data-basemap (carto / osm) and
 * data-basemap-theme (light / dark) for the styles and the tests.
 */
export function themedBasemap(
  L: typeof Leaflet,
  box: HTMLElement,
  options: { dark: boolean; maxZoom: number; key?: string | undefined },
) {
  const key = "key" in options ? options.key : pageCartoKey();
  let dark = options.dark;
  let failed = false;
  let loaded = false;
  let tiles = basemapTiles(key, dark);
  const mark = () => {
    box.dataset["basemap"] = tiles.provider;
    box.dataset["basemapTheme"] = dark ? "dark" : "light";
  };
  const layer = L.tileLayer(tiles.url, {
    maxZoom: options.maxZoom,
    subdomains: tiles.subdomains,
    attribution: tiles.attribution,
    // Dark mode dims the OSM fallback on this layer only (not markers, tooltips or controls): branch-map.css.
    className: "branch-map-tiles",
    detectRetina: false,
  });
  layer.on("tileload", () => {
    loaded = true;
  });
  layer.on("tileerror", () => {
    if (loaded || failed || tiles.provider !== "carto") return;
    failed = true;
    tiles = basemapTiles(undefined);
    layer.setUrl(tiles.url);
    mark();
  });
  mark();
  return {
    layer,
    /** The provider now (carto, or osm after a fallback). */
    provider: () => tiles.provider,
    setDark(next: boolean) {
      if (next === dark) return;
      dark = next;
      if (!failed) {
        tiles = basemapTiles(key, dark);
        layer.setUrl(tiles.url);
      }
      mark();
    },
  };
}
