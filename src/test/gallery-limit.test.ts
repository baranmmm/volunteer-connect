import { describe, expect, it } from "vitest";
import { canTickGallery, galleryTicks, MAX_GALLERY_PHOTOS } from "@/lib/gallery-limit";
import { photoCell } from "@/lib/photo-grid";

const photos = (ticks: boolean[]) => ticks.map((inGallery) => ({ kind: "image", inGallery }));

describe("gallery tick limit", () => {
  it("counts ticked photos except the cover (the first image), files never", () => {
    expect(MAX_GALLERY_PHOTOS).toBe(6);
    expect(galleryTicks(photos([true, true, true]))).toBe(2);
    expect(galleryTicks([{ kind: "pdf", inGallery: true }, ...photos([true, true])])).toBe(1);
  });
  it("allows a tick while fewer than six others are ticked, and the cover always", () => {
    const six = photos([true, true, true, true, true, true, true, false]);
    expect(canTickGallery(six, 7)).toBe(false);
    expect(canTickGallery(six, 0)).toBe(true);
    expect(canTickGallery(photos([false, true, true, true, true, true, false]), 6)).toBe(true);
    // A new past-event photo appended at the end is ticked only while there is room.
    expect(canTickGallery(six, six.length)).toBe(false);
    expect(canTickGallery(photos([true]), 1)).toBe(true);
  });
});

describe("public gallery grid", () => {
  const span = (cell: string, prefix: "" | "sm:") => {
    const m = cell
      .split(" ")
      .find((c) => c.startsWith(`${prefix}col-span-`) && (prefix || !c.startsWith("sm:")));
    return m ? Number(m.slice(`${prefix}col-span-`.length)) : 1;
  };
  /** Rows filled left to right; every row must be full (no empty slot). */
  const rows = (count: number, prefix: "" | "sm:", columns: number) => {
    const out: number[][] = [];
    let row: number[] = [];
    let used = 0;
    for (let i = 0; i < count; i++) {
      const s = span(photoCell(count, i).cell, prefix);
      row.push(s);
      used += s;
      if (used === columns) {
        out.push(row);
        row = [];
        used = 0;
      }
      expect(used).toBeLessThan(columns + 1);
    }
    expect(row).toEqual([]);
    return out.map((r) => r.length);
  };
  it("lays 1 to 6 photos out with no empty slot on wider screens", () => {
    expect(rows(1, "sm:", 6)).toEqual([1]);
    expect(rows(2, "sm:", 6)).toEqual([2]);
    expect(rows(3, "sm:", 6)).toEqual([3]);
    expect(rows(4, "sm:", 6)).toEqual([2, 2]);
    expect(rows(5, "sm:", 6)).toEqual([3, 2]);
    expect(rows(6, "sm:", 6)).toEqual([3, 3]);
  });
  it("on phones: two per row, the last one full width when the count is odd", () => {
    expect(rows(1, "", 2)).toEqual([1]);
    expect(rows(3, "", 2)).toEqual([2, 1]);
    expect(rows(4, "", 2)).toEqual([2, 2]);
    expect(rows(5, "", 2)).toEqual([2, 2, 1]);
    expect(rows(6, "", 2)).toEqual([2, 2, 2]);
  });
  it("more than six (the member page): rows of three, the last row filled", () => {
    expect(rows(7, "sm:", 6)).toEqual([3, 3, 1]);
    expect(rows(8, "sm:", 6)).toEqual([3, 3, 2]);
    expect(rows(9, "sm:", 6)).toEqual([3, 3, 3]);
    expect(rows(7, "", 2)).toEqual([2, 2, 2, 1]);
  });
  it("keeps the two wider photos of five as tall as the three above them", () => {
    expect(photoCell(5, 0).shape).toContain("sm:aspect-[4/3]");
    expect(photoCell(5, 4).shape).toContain("sm:aspect-[2/1]");
  });
});
