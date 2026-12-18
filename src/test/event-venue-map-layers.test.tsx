// The venue map with real Leaflet (jsdom): Map / Satellite swaps the tile layers, and a satellite tile that fails before
// any loaded (a refused key) reports it. jsdom has no layout, so the map is given a size.
import { render, fireEvent, cleanup, act } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import L from "leaflet";
import EventVenueMap from "@/components/events/EventVenueMap";

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(L.Map.prototype, "getSize").mockReturnValue(L.point(240, 240));
});
afterEach(cleanup);

const point = { latitude: 51.38, longitude: 0.52 };
const tiles = (box: HTMLElement) =>
  Array.from(box.querySelectorAll<HTMLImageElement>("img.leaflet-tile"));

describe("venue map layers", () => {
  it("shows the map tiles, then Esri imagery with labels on Satellite, and the map again on Map", async () => {
    const { container, rerender } = render(<EventVenueMap point={point} label="Venue" still />);
    const box = container.querySelector<HTMLElement>('[data-testid="event-venue-map-canvas"]')!;
    expect(box.dataset["basemap"]).toBe("osm");
    expect(tiles(box).every((t) => t.src.includes("openstreetmap.org"))).toBe(true);
    rerender(<EventVenueMap point={point} label="Venue" still satellite="test-key" />);
    expect(box.dataset["basemap"]).toBe("satellite");
    const srcs = tiles(box).map((t) => t.src);
    expect(
      srcs.some(
        (s) => s.startsWith("https://ibasemaps-api.arcgis.com/") && s.endsWith("?token=test-key"),
      ),
    ).toBe(true);
    expect(srcs.some((s) => s.includes("/arcgis/imagery/labels/static/tile/"))).toBe(true);
    expect(srcs.some((s) => s.includes("openstreetmap.org"))).toBe(false);
    rerender(<EventVenueMap point={point} label="Venue" still satellite={null} />);
    expect(box.dataset["basemap"]).toBe("osm");
    expect(tiles(box).some((t) => t.src.includes("arcgis.com"))).toBe(false);
  });
  it("reports a satellite tile that fails before any loaded; not one failing after tiles loaded", async () => {
    const refused = vi.fn();
    const { container } = render(
      <EventVenueMap
        point={point}
        label="Venue"
        still
        satellite="bad"
        onSatelliteError={refused}
      />,
    );
    const imagery = () => tiles(container).filter((t) => t.src.includes("ibasemaps-api"));
    await act(async () => fireEvent.error(imagery()[0]!));
    expect(refused).toHaveBeenCalledTimes(1);
    cleanup();
    const ok = vi.fn();
    const second = render(
      <EventVenueMap point={point} label="Venue" still satellite="good" onSatelliteError={ok} />,
    );
    const first = tiles(second.container).filter((t) => t.src.includes("ibasemaps-api"));
    await act(async () => fireEvent.load(first[0]!));
    await act(async () => fireEvent.error(first[0]!));
    expect(ok).not.toHaveBeenCalled();
  });
});
