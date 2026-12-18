import { afterEach, describe, expect, it, vi } from "vitest";
import {
  loadArcgisKey,
  readVenueMapLayer,
  refuseSatellite,
  resetSatelliteForTests,
  satelliteRefused,
  satelliteTiles,
  saveVenueMapLayer,
} from "@/lib/satellite-tiles";

afterEach(() => {
  resetSatelliteForTests();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("satellite tiles", () => {
  it("asks ArcGIS directly: World Imagery and the imagery labels on top, with the key as the token", () => {
    const tiles = satelliteTiles(" k&y ");
    expect(tiles.imagery.url).toBe(
      "https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=k%26y",
    );
    expect(tiles.labels.url).toBe(
      "https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/v1/arcgis/imagery/labels/static/tile/{z}/{y}/{x}?token=k%26y",
    );
    // The static service: 512 px tiles, one zoom level less.
    expect(tiles.labels).toMatchObject({ tileSize: 512, zoomOffset: -1 });
    expect(tiles.imagery.attribution).toContain("Powered by Esri");
    expect(tiles.imagery.url).not.toContain("services.arcgisonline.com");
  });
  it("remembers Map or Satellite for the session, and falls back to Map when storage fails", () => {
    expect(readVenueMapLayer()).toBe("map");
    saveVenueMapLayer("satellite");
    expect(readVenueMapLayer()).toBe("satellite");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readVenueMapLayer()).toBe("map");
    expect(() => saveVenueMapLayer("satellite")).not.toThrow();
  });
  it("asks the server for the key once per page, null when missing or failing; a refusal sticks", async () => {
    const load = vi.fn(async () => ({ arcgis: "key" }));
    expect(await loadArcgisKey(load)).toBe("key");
    expect(await loadArcgisKey(load)).toBe("key");
    expect(load).toHaveBeenCalledTimes(1);
    resetSatelliteForTests();
    expect(await loadArcgisKey(async () => ({ arcgis: null }))).toBeNull();
    resetSatelliteForTests();
    expect(await loadArcgisKey(() => Promise.reject(new Error("down")))).toBeNull();
    expect(satelliteRefused()).toBe(false);
    refuseSatellite();
    expect(satelliteRefused()).toBe(true);
  });
});
