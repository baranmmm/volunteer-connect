import { describe, expect, it, vi } from "vitest";
import {
  FIXTURE,
  parsePhoton,
  photonUrl,
  searchPlaces,
  type PlaceCache,
} from "@/lib/place-search.server";
import { joinVenue, type PlaceSuggestion } from "@/lib/place-search";

// Venue and address search: Photon answers become suggestions (UK only, at most 5), cached; failures give none.
const feature = (properties: Record<string, unknown>, lng = 0.5034, lat = 51.3891) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [lng, lat] },
  properties: { countrycode: "GB", osm_type: "W", osm_id: Math.floor(lat * 1e6), ...properties },
});
const cathedral = feature({
  name: "Rochester Cathedral",
  type: "house",
  street: "Boley Hill",
  city: "Rochester",
  postcode: "me1 1sx",
});
const house = feature(
  {
    type: "house",
    housenumber: "12",
    street: "High Street",
    city: "Gillingham",
    postcode: "ME7 1BB",
  },
  0.55,
  51.38,
);
const street = feature(
  { name: "High Street", type: "street", city: "Chatham", postcode: "ME4" },
  0.52,
  51.37,
);
const paris = feature({ name: "Louvre", countrycode: "FR", city: "Paris" }, 2.33, 48.86);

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
const ok = (json: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(json), { status: 200 })) as unknown as typeof fetch;

describe("Photon results as suggestions", () => {
  it("gives the venue, the address with the postcode last, the postcode and the point", () => {
    expect(parsePhoton({ features: [cathedral, house, street, paris] })).toEqual([
      {
        id: expect.any(String),
        venue: "Rochester Cathedral",
        address: "Boley Hill, Rochester, ME1 1SX",
        postcode: "ME1 1SX",
        latitude: 51.3891,
        longitude: 0.5034,
      },
      {
        id: expect.any(String),
        venue: "",
        address: "12 High Street, Gillingham, ME7 1BB",
        postcode: "ME7 1BB",
        latitude: 51.38,
        longitude: 0.55,
      },
      // A street is an address; a partial postcode is kept in the text but is not a postcode.
      {
        id: expect.any(String),
        venue: "",
        address: "High Street, Chatham, ME4",
        postcode: null,
        latitude: 51.37,
        longitude: 0.52,
      },
    ]);
  });
  it("keeps at most five distinct suggestions and ignores malformed answers", () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      feature({ name: `Hall ${i}`, type: "house", city: "Rochester" }, 0.5, 51.3 + i / 100),
    );
    expect(parsePhoton({ features: [cathedral, cathedral, ...many] })).toHaveLength(5);
    expect(parsePhoton({ nope: true })).toEqual([]);
    expect(parsePhoton({ features: [{ geometry: null }] })).toEqual([]);
  });
  it("asks for UK results biased towards the branch", () => {
    const url = new URL(photonUrl("rochester cathedral", { latitude: 51.38, longitude: 0.52 }));
    expect(url.origin + url.pathname).toBe("https://photon.komoot.io/api/");
    expect(url.searchParams.get("q")).toBe("rochester cathedral");
    expect(url.searchParams.get("bbox")).toBe("-8.7,49.8,1.9,60.9");
    expect(url.searchParams.get("lat")).toBe("51.3800");
    expect(url.searchParams.get("lon")).toBe("0.5200");
    expect(new URL(photonUrl("x y z", null)).searchParams.has("lat")).toBe(false);
  });
});

describe("searchPlaces", () => {
  it("sends one request with our User-Agent, then answers the same search from the cache", async () => {
    const cache = memoryCache();
    const fetchImpl = ok({ features: [cathedral] });
    const first = await searchPlaces("  Rochester  Cathedral ", null, { cache, fetch: fetchImpl });
    expect(first[0]?.venue).toBe("Rochester Cathedral");
    const [, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect((init as RequestInit).headers).toMatchObject({
      "user-agent": expect.stringContaining("DialogueSocietyPlatform"),
    });
    expect(await searchPlaces("rochester cathedral", null, { cache, fetch: fetchImpl })).toEqual(
      first,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it("gives no suggestions when the provider fails, answers badly or the search is too short", async () => {
    const cache = memoryCache();
    const failing = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await searchPlaces("rochester", null, { cache, fetch: failing })).toEqual([]);
    const bad = vi.fn(async () => new Response("busy", { status: 503 })) as unknown as typeof fetch;
    expect(await searchPlaces("rochester", null, { cache, fetch: bad })).toEqual([]);
    const never = vi.fn() as unknown as typeof fetch;
    expect(await searchPlaces("ro", null, { cache, fetch: never })).toEqual([]);
    expect(never).not.toHaveBeenCalled();
  });
  it("answers from the fixture in the e2e app server, never from the network", async () => {
    const never = vi.fn() as unknown as typeof fetch;
    const options = { cache: memoryCache(), fetch: never, provider: "fixture" };
    expect(await searchPlaces("cathedral", null, options)).toEqual(FIXTURE);
    expect(await searchPlaces("zznone here", null, options)).toEqual([]);
    expect(never).not.toHaveBeenCalled();
  });
  it("joins the venue and the address into the stored location", () => {
    expect(joinVenue(" Rochester Cathedral ", "Boley Hill, Rochester, ME1 1SX")).toBe(
      "Rochester Cathedral, Boley Hill, Rochester, ME1 1SX",
    );
    expect(joinVenue("", "12 High Street, Gillingham")).toBe("12 High Street, Gillingham");
  });
});
