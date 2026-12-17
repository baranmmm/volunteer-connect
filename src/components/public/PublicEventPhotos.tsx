import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PhotoLightbox } from "@/components/public/PhotoLightbox";
import type { PublicEventPhoto } from "@/lib/public-events";

/**
 * The photos of a public event that its organiser ticked "Show in public gallery" (get_public_event_photos), under the
 * description. The cover is already on top of the page. Only the 640 and 1280 px copies; thumbnails load lazily.
 */
export function PublicEventPhotos({
  title,
  photos,
}: {
  title: string;
  photos: PublicEventPhoto[];
}) {
  const { t } = useTranslation();
  const [openId, setOpenId] = useState<string | null>(null);
  const shown = useMemo(
    () =>
      photos.map((p, i) => ({
        ...p,
        title,
        alt: t("landing.gallery.photoAlt", { title, n: i + 1, total: photos.length }),
      })),
    [photos, title, t],
  );
  if (!shown.length) return null;
  return (
    <section
      data-testid="public-event-photos"
      aria-labelledby="public-event-photos-title"
      className="space-y-3"
    >
      <h2 id="public-event-photos-title" className="text-xl font-semibold">
        {t("publicEvents.photos")}
      </h2>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {shown.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              data-testid="public-event-photo"
              data-photo-id={p.id}
              onClick={() => setOpenId(p.id)}
              className="block aspect-[4/3] w-full overflow-hidden rounded-lg border bg-muted"
            >
              <img
                src={p.small}
                alt={p.alt}
                width={p.width ?? 800}
                height={p.height ?? 600}
                loading="lazy"
                decoding="async"
                className="size-full object-cover"
              />
            </button>
          </li>
        ))}
      </ul>
      <PhotoLightbox
        photos={shown}
        openId={openId}
        onChange={setOpenId}
        testId="public-event-lightbox"
        photoTestId="public-event-photo"
      />
    </section>
  );
}
