import { describe, expect, it } from "vitest";
import { HOME, type HomeProject } from "@/content/home";
import {
  dismissJoinBar,
  galleryGrid,
  heroPhotos,
  homeBranchSchema,
  homeContactEmail,
  homeGallery,
  homeSocials,
  homeUpcoming,
  joinBarDismissed,
  projectPhoto,
} from "@/lib/home";
import { publicNavItems, publicNavPage } from "@/lib/public-nav";
import type {
  LandingData,
  LandingEvent,
  LandingGalleryGroup,
  LandingPhoto,
} from "@/lib/landing.server";

const img = (n: string) => ({
  src: `https://x/${n}`,
  small: `https://x/${n}-s`,
  srcSet: null,
  width: 800,
  height: 600,
});
const photo = (n: string): LandingPhoto => ({ ...img(n), id: n });
const group = (id: string, title: string, branch: string, photos: number): LandingGalleryGroup => ({
  event_id: id,
  title,
  date: "2026-11-01",
  branch,
  photos: Array.from({ length: photos }, (_, i) => photo(`${id}-${i}`)),
});
const event = (id: string, branch: string | null, image = true) =>
  ({ id, branch, title: id, image: image ? img(`cover-${id}`) : null }) as unknown as LandingEvent;
const data = (upcoming: LandingEvent[], gallery: LandingGalleryGroup[]) =>
  ({
    upcoming,
    gallery,
    highlights: [],
    stats: { events_held: 0, registrations: 0, branches: 0 },
    signedAt: 0,
  }) as LandingData;

describe("home page rules", () => {
  it("shows only the home branch's events (at most 6) and gallery (at most 6 photos per event)", () => {
    const d = data(
      [
        event("a", "Medway"),
        event("b", "Brighton"),
        ...Array.from({ length: 7 }, (_, i) => event(`m${i}`, "medway")),
      ],
      [group("g1", "Iftar", "Medway", 9), group("g2", "Talk", "Brighton", 3)],
    );
    expect(homeUpcoming(d, "Medway").map((e) => e.id)).toEqual(["a", "m0", "m1", "m2", "m3", "m4"]);
    const g = homeGallery(d, " MEDWAY ");
    expect(g.map((x) => [x.event_id, x.photos.length])).toEqual([["g1", 6]]);
  });

  it("hero: one photo per event first, at most 5; else event covers; else none", () => {
    const groups = [group("g1", "A", "Medway", 3), group("g2", "B", "Medway", 1)];
    expect(heroPhotos(groups, []).map((p) => p.src)).toEqual([
      "https://x/g1-0",
      "https://x/g2-0",
      "https://x/g1-1",
      "https://x/g1-2",
    ]);
    expect(
      heroPhotos([], [event("e1", "Medway", false), event("e2", "Medway")]).map((p) => p.src),
    ).toEqual(["https://x/cover-e2"]);
    expect(heroPhotos([], [])).toEqual([]);
  });

  it("the gallery grid never leaves an empty slot", () => {
    const n = (count: number) => galleryGrid([group("g", "A", "Medway", count)]);
    expect(
      [n(0), n(1), n(2), n(3), n(5), n(6), n(11), n(12), n(20)].map((g) => [
        g.photos.length,
        g.columns,
      ]),
    ).toEqual([
      [0, 1],
      [1, 1],
      [2, 2],
      [2, 2],
      [4, 2],
      [6, 3],
      [6, 3],
      [12, 3],
      [12, 3],
    ]);
  });

  it("project photos: the fixed image, else the newest matching event (home branch first), else none", () => {
    const p: HomeProject = { id: "iftars", url: "https://x", keywords: ["Iftar"] };
    const home = [group("h1", "Talk", "Medway", 1), group("h2", "Medway IFTAR 2026", "Medway", 2)];
    const all = [group("o1", "Iftar in Brighton", "Brighton", 1), ...home];
    expect(projectPhoto(p, home, all)?.src).toBe("https://x/h2-0");
    expect(projectPhoto(p, [], all)?.src).toBe("https://x/o1-0");
    expect(projectPhoto({ ...p, image: "/home/projects/iftars.jpg" }, home, all)?.src).toBe(
      "/home/projects/iftars.jpg",
    );
    expect(projectPhoto({ ...p, keywords: ["chickpea"] }, home, all)).toBeNull();
    expect(projectPhoto({ ...p, keywords: [] }, home, all)).toBeNull();
  });

  it("branch details: only safe links and a valid email are kept; donate, socials and contact fall back", () => {
    const b = homeBranchSchema.parse({
      branch_id: "00000000-0000-4000-8000-000000000001",
      name: "Medway",
      donate_url: "javascript:alert(1)",
      charity_number: " ",
      contact_email: "not an email",
      facebook_url: "https://facebook.com/ds",
      x_url: "http://x.com/ds",
    });
    expect(b.donate_url).toBeNull();
    expect(b.charity_number).toBeNull();
    expect(homeContactEmail(b, HOME.fallbackEmail)).toBe("medway@dialoguesociety.org");
    expect(homeSocials(b)).toEqual([{ network: "facebook", url: "https://facebook.com/ds" }]);
    expect(homeSocials(null)).toEqual([]);
    expect(homeContactEmail(null, "a@b.org")).toBe("a@b.org");
  });

  it("the phone Join bar: dismissed for the session, and blocked storage never throws", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    expect(joinBarDismissed(storage)).toBe(false);
    dismissJoinBar(storage);
    expect(joinBarDismissed(storage)).toBe(true);
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(joinBarDismissed(blocked)).toBe(false);
    expect(() => dismissJoinBar(blocked)).not.toThrow();
  });

  it("the top bar: / is the home page (Join shown), /join hides Join", () => {
    expect(publicNavPage("/")).toBe("home");
    expect(publicNavPage("/join/")).toBe("join");
    expect(publicNavItems("home").showJoin).toBe(true);
    expect(publicNavItems("join").showJoin).toBe(false);
  });

  it("the config: four projects linking to dialoguesociety.org, Medway, the fallback email", () => {
    expect(HOME.homeBranch).toBe("Medway");
    expect(HOME.projects.map((p) => p.id)).toEqual([
      "christmas-dinners",
      "iftars",
      "chickpea",
      "open-doors",
    ]);
    for (const p of HOME.projects)
      expect(p.url).toMatch(/^https:\/\/www\.dialoguesociety\.org\/project\//);
  });
});
