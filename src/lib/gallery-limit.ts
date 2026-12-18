// "Show in public gallery": at most 6 photos of an event besides the cover (the first image, which the public page
// shows on top anyway). The dialogs stop a 7th tick; the public page shows the first 6 ticked by position, so events
// ticked before the limit keep their data.
export const MAX_GALLERY_PHOTOS = 6;

/** Ticked gallery photos that count toward the limit: every ticked image except the first image (the cover). */
export function galleryTicks(items: { kind?: string; inGallery?: boolean | undefined }[]) {
  const cover = items.findIndex((x) => (x.kind ?? "image") === "image");
  return items.filter((x, i) => i !== cover && (x.kind ?? "image") === "image" && !!x.inGallery)
    .length;
}

/** Whether `index` may be ticked now (always for the cover, and while fewer than 6 others are ticked). */
export function canTickGallery(
  items: { kind?: string; inGallery?: boolean | undefined }[],
  index: number,
) {
  const cover = items.findIndex((x) => (x.kind ?? "image") === "image");
  return index === cover || galleryTicks(items) < MAX_GALLERY_PHOTOS;
}
