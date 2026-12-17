import { useRef } from "react";
import { useTranslation } from "react-i18next";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { ResponsiveImage } from "@/components/public/ResponsiveImage";
import type { SignedImage } from "@/lib/image-variants";

export type LightboxPhoto = SignedImage & { id: string; alt: string; title: string };

/**
 * Full-screen photos with arrows, arrow keys, Escape and swipe. Opened from state: on close, focus goes back to the
 * thumbnail (`photoTestId` with its data-photo-id) of the photo last shown.
 */
export function PhotoLightbox({
  photos,
  openId,
  onChange,
  testId,
  photoTestId,
}: {
  photos: LightboxPhoto[];
  openId: string | null;
  onChange: (id: string | null) => void;
  testId: string;
  photoTestId: string;
}) {
  const { t } = useTranslation();
  const index = photos.findIndex((p) => p.id === openId);
  const photo = index >= 0 ? photos[index] : undefined;
  const start = useRef<{ x: number; y: number } | null>(null);
  const lastShown = useRef<string | null>(null);
  if (photo) lastShown.current = photo.id;
  const go = (delta: number) => {
    if (index < 0 || !photos.length) return;
    onChange(photos[(index + delta + photos.length) % photos.length]!.id);
  };
  return (
    <DialogPrimitive.Root open={!!photo} onOpenChange={(open) => !open && onChange(null)}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/90" />
        <DialogPrimitive.Content
          data-testid={testId}
          data-photo-id={photo?.id}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") {
              e.preventDefault();
              go(1);
            } else if (e.key === "ArrowLeft") {
              e.preventDefault();
              go(-1);
            }
          }}
          onCloseAutoFocus={(e) => {
            // Back to the photo last shown (the dialog was opened from state, not a Trigger).
            e.preventDefault();
            const last = lastShown.current;
            if (last)
              document
                .querySelector<HTMLElement>(
                  `[data-testid="${photoTestId}"][data-photo-id="${last}"]`,
                )
                ?.focus();
          }}
          className="fixed inset-0 z-50 flex flex-col text-white outline-none"
        >
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <DialogPrimitive.Title className="truncate text-base font-semibold">
                {photo?.title}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="text-sm text-white/80">
                {t("landing.gallery.counter", { n: index + 1, total: photos.length })}
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close
              data-testid={`${testId}-close`}
              aria-label={t("landing.gallery.close")}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
            >
              <X aria-hidden className="h-6 w-6" />
            </DialogPrimitive.Close>
          </div>
          <div
            className="relative flex min-h-0 flex-1 touch-pan-y items-center justify-center px-2 pb-6 select-none"
            onPointerDown={(e) => {
              start.current = { x: e.clientX, y: e.clientY };
            }}
            onPointerUp={(e) => {
              const s = start.current;
              start.current = null;
              if (!s) return;
              const dx = e.clientX - s.x,
                dy = e.clientY - s.y;
              if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
            }}
            onPointerCancel={() => {
              start.current = null;
            }}
          >
            {photo && (
              <ResponsiveImage
                key={photo.id}
                image={photo}
                sizes="100vw"
                alt={photo.alt}
                draggable={false}
                className="max-h-full max-w-full object-contain"
              />
            )}
            {photos.length > 1 && (
              <>
                <button
                  type="button"
                  data-testid={`${testId}-prev`}
                  aria-label={t("landing.gallery.prev")}
                  onClick={() => go(-1)}
                  className="absolute left-2 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 hover:bg-black/70"
                >
                  <ChevronLeft aria-hidden className="h-7 w-7" />
                </button>
                <button
                  type="button"
                  data-testid={`${testId}-next`}
                  aria-label={t("landing.gallery.next")}
                  onClick={() => go(1)}
                  className="absolute right-2 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 hover:bg-black/70"
                >
                  <ChevronRight aria-hidden className="h-7 w-7" />
                </button>
              </>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
