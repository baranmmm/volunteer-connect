import { describe, expect, it } from "vitest";
import { chapterPhotosInOrder, compareChaptersNewestFirst, coverFirst } from "@/lib/media";

// Media order (src/lib/media.ts): chapters newest first by date (events by their start, albums by their date or
// creation day), the cover first inside each chapter, then the photos' own order.
const ch = (
  id: string,
  kind: "event" | "album",
  date: string | null,
  photos: string[],
  extra: { sort_at?: string; cover_photo_id?: string | null } = {},
) => ({
  id,
  kind,
  date,
  title: `T-${id}`,
  cover_photo_id: extra.cover_photo_id ?? null,
  ...(extra.sort_at ? { sort_at: extra.sort_at } : {}),
  photos: photos.map((p) => ({ id: p })),
});

describe("media order", () => {
  it("sorts chapters by date, newest first, events and albums together", () => {
    const list = [
      ch("a", "event", "2026-03-01", []),
      ch("b", "album", "2026-06-10", []),
      ch("c", "event", "2026-09-20", []),
      ch("d", "album", null, []),
    ].sort(compareChaptersNewestFirst);
    expect(list.map((c) => c.id)).toEqual(["c", "b", "a", "d"]);
  });

  it("uses sort_at (the event's start time) over the date, and the id for ties", () => {
    const list = [
      ch("1", "event", "2026-05-01", [], { sort_at: "2026-05-01T09:00:00Z" }),
      ch("2", "event", "2026-05-01", [], { sort_at: "2026-05-01T18:00:00Z" }),
      ch("3", "event", "2026-04-01", [], { sort_at: "2026-04-01T10:00:00Z" }),
      ch("4", "event", "2026-04-01", [], { sort_at: "2026-04-01T10:00:00Z" }),
    ].sort(compareChaptersNewestFirst);
    expect(list.map((c) => c.id)).toEqual(["2", "1", "4", "3"]);
  });

  it("puts the cover first and keeps the rest in their order", () => {
    const photos = [{ id: "p1" }, { id: "p2" }, { id: "p3" }];
    expect(coverFirst(photos, "p3").map((p) => p.id)).toEqual(["p3", "p1", "p2"]);
    expect(coverFirst(photos, null).map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
    expect(coverFirst(photos, "gone").map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
  });

  it("flattens photos chapter by chapter, newest chapter first, tagged with their chapter", () => {
    const photos = chapterPhotosInOrder([
      ch("old", "event", "2025-12-01", ["o1", "o2"]),
      ch("new", "event", "2026-11-01", ["n1", "n2", "n3"]),
      ch("alb", "album", "2026-06-01", ["a1", "a2"], { cover_photo_id: "a2" }),
    ]);
    expect(photos.map((p) => p.id)).toEqual(["n1", "n2", "n3", "a2", "a1", "o1", "o2"]);
    expect(photos[3]).toMatchObject({
      chapter_kind: "album",
      chapter_id: "alb",
      chapter_title: "T-alb",
      chapter_date: "2026-06-01",
    });
  });
});
