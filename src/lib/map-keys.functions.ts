import { createServerFn } from "@tanstack/react-start";

// The browser keys of the venue map. No auth middleware on purpose: the public event page needs them too.
//
// ARCGIS_API_KEY (a Lovable secret, server-side only by name): an ArcGIS Location Platform key with only the
// "Static basemap tiles" privilege, referrer-restricted to the published app. It is public by design: the browser
// sends it with each tile request straight to ArcGIS (never through our server), and the referrer restriction is what
// protects it. Missing (local dev, e2e): null, and the Map / Satellite toggle stays hidden. Never logged.
export const getMapKeys = createServerFn({ method: "GET" }).handler(async () => {
  const arcgis = process.env["ARCGIS_API_KEY"]?.trim();
  return { arcgis: arcgis || null };
});
