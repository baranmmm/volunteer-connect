import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { basemapTiles } from "@/lib/map-tiles";

// The theme choice (src/lib/theme.ts): the head script before the first paint, setTheme, System following the device,
// printing light; and the Map layer's tiles per theme (src/lib/map-tiles.ts).
let deviceDark = false;
const changeListeners = new Set<() => void>();
function mockMedia() {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    get matches() {
      return query.includes("dark") ? deviceDark : !deviceDark;
    },
    media: query,
    addEventListener: (_: string, l: () => void) => changeListeners.add(l),
    removeEventListener: (_: string, l: () => void) => changeListeners.delete(l),
  })) as unknown as typeof window.matchMedia;
}
const root = () => document.documentElement;

beforeEach(() => {
  vi.resetModules();
  deviceDark = false;
  changeListeners.clear();
  mockMedia();
  window.localStorage.clear();
  root().className = "";
  root().removeAttribute("style");
  document.head.innerHTML =
    '<meta name="theme-color" media="(prefers-color-scheme: light)" content="#0B3A52"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#171B21">';
});
afterEach(() => vi.restoreAllMocks());

describe("THEME_SCRIPT (before the first paint)", () => {
  const run = async () => {
    const { THEME_SCRIPT } = await import("@/lib/theme");
    new Function(THEME_SCRIPT)();
  };
  it("no stored choice: System, light on a light device and dark on a dark one", async () => {
    await run();
    expect(root().classList.contains("dark")).toBe(false);
    expect(root().dataset["theme"]).toBe("system");
    deviceDark = true;
    await run();
    expect(root().classList.contains("dark")).toBe(true);
    expect(root().style.colorScheme).toBe("dark");
  });
  it("a stored choice wins over the device; an unknown value counts as System", async () => {
    window.localStorage.setItem("ds-theme", "dark");
    await run();
    expect(root().classList.contains("dark")).toBe(true);
    deviceDark = true;
    window.localStorage.setItem("ds-theme", "light");
    await run();
    expect(root().classList.contains("dark")).toBe(false);
    window.localStorage.setItem("ds-theme", "purple");
    await run();
    expect(root().dataset["theme"]).toBe("system");
    expect(root().classList.contains("dark")).toBe(true);
  });
  it("blocked storage: still runs (System)", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    await run();
    expect(root().dataset["theme"]).toBe("system");
  });
});

describe("setTheme", () => {
  it("applies at once, is remembered, and sets the browser bar colour for an explicit choice", async () => {
    const { setTheme, getTheme } = await import("@/lib/theme");
    setTheme("dark");
    expect(getTheme()).toBe("dark");
    expect(window.localStorage.getItem("ds-theme")).toBe("dark");
    expect(root().classList.contains("dark")).toBe(true);
    const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
    expect(metas.map((m) => m.content)).toEqual(["#171B21", "#171B21"]);
    setTheme("system");
    expect(metas.map((m) => m.content)).toEqual(["#0B3A52", "#171B21"]);
    expect(root().classList.contains("dark")).toBe(false);
  });
  it("System follows a live change of the device setting; Light does not", async () => {
    const { setTheme } = await import("@/lib/theme");
    setTheme("system");
    deviceDark = true;
    changeListeners.forEach((l) => l());
    expect(root().classList.contains("dark")).toBe(true);
    setTheme("light");
    deviceDark = false;
    changeListeners.forEach((l) => l());
    deviceDark = true;
    changeListeners.forEach((l) => l());
    expect(root().classList.contains("dark")).toBe(false);
  });
  it("printing is light, then back to dark", async () => {
    const { setTheme } = await import("@/lib/theme");
    setTheme("dark");
    window.dispatchEvent(new Event("beforeprint"));
    expect(root().classList.contains("dark")).toBe(false);
    window.dispatchEvent(new Event("afterprint"));
    expect(root().classList.contains("dark")).toBe(true);
  });
  it("blocked storage: the choice still applies to the page", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const { setTheme } = await import("@/lib/theme");
    expect(() => setTheme("dark")).not.toThrow();
    expect(root().classList.contains("dark")).toBe(true);
  });
});

describe("Map layer tiles", () => {
  it("CARTO light_all, dark_all in dark mode; OpenStreetMap without a key", () => {
    expect(basemapTiles("k").url).toContain("/rastertiles/light_all/");
    expect(basemapTiles("k", true).url).toContain("/rastertiles/dark_all/");
    expect(basemapTiles("k", true).provider).toBe("carto");
    expect(basemapTiles(undefined, true).provider).toBe("osm");
  });
});

describe("themedBasemap (the Map layer of a Leaflet map)", () => {
  it("switches light_all ↔ dark_all with the theme, and falls back to OpenStreetMap when CARTO fails", async () => {
    const L = (await import("leaflet")).default;
    const { themedBasemap } = await import("@/lib/map-tiles");
    const box = document.createElement("div");
    const base = themedBasemap(L, box, { dark: true, maxZoom: 18, key: "k" });
    const url = () => (base.layer as unknown as { _url: string })._url;
    expect(url()).toContain("/dark_all/");
    expect(box.dataset).toMatchObject({ basemap: "carto", basemapTheme: "dark" });
    base.setDark(false);
    expect(url()).toContain("/light_all/");
    expect(box.dataset["basemapTheme"]).toBe("light");
    base.layer.fire("tileerror");
    expect(url()).toContain("tile.openstreetmap.org");
    expect(box.dataset["basemap"]).toBe("osm");
    base.setDark(true);
    expect(url()).toContain("tile.openstreetmap.org");
    expect(box.dataset["basemapTheme"]).toBe("dark");
  });

  it("a CARTO error after tiles loaded (one missing tile) keeps CARTO", async () => {
    const L = (await import("leaflet")).default;
    const { themedBasemap } = await import("@/lib/map-tiles");
    const box = document.createElement("div");
    const base = themedBasemap(L, box, { dark: false, maxZoom: 18, key: "k" });
    base.layer.fire("tileload");
    base.layer.fire("tileerror");
    expect(box.dataset["basemap"]).toBe("carto");
  });
});
