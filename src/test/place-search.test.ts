import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  FIXTURE,
  looksLikePostcode,
  normaliseQuery,
  parsePhoton,
  photonUrl,
  searchPlaces,
  type PlaceCache,
} from "@/lib/place-search.server";
import { joinVenue, type PlaceSuggestion } from "@/lib/place-search";

// Venue and address search: real answers recorded from Photon and postcodes.io (src/test/fixtures/places, December
// 2026) through the same searchPlaces the server function calls; only the network is replaced.
const recorded = (name: string): unknown =>
  JSON.parse(
    readFileSync(resolve(process.cwd(), "src/test/fixtures/places", `${name}.json`), "utf8"),
  );
const MEDWAY = { latitude: 51.38, longitude: 0.52 };

function memoryCache(): PlaceCache & { store: Map<string, PlaceSuggestion[]> } {
  const store = new Map<string, PlaceSuggestion[]>();
  return {
    store,
    get: async (key) =>
      store.has(key) ? { results: store.get(key)!, fetchedAt: new Date() } : null,
    put: async (key, results) => {
      store.set(key, results);
    },
  };
}
/** A network that answers from the recordings by URL (Photon by query, postcodes.io by path). */
function recordedNetwork(photon: Record<string, string>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.host === "photon.komoot.io") {
      const name = photon[url.searchParams.get("q") ?? ""];
      return json(name ? recorded(name) : { type: "FeatureCollection", features: [] });
    }
    if (url.host === "api.postcodes.io") {
      if (url.pathname === "/postcodes/ME4/autocomplete")
        return json(recorded("postcodes-me4-autocomplete"));
      if (url.pathname === "/postcodes" && init?.method === "POST")
        return json(recorded("postcodes-me4-bulk"));
      if (url.pathname === "/postcodes/ME4%204AB") return json(recorded("postcodes-me4-4ab"));
      return json({ status: 404, error: "Postcode not found" }, 404);
    }
    throw new Error(`unexpected ${url.host}`);
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

describe("search text", () => {
  it("spaces St. and the like, and keeps apostrophes (tried without them when nothing is found)", () => {
    expect(normaliseQuery("St.John's  Church")).toBe("st. john's church");
    expect(normaliseQuery("St John’s Church")).toBe("st john's church");
  });
  it("recognises full and partial postcodes", () => {
    for (const q of ["ME4", "me4 4", "ME4 4AB", "SW1A 1AA", "sw1a"])
      expect(looksLikePostcode(q)).toBe(true);
    for (const q of ["Rochester", "St John's", "12 High Street"])
      expect(looksLikePostcode(q)).toBe(false);
  });
});

describe("searchPlaces with recorded answers", () => {
  it("Rochester Cathedral: the cathedral first, with its street, town and postcode", async () => {
    const network = recordedNetwork({ "rochester cathedral": "photon-rochester-cathedral" });
    const found = await searchPlaces("Rochester Cathedral", MEDWAY, {
      cache: memoryCache(),
      fetch: network,
    });
    expect(found.unavailable).toBe(false);
    expect(found.places[0]).toMatchObject({
      venue: "Rochester Cathedral",
      address: "Black Boy Alley, Rochester, ME1 1SJ",
      postcode: "ME1 1SJ",
    });
    // UK bounds and the branch bias are sent; no postcode lookup for a name.
    const url = new URL(String(network.mock.calls[0]![0]));
    expect(url.searchParams.get("bbox")).toBe("-8.7,49.8,1.9,60.9");
    expect(url.searchParams.get("lat")).toBe("51.3800");
    expect(network).toHaveBeenCalledTimes(1);
  });
  it("St.John's Church Chatham finds the church on Railway Street", async () => {
    const network = recordedNetwork({
      "st. john's church chatham": "photon-st-johns-church-chatham",
    });
    const found = await searchPlaces("St.John's Church Chatham", MEDWAY, {
      cache: memoryCache(),
      fetch: network,
    });
    expect(found.places.map((p) => p.address)).toContain("18 Railway Street, Chatham, ME4 4JT");
  });
  it("tries again without apostrophes when nothing is found", async () => {
    const network = recordedNetwork({ "st johns church": "photon-st-johns-church" });
    const found = await searchPlaces("St Johns' Church", null, {
      cache: memoryCache(),
      fetch: network,
    });
    expect(network).toHaveBeenCalledTimes(2);
    expect(found.places.length).toBeGreaterThan(0);
  });
  it("ME4: postcodes from postcodes.io (with their area), Photon's postcode areas left out", async () => {
    const network = recordedNetwork({ me4: "photon-me4" });
    const found = await searchPlaces("ME4", MEDWAY, { cache: memoryCache(), fetch: network });
    expect(found.places).toHaveLength(5);
    expect(found.places[0]).toMatchObject({ venue: "", postcode: "ME4 3AA" });
    expect(found.places[0]!.address).toMatch(/, Medway, ME4 3AA$/);
    expect(found.places.every((p) => p.postcode?.startsWith("ME4 "))).toBe(true);
  });
  it("ME4 4AB: the postcode with its point", async () => {
    const network = recordedNetwork({ "me4 4ab": "photon-me4-4ab" });
    const found = await searchPlaces("ME4 4AB", MEDWAY, { cache: memoryCache(), fetch: network });
    expect(found.places).toEqual([
      {
        id: "pc-ME4 4AB",
        venue: "",
        address: "Chatham Central & Brompton, Medway, ME4 4AB",
        postcode: "ME4 4AB",
        latitude: 51.380157,
        longitude: 0.526341,
      },
    ]);
  });
});

describe("caching and failures", () => {
  it("caches answers with suggestions only; an empty cached answer is asked again", async () => {
    const cache = memoryCache();
    const network = recordedNetwork({ "rochester cathedral": "photon-rochester-cathedral" });
    await searchPlaces("nowhere at all", null, { cache, fetch: network });
    expect(cache.store.size).toBe(0);
    await searchPlaces("rochester cathedral", null, { cache, fetch: network });
    await searchPlaces("Rochester  Cathedral", null, { cache, fetch: network });
    expect(network).toHaveBeenCalledTimes(2);
    expect(cache.store.size).toBe(1);
    // A stored empty answer (from before this change) counts as not cached.
    const [key] = [...cache.store.keys()];
    cache.store.set(key!, []);
    await searchPlaces("rochester cathedral", null, { cache, fetch: network });
    expect(network).toHaveBeenCalledTimes(3);
  });
  it("says unavailable when the provider fails, never when it simply finds nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failing = vi.fn(async () => {
      throw new TypeError("network");
    }) as unknown as typeof fetch;
    expect(await searchPlaces("rochester", null, { cache: memoryCache(), fetch: failing })).toEqual(
      {
        places: [],
        unavailable: true,
      },
    );
    const refused = vi.fn(
      async () => new Response("no", { status: 403 }),
    ) as unknown as typeof fetch;
    expect(await searchPlaces("rochester", null, { cache: memoryCache(), fetch: refused })).toEqual(
      {
        places: [],
        unavailable: true,
      },
    );
    // The log has the host and the status, never the search text.
    expect(warn.mock.calls.flat().join(" ")).toContain("photon.komoot.io answered 403");
    expect(warn.mock.calls.flat().join(" ")).not.toContain("rochester");
    warn.mockRestore();
    const empty = recordedNetwork({});
    expect(
      await searchPlaces("nowhere at all", null, { cache: memoryCache(), fetch: empty }),
    ).toEqual({
      places: [],
      unavailable: false,
    });
    const never = vi.fn() as unknown as typeof fetch;
    expect((await searchPlaces("ro", null, { cache: memoryCache(), fetch: never })).places).toEqual(
      [],
    );
    expect(never).not.toHaveBeenCalled();
  });
  it("answers from the fixture in the e2e app server, never from the network", async () => {
    const never = vi.fn() as unknown as typeof fetch;
    const options = { cache: memoryCache(), fetch: never, provider: "fixture" };
    expect(await searchPlaces("cathedral", null, options)).toEqual({
      places: FIXTURE,
      unavailable: false,
    });
    expect(await searchPlaces("zznone here", null, options)).toEqual({
      places: [],
      unavailable: false,
    });
    expect(await searchPlaces("zzfail here", null, options)).toEqual({
      places: [],
      unavailable: true,
    });
    expect(never).not.toHaveBeenCalled();
  });
});

describe("parsing and the stored text", () => {
  it("keeps at most five distinct suggestions and ignores malformed answers", () => {
    expect(parsePhoton(recorded("photon-st-johns-church")).length).toBeLessThanOrEqual(5);
    expect(parsePhoton({ nope: true })).toEqual([]);
    expect(parsePhoton({ features: [{ geometry: null }] })).toEqual([]);
    expect(new URL(photonUrl("x y z", null)).searchParams.has("lat")).toBe(false);
  });
  it("joins the venue and the address without repeating the venue", () => {
    expect(joinVenue(" Rochester Cathedral ", "Boley Hill, Rochester, ME1 1SX")).toBe(
      "Rochester Cathedral, Boley Hill, Rochester, ME1 1SX",
    );
    expect(joinVenue("St.John's Church", "St.John's Church")).toBe("St.John's Church");
    expect(joinVenue("St John's Church", "St Johns Church, Railway Street")).toBe(
      "St John's Church, Railway Street",
    );
    expect(joinVenue("", "12 High Street, Gillingham")).toBe("12 High Street, Gillingham");
  });
});
