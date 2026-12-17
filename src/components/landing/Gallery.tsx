import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PhotoLightbox } from "@/components/public/PhotoLightbox";
import type { LandingGalleryGroup, LandingPhoto } from "@/lib/landing.server";
import { isoOf, longDate } from "./format";
import { Reveal } from "./Reveal";

const GROUPS = 4;

type Flat = LandingPhoto & { alt: string; title: string };

/** Every photo in display order, with alt text from its event title and position. */
function useFlat(groups: LandingGalleryGroup[]) {
  const { t } = useTranslation();
  return useMemo(
    () =>
      groups.flatMap((g) =>
        g.photos.map((p, i): Flat => ({
          ...p,
          title: g.title,
          alt: t("landing.gallery.photoAlt", { title: g.title, n: i + 1, total: g.photos.length }),
        })),
      ),
    [groups, t],
  );
}

/**
 * Photos marked "Show in public gallery", grouped by event in a CSS-columns masonry, with a lightbox (arrows,
 * Escape, swipe). `onStale` asks the page to re-sign the links when they may have expired.
 */
export function Gallery({
  groups,
  onStale,
}: {
  groups: LandingGalleryGroup[];
  onStale: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [openId, setOpenId] = useState<string | null>(null);
  const [shownGroups, setShownGroups] = useState(GROUPS);
  const visible = useMemo(() => groups.slice(0, shownGroups), [groups, shownGroups]);
  const photos = useFlat(visible);
  // "/events#gallery-<eventId>" (a past event's card on the map): show that group even when it is further down, then scroll.
  const [target, setTarget] = useState<string | null>(null);
  useEffect(() => {
    const read = () => {
      const m = /^#gallery-([0-9a-f-]{36})$/i.exec(window.location.hash);
      setTarget(m ? m[1]!.toLowerCase() : null);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  useEffect(() => {
    if (!target) return;
    const index = groups.findIndex((g) => g.event_id === target);
    if (index < 0) return;
    if (index >= shownGroups) {
      setShownGroups(Math.ceil((index + 1) / GROUPS) * GROUPS);
      return;
    }
    document.getElementById(`gallery-${target}`)?.scrollIntoView({ block: "start" });
    setTarget(null);
  }, [target, groups, shownGroups]);
  if (!groups.length) return null;
  return (
    <Reveal
      data-testid="landing-gallery"
      aria-labelledby="landing-gallery-title"
      className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20"
    >
      <h2 id="landing-gallery-title" className="text-3xl font-bold sm:text-4xl">
        {t("landing.gallery.title")}
      </h2>
      <p className="mt-2 max-w-xl text-ds-muted">{t("landing.gallery.intro")}</p>
      <div className="mt-8 space-y-12">
        {visible.map((g) => (
          <article
            key={g.event_id}
            id={`gallery-${g.event_id}`}
            data-testid="landing-gallery-group"
            data-event-id={g.event_id}
            aria-labelledby={`gallery-${g.event_id}-title`}
            className="scroll-mt-20 space-y-4"
          >
            <header className="border-l-4 border-ds-blue pl-3">
              <h3 id={`gallery-${g.event_id}-title`} className="text-xl font-semibold break-words">
                {g.title}
              </h3>
              <p className="text-sm text-ds-muted">
                {g.date && <time dateTime={isoOf(g.date)}>{longDate(g.date, i18n.language)}</time>}
                {g.date && g.branch && <span aria-hidden> · </span>}
                {g.branch}
              </p>
            </header>
            <ul className="columns-2 gap-3 sm:columns-3 lg:columns-4">
              {g.photos.map((p) => {
                const flat = photos.find((f) => f.id === p.id)!;
                return (
                  <li key={p.id} className="mb-3 break-inside-avoid">
                    <button
                      type="button"
                      data-testid="landing-gallery-photo"
                      data-photo-id={p.id}
                      onClick={() => {
                        onStale();
                        setOpenId(p.id);
                      }}
                      className="block w-full overflow-hidden rounded-[5px] bg-ds-alt"
                    >
                      {/* Thumbnails use the 640 px copy (the original when there are no copies). */}
                      <img
                        src={p.small}
                        alt={flat.alt}
                        width={p.width ?? 800}
                        height={p.height ?? 600}
                        loading="lazy"
                        decoding="async"
                        onError={onStale}
                        className="h-auto w-full transition-transform duration-500 hover:scale-[1.03] motion-reduce:transition-none motion-reduce:hover:scale-100"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          </article>
        ))}
      </div>
      {groups.length > shownGroups && (
        <button
          type="button"
          data-testid="landing-gallery-more"
          onClick={() => setShownGroups((n) => n + GROUPS)}
          className="mt-10 inline-flex min-h-11 items-center rounded-[3px] border-2 border-ds-slate px-5 font-semibold transition-colors hover:bg-ds-slate hover:text-ds-slate-fg"
        >
          {t("landing.gallery.more")}
        </button>
      )}
      <PhotoLightbox
        photos={photos}
        openId={openId}
        onChange={setOpenId}
        testId="landing-lightbox"
        photoTestId="landing-gallery-photo"
      />
    </Reveal>
  );
}
