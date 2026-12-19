// The home page's rules (/): which events, photos and links it shows. Pure functions, tested in src/test/home.test.ts.
import { z } from "zod";
import type { HomeProject } from "@/content/home";
import type { SignedImage } from "@/lib/image-variants";
import type {
  LandingData,
  LandingEvent,
  LandingGalleryGroup,
  LandingPhoto,
} from "@/lib/landing.server";

/** A link the database already checked (https); anything else is dropped rather than rendered. */
const httpsUrl = z
  .string()
  .nullable()
  .optional()
  .transform((v) => (v && /^https:\/\/\S+$/i.test(v) ? v : null));

export const homeBranchSchema = z.object({
  branch_id: z.string().uuid(),
  name: z.string(),
  donate_url: httpsUrl,
  charity_number: z
    .string()
    .nullable()
    .optional()
    .transform((v) => v?.trim() || null),
  contact_email: z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v) ? v : null)),
  facebook_url: httpsUrl,
  instagram_url: httpsUrl,
  x_url: httpsUrl,
  youtube_url: httpsUrl,
  linkedin_url: httpsUrl,
});
export type HomeBranch = z.infer<typeof homeBranchSchema>;

export const SOCIALS = ["facebook", "instagram", "x", "youtube", "linkedin"] as const;
export type Social = (typeof SOCIALS)[number];

/** The social links that are set, in a fixed order. */
export function homeSocials(branch: HomeBranch | null | undefined) {
  if (!branch) return [];
  return SOCIALS.flatMap((s) => {
    const url = branch[`${s}_url`];
    return url ? [{ network: s, url }] : [];
  });
}

/** The contact address: the branch's, else the configured fallback. */
export function homeContactEmail(branch: HomeBranch | null | undefined, fallback: string) {
  return branch?.contact_email ?? fallback;
}

const same = (a: string | null | undefined, b: string) =>
  !!a && a.trim().toLowerCase() === b.trim().toLowerCase();

/** The next public events of the home branch (the landing data is already in date order). */
export function homeUpcoming(data: LandingData, branch: string, max = 6): LandingEvent[] {
  return data.upcoming.filter((e) => same(e.branch, branch)).slice(0, max);
}

/** The home branch's gallery groups (newest first), each with at most `perEvent` photos. */
export function homeGallery(
  data: LandingData,
  branch: string,
  perEvent = 6,
): LandingGalleryGroup[] {
  return data.gallery
    .filter((g) => same(g.branch, branch))
    .map((g) => ({ ...g, photos: g.photos.slice(0, perEvent) }))
    .filter((g) => g.photos.length > 0);
}

/**
 * The hero mosaic: up to `max` photos, one per event first (newest events first), then the rest; without gallery
 * photos, the covers of the upcoming events. Empty: the brand colour.
 */
export function heroPhotos(
  groups: LandingGalleryGroup[],
  upcoming: LandingEvent[],
  max = 5,
): SignedImage[] {
  const firsts = groups.map((g) => g.photos[0]!).filter(Boolean);
  const rest = groups.flatMap((g) => g.photos.slice(1));
  const photos: SignedImage[] = [...firsts, ...rest].slice(0, max);
  if (photos.length) return photos;
  return upcoming.flatMap((e) => (e.image ? [e.image] : [])).slice(0, max);
}

export type GridPhoto = LandingPhoto & { title: string; eventId: string };

/**
 * The past-events grid with no empty slots: 6 or 12 photos (2 columns on phones, 3 from 640 px); with fewer than 6,
 * an even number in 2 columns (or a single photo).
 */
export function galleryGrid(groups: LandingGalleryGroup[], max = 12) {
  const all: GridPhoto[] = groups.flatMap((g) =>
    g.photos.map((p) => ({ ...p, title: g.title, eventId: g.event_id })),
  );
  if (all.length >= 6) {
    const n = Math.min(max, Math.floor(all.length / 6) * 6);
    return { photos: all.slice(0, n), columns: 3 as const };
  }
  if (all.length >= 2)
    return { photos: all.slice(0, all.length - (all.length % 2)), columns: 2 as const };
  return { photos: all, columns: 1 as const };
}

/**
 * A project card's photo: the fixed image from the config, else the newest gallery photo of an event whose title has
 * one of the keywords (the home branch's events first, then any of ours), else null (a brand-colour card).
 */
export function projectPhoto(
  project: HomeProject,
  homeGroups: LandingGalleryGroup[],
  allGroups: LandingGalleryGroup[],
): { src: string; small: string; srcSet: string | null } | null {
  if (project.image) return { src: project.image, small: project.image, srcSet: null };
  const keys = project.keywords.map((k) => k.trim().toLocaleLowerCase()).filter(Boolean);
  if (!keys.length) return null;
  const match = (g: LandingGalleryGroup) => {
    const title = g.title.toLocaleLowerCase();
    return keys.some((k) => title.includes(k));
  };
  const group = homeGroups.find(match) ?? allGroups.find(match);
  const photo = group?.photos[0];
  return photo ? { src: photo.src, small: photo.small, srcSet: photo.srcSet } : null;
}

/** The phone "Join us" bar: dismissed for this browser session (storage may be blocked: then it simply shows). */
export const JOIN_BAR_KEY = "ds-home-join-bar-dismissed";
export function joinBarDismissed(storage: Pick<Storage, "getItem"> | null | undefined) {
  try {
    return storage?.getItem(JOIN_BAR_KEY) === "1";
  } catch {
    return false;
  }
}
export function dismissJoinBar(storage: Pick<Storage, "setItem"> | null | undefined) {
  try {
    storage?.setItem(JOIN_BAR_KEY, "1");
  } catch {
    // Private mode or blocked storage: the bar stays closed until the page is reloaded.
  }
}
