// Server only: venue and address search for the event form. Photon (https://photon.komoot.io, OpenStreetMap data,
// free and keyless) behind one function, so the provider can be swapped here. UK results only, biased towards the
// branch, at most 5; postcode searches also ask postcodes.io. Answers with suggestions are cached in
// place_search_cache (service role) for 30 days. Never throws: a failing provider gives no suggestions and
// `unavailable` (the organiser types the address; the postcode lookup still places the pin). PLACES_PROVIDER=fixture (the e2e app server only) answers from FIXTURE without any network call.
import { z } from "zod";
import { normalisePostcode } from "@/lib/branch-map";
import type { PlaceSearchResult, PlaceSuggestion } from "@/lib/place-search";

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
      osm_key: z.string().optional(),
      osm_value: z.string().optional(),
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
  // Postcode areas come from postcodes.io (postcodeSuggestions), with their towns.
  if (p.osm_value === "postcode") return null;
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

/**
 * The search as it is sent: one space between words, "St.John's" → "st. john's" (abbreviations followed by a name),
 * typographic apostrophes as plain ones. Lower case (the cache key).
 */
export const normaliseQuery = (q: string) =>
  q
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/\b(st|mt|ste|dr|rd)\.(?=\S)/g, "$1. ")
    .replace(/\s+/g, " ")
    .trim();

/** The same search without apostrophes ("st johns"), tried when the first finds nothing. */
const withoutApostrophes = (q: string) => q.replace(/'/g, "").replace(/\s+/g, " ").trim();

/** A full or partial UK postcode ("ME4", "ME4 4", "ME4 4AB"). */
const POSTCODE_QUERY = /^[a-z]{1,2}\d[a-z\d]?(?:\s*\d[a-z]{0,2})?$/i;
export const looksLikePostcode = (q: string) => POSTCODE_QUERY.test(q.trim());

const POSTCODES_API = "https://api.postcodes.io";
const postcodeRow = z.object({
  postcode: z.string(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  admin_district: z.string().nullable().optional(),
  admin_ward: z.string().nullable().optional(),
  parish: z.string().nullable().optional(),
});
type PostcodeRow = z.infer<typeof postcodeRow>;

function postcodeSuggestion(row: PostcodeRow): PlaceSuggestion | null {
  if (row.latitude == null || row.longitude == null || !inUk(row.latitude, row.longitude))
    return null;
  const postcode = normalisePostcode(row.postcode) || row.postcode;
  const area = clean(row.admin_ward ?? undefined);
  const town = clean(row.admin_district ?? undefined);
  return {
    id: `pc-${postcode}`,
    venue: "",
    address: [area, town !== area ? town : "", postcode].filter(Boolean).join(", "),
    postcode,
    latitude: row.latitude,
    longitude: row.longitude,
  };
}

type Fetched<T> = { ok: true; value: T } | { ok: false };

async function getJson(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
): Promise<Fetched<unknown>> {
  try {
    const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(PLACE_TIMEOUT_MS) });
    if (!res.ok) {
      // Status only (never the search text): shows in the server logs when a provider refuses us.
      console.warn(`[places] ${new URL(url).host} answered ${res.status}`);
      return { ok: false };
    }
    return { ok: true, value: await res.json() };
  } catch (e) {
    console.warn(`[places] ${new URL(url).host} failed: ${(e as Error)?.name ?? "error"}`);
    return { ok: false };
  }
}

/**
 * postcodes.io for a postcode search: a full postcode is looked up; a partial one is completed (autocomplete) and
 * the completions placed in one bulk lookup. Not found is an answer (ok, empty); a failed request is not.
 */
export async function postcodeSuggestions(
  query: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Fetched<PlaceSuggestion[]>> {
  const headers = { accept: "application/json" };
  const full = normalisePostcode(query);
  if (full) {
    const res = await getJson(
      `${POSTCODES_API}/postcodes/${encodeURIComponent(full)}`,
      { headers },
      async (url, init) => {
        const r = await fetchImpl(url, init);
        // 404 = no such postcode: an answer, not a failure.
        return r.status === 404
          ? new Response(JSON.stringify({ result: null }), { status: 200 })
          : r;
      },
    );
    if (!res.ok) return res;
    const row = postcodeRow.safeParse((res.value as { result?: unknown })?.result);
    const one = row.success ? postcodeSuggestion(row.data) : null;
    return { ok: true, value: one ? [one] : [] };
  }
  const auto = await getJson(
    `${POSTCODES_API}/postcodes/${encodeURIComponent(query.trim().toUpperCase())}/autocomplete?limit=${MAX_SUGGESTIONS}`,
    { headers },
    fetchImpl,
  );
  if (!auto.ok) return auto;
  const codes = z.array(z.string()).safeParse((auto.value as { result?: unknown })?.result);
  if (!codes.success || !codes.data.length) return { ok: true, value: [] };
  const bulk = await getJson(
    `${POSTCODES_API}/postcodes`,
    {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ postcodes: codes.data.slice(0, MAX_SUGGESTIONS) }),
    },
    fetchImpl,
  );
  if (!bulk.ok) return bulk;
  const rows = z
    .array(z.object({ result: postcodeRow.nullable() }))
    .safeParse((bulk.value as { result?: unknown })?.result);
  if (!rows.success) return { ok: true, value: [] };
  return {
    ok: true,
    value: rows.data
      .flatMap((r) => (r.result ? [postcodeSuggestion(r.result)] : []))
      .filter((x): x is PlaceSuggestion => !!x),
  };
}

async function photon(
  q: string,
  bias: PlaceBias,
  fetchImpl: typeof fetch,
): Promise<Fetched<PlaceSuggestion[]>> {
  const res = await getJson(
    photonUrl(q, bias),
    { headers: { accept: "application/json", "user-agent": USER_AGENT } },
    fetchImpl,
  );
  return res.ok ? { ok: true, value: parsePhoton(res.value) } : res;
}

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

/**
 * Suggestions for a search: postcodes.io first for a postcode-like search, then Photon (again without apostrophes
 * when it finds nothing); at most 5. Only answers with suggestions are cached (30 days): an empty or failed search is
 * asked again next time, and an empty cached answer counts as not cached. `unavailable`: every provider failed.
 */
export async function searchPlaces(
  query: string,
  bias: PlaceBias,
  options: PlaceSearchOptions,
): Promise<PlaceSearchResult> {
  const q = normaliseQuery(query);
  if (q.length < 3) return { places: [], unavailable: false };
  if (options.provider === "fixture") {
    if (q.includes("zzfail")) return { places: [], unavailable: true };
    if (q.includes("zznone")) return { places: [], unavailable: false };
    return { places: FIXTURE, unavailable: false };
  }
  const key =
    `places2|${q}|${bias ? `${bias.latitude.toFixed(2)},${bias.longitude.toFixed(2)}` : ""}`.slice(
      0,
      300,
    );
  const now = (options.now ?? (() => new Date()))();
  const cached = await options.cache.get(key).catch(() => null);
  if (cached?.results.length && now.getTime() - cached.fetchedAt.getTime() < PLACE_CACHE_MAX_AGE_MS)
    return { places: cached.results, unavailable: false };
  const fetchImpl = options.fetch ?? fetch;
  const answers: Fetched<PlaceSuggestion[]>[] = [];
  if (looksLikePostcode(q)) answers.push(await postcodeSuggestions(q, fetchImpl));
  let first = await photon(q, bias, fetchImpl);
  if (first.ok && !first.value.length && q.includes("'"))
    first = await photon(withoutApostrophes(q), bias, fetchImpl);
  answers.push(first);
  const seen = new Set<string>();
  const places = answers
    .flatMap((a) => (a.ok ? a.value : []))
    .filter((p) => {
      const k = `${p.venue}|${p.address}`.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, MAX_SUGGESTIONS);
  if (places.length) {
    await options.cache.put(key, places).catch(() => undefined);
    return { places, unavailable: false };
  }
  // A stale cached answer is better than nothing when the providers fail.
  if (answers.every((a) => !a.ok))
    return cached?.results.length
      ? { places: cached.results, unavailable: false }
      : { places: [], unavailable: true };
  return { places: [], unavailable: false };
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
