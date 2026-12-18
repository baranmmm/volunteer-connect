// Server only: venue and address search for the event form. Photon (https://photon.komoot.io, OpenStreetMap data,
// free and keyless) behind one function, so the provider can be swapped here. UK results only, biased towards the
// branch, at most 5; cached in place_search_cache (service role) for 30 days, so a repeated search is never sent again.
// Never throws: a failing provider gives no suggestions (the organiser types the address; the postcode lookup still
// places the pin). PLACES_PROVIDER=fixture (the e2e app server only) answers from FIXTURE without any network call.
import { z } from "zod";
import { normalisePostcode } from "@/lib/branch-map";
import type { PlaceSuggestion } from "@/lib/place-search";

export const PLACE_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const PLACE_TIMEOUT_MS = 4000;
export const MAX_SUGGESTIONS = 5;
const API = "https://photon.komoot.io/api/";
/** Generic client name and the site (Photon's fair-use policy asks for an identifying User-Agent; nothing personal). */
const USER_AGENT = "DialogueSocietyPlatform/1.0 (+https://ds-volunteer.lovable.app)";
/** The UK and its waters: west, south, east, north. */
const UK_BBOX = "-8.7,49.8,1.9,60.9";

export type PlaceBias = { latitude: number; longitude: number } | null;
export type PlaceCache = {
  get: (key: string) => Promise<{ results: PlaceSuggestion[]; fetchedAt: Date } | null>;
  put: (key: string, results: PlaceSuggestion[]) => Promise<void>;
};
export type PlaceSearchOptions = {
  cache: PlaceCache;
  fetch?: typeof fetch | undefined;
  now?: () => Date;
  provider?: string | undefined;
};

const feature = z.object({
  geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]).rest(z.number()) }),
  properties: z
    .object({
      osm_type: z.string().optional(),
      osm_id: z.union([z.number(), z.string()]).optional(),
      type: z.string().optional(),
      name: z.string().optional(),
      housenumber: z.string().optional(),
      street: z.string().optional(),
      locality: z.string().optional(),
      district: z.string().optional(),
      city: z.string().optional(),
      county: z.string().optional(),
      postcode: z.string().optional(),
      countrycode: z.string().optional(),
    })
    .passthrough(),
});
const collection = z.object({ features: z.array(z.unknown()) });

const inUk = (lat: number, lng: number) => lat >= 49 && lat <= 61 && lng >= -9 && lng <= 3;
const clean = (v: string | undefined) => v?.replace(/\s+/g, " ").trim() || "";

/** One Photon feature as a suggestion: venue name, address (street, town, postcode last), postcode and point. */
export function toSuggestion(raw: unknown): PlaceSuggestion | null {
  const parsed = feature.safeParse(raw);
  if (!parsed.success) return null;
  const p = parsed.data.properties;
  const [lng, lat] = parsed.data.geometry.coordinates;
  if (p.countrycode && p.countrycode.toUpperCase() !== "GB") return null;
  if (!inUk(lat, lng)) return null;
  const name = clean(p.name);
  const street = clean([p.housenumber, p.street].filter(Boolean).join(" "));
  const town = clean(p.city) || clean(p.locality) || clean(p.district) || clean(p.county);
  const postcodeText = clean(p.postcode).toUpperCase();
  const postcode = postcodeText ? normalisePostcode(postcodeText) || null : null;
  // A street or a town on its own is an address, not a venue.
  const isPlaceName =
    name &&
    !["street", "city", "town", "village", "district", "county", "locality"].includes(p.type ?? "");
  const venue = isPlaceName && name !== street ? name : "";
  const firstLine = street || (!venue && name ? name : "");
  const address = [firstLine, town !== firstLine ? town : "", postcode ?? postcodeText]
    .filter(Boolean)
    .join(", ");
  if (!venue && !address) return null;
  return {
    id: `${p.osm_type ?? "x"}${p.osm_id ?? `${lat},${lng}`}`,
    venue,
    address,
    postcode,
    latitude: lat,
    longitude: lng,
  };
}

/** Distinct suggestions (same venue and address once), at most MAX_SUGGESTIONS. */
export function parsePhoton(json: unknown): PlaceSuggestion[] {
  const parsed = collection.safeParse(json);
  if (!parsed.success) return [];
  const seen = new Set<string>();
  const out: PlaceSuggestion[] = [];
  for (const f of parsed.data.features) {
    const s = toSuggestion(f);
    if (!s) continue;
    const key = `${s.venue}|${s.address}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= MAX_SUGGESTIONS) break;
  }
  return out;
}

export function photonUrl(query: string, bias: PlaceBias) {
  const params = new URLSearchParams({ q: query, limit: "10", lang: "en", bbox: UK_BBOX });
  if (bias) {
    params.set("lat", bias.latitude.toFixed(4));
    params.set("lon", bias.longitude.toFixed(4));
  }
  return `${API}?${params.toString()}`;
}

export const normaliseQuery = (q: string) => q.toLowerCase().replace(/\s+/g, " ").trim();

/** Canned answers for the e2e app server: "zzfail" fails, "zznone" finds nothing, anything else gets FIXTURE. */
export const FIXTURE: PlaceSuggestion[] = [
  {
    id: "fixture-1",
    venue: "Rochester Cathedral",
    address: "Boley Hill, Rochester, ME1 1SX",
    postcode: "ME1 1SX",
    latitude: 51.3891,
    longitude: 0.5034,
  },
  {
    id: "fixture-2",
    venue: "MidKent College",
    address: "Prince Arthur Road, Gillingham, ME7 1FN",
    postcode: "ME7 1FN",
    latitude: 51.3912,
    longitude: 0.5463,
  },
];

export async function searchPlaces(
  query: string,
  bias: PlaceBias,
  options: PlaceSearchOptions,
): Promise<PlaceSuggestion[]> {
  const q = normaliseQuery(query);
  if (q.length < 3) return [];
  if (options.provider === "fixture") {
    if (q.includes("zzfail") || q.includes("zznone")) return [];
    return FIXTURE;
  }
  const key =
    `photon|${q}|${bias ? `${bias.latitude.toFixed(2)},${bias.longitude.toFixed(2)}` : ""}`.slice(
      0,
      300,
    );
  const now = (options.now ?? (() => new Date()))();
  const cached = await options.cache.get(key).catch(() => null);
  if (cached && now.getTime() - cached.fetchedAt.getTime() < PLACE_CACHE_MAX_AGE_MS)
    return cached.results;
  try {
    const res = await (options.fetch ?? fetch)(photonUrl(q, bias), {
      signal: AbortSignal.timeout(PLACE_TIMEOUT_MS),
      headers: { accept: "application/json", "user-agent": USER_AGENT },
    });
    if (!res.ok) return cached?.results ?? [];
    const results = parsePhoton(await res.json());
    await options.cache.put(key, results).catch(() => undefined);
    return results;
  } catch {
    return cached?.results ?? [];
  }
}

type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;
const cachedResults = z.array(
  z.object({
    id: z.string(),
    venue: z.string(),
    address: z.string(),
    postcode: z.string().nullable(),
    latitude: z.number(),
    longitude: z.number(),
  }),
);

/** place_search_cache through the service-role client. */
export function supabasePlaceCache(admin: AdminClient): PlaceCache {
  return {
    async get(key) {
      const { data, error } = await admin
        .from("place_search_cache")
        .select("results, fetched_at")
        .eq("key", key)
        .maybeSingle();
      if (error || !data) return null;
      const results = cachedResults.safeParse(data.results);
      return results.success
        ? { results: results.data, fetchedAt: new Date(data.fetched_at) }
        : null;
    },
    async put(key, results) {
      const { error } = await admin
        .from("place_search_cache")
        .upsert({ key, results, fetched_at: new Date().toISOString() });
      if (error) throw new Error(error.message);
    },
  };
}
