import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { Images, Info } from "lucide-react";
import { compareChaptersNewestFirst, type MediaChapter, type MediaPhoto } from "@/lib/media";
import { getMediaChapter, getMediaOriginalUrl } from "@/lib/media.functions";
import { translateError } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMediaChapter, useMediaChapters, useMediaHome } from "@/components/media/use-media";
import { MediaThumb, chapterDate } from "@/components/media/MediaParts";

/**
 * "Choose from Media" in the event form: a photo of the event's branch gallery becomes the cover. The chosen photo is
 * downloaded through the caller's own signed link (the original for Media managers, else the 1280 copy) and handed
 * to the form as a File, so it goes through the same pipeline as an uploaded cover (canvas re-encode without
 * metadata, reserve-then-upload into event-media). The cover is an independent copy: the Media photo stays private,
 * and later changes to it do not touch the cover.
 */
export function MediaCoverPicker({
  branchId,
  disabled,
  onPick,
}: {
  branchId: string;
  disabled: boolean;
  onPick: (file: File) => Promise<void>;
}) {
  const { t } = useTranslation();
  const home = useMediaHome(branchId);
  const [open, setOpen] = useState(false);
  // Only someone who can see this branch's gallery, and only when it has photos.
  const usable = !!home.data && home.data.branch.id === branchId && home.data.photo_count > 0;
  if (!usable) return null;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="event-form-cover-from-media"
        className="min-h-11"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <Images className="size-4" aria-hidden />
        {t("events.coverFromMedia.open")}
      </Button>
      {open && (
        <PickerDialog
          branchId={branchId}
          manager={!!home.data?.can_manage}
          onClose={() => setOpen(false)}
          onPick={async (file) => {
            await onPick(file);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function PickerDialog({
  branchId,
  manager,
  onClose,
  onPick,
}: {
  branchId: string;
  manager: boolean;
  onClose: () => void;
  onPick: (file: File) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(search.trim()), 250);
    return () => window.clearTimeout(id);
  }, [search]);
  const chapters = useMediaChapters(branchId, { source: "all", year: null, search: debounced });
  const list = useMemo(
    () =>
      (chapters.data?.pages.flat() ?? [])
        .filter((c) => c.photo_count > 0)
        .sort(compareChaptersNewestFirst),
    [chapters.data],
  );
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const fetchChapter = useServerFn(getMediaChapter);
  const originalUrl = useServerFn(getMediaOriginalUrl);

  async function choose(chapter: Pick<MediaChapter, "kind" | "id">, photo: MediaPhoto) {
    setBusy(photo.id);
    setError("");
    try {
      // The largest file the caller may read: the original for Media managers, else the 1280 copy.
      let url: string | null = null;
      if (manager) {
        url = (
          await originalUrl({
            data: { chapterKind: chapter.kind, chapterId: chapter.id, photoId: photo.id },
          })
        ).url;
      } else {
        const full = await fetchChapter({ data: { kind: chapter.kind, id: chapter.id } });
        const p = full?.photos.find((x) => x.id === photo.id);
        url = p?.src ?? p?.thumb ?? null;
      }
      if (!url) throw new Error("Not allowed");
      const response = await fetch(url);
      if (!response.ok) throw new Error("Not allowed");
      const blob = await response.blob();
      const type = blob.type || "image/webp";
      const ext = type === "image/jpeg" ? "jpg" : type === "image/png" ? "png" : "webp";
      await onPick(new File([blob], `media-${photo.id.slice(0, 8)}.${ext}`, { type }));
    } catch (e) {
      setError(translateError(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent
        data-testid="event-form-cover-media-dialog"
        className="max-h-[90dvh] max-w-2xl overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>{t("events.coverFromMedia.title")}</DialogTitle>
          <DialogDescription
            data-testid="event-form-cover-media-note"
            className="flex items-start gap-2"
          >
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t("events.coverFromMedia.note")}
          </DialogDescription>
        </DialogHeader>
        <Input
          data-testid="event-form-cover-media-search"
          type="search"
          value={search}
          maxLength={100}
          placeholder={t("events.coverFromMedia.search")}
          aria-label={t("events.coverFromMedia.search")}
          onChange={(e) => setSearch(e.target.value)}
        />
        {error && (
          <p
            data-testid="event-form-cover-media-error"
            role="alert"
            className="text-sm text-destructive"
          >
            {error}
          </p>
        )}
        {busy && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("events.coverFromMedia.copying")}
          </p>
        )}
        {chapters.isLoading ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t("common.loading")}
          </p>
        ) : !list.length ? (
          <p data-testid="event-form-cover-media-empty" className="text-sm text-muted-foreground">
            {t("events.coverFromMedia.empty")}
          </p>
        ) : (
          <ul className="space-y-4">
            {list.map((c) => (
              <ChapterRow
                key={`${c.kind}:${c.id}`}
                chapter={c}
                expanded={expanded === c.id}
                onExpand={() => setExpanded(c.id)}
                busy={busy}
                onChoose={(p) => void choose(c, p)}
              />
            ))}
          </ul>
        )}
        {chapters.hasNextPage && (
          <Button
            type="button"
            variant="ghost"
            data-testid="event-form-cover-media-load-more"
            disabled={chapters.isFetchingNextPage}
            onClick={() => void chapters.fetchNextPage()}
          >
            {t("events.coverFromMedia.loadMore")}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ChapterRow({
  chapter,
  expanded,
  onExpand,
  busy,
  onChoose,
}: {
  chapter: MediaChapter;
  expanded: boolean;
  onExpand: () => void;
  busy: string | null;
  onChoose: (photo: MediaPhoto) => void;
}) {
  const { t } = useTranslation();
  const full = useMediaChapter(expanded ? chapter.kind : null, expanded ? chapter.id : null);
  const photos = full.data?.photos ?? chapter.photos;
  return (
    <li
      data-testid="event-form-cover-media-chapter"
      data-chapter-id={chapter.id}
      data-kind={chapter.kind}
      className="space-y-2"
    >
      <p className="text-sm font-medium">
        {chapter.title}
        {chapter.date && (
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            {chapterDate(chapter.date)}
          </span>
        )}
      </p>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {photos.map((p, i) => (
          <button
            key={p.id}
            type="button"
            data-testid="event-form-cover-media-photo"
            data-photo-id={p.id}
            disabled={!!busy}
            aria-label={t("events.coverFromMedia.choose", {
              title: chapter.title,
              n: i + 1,
              count: chapter.photo_count,
            })}
            className="aspect-square overflow-hidden rounded-lg bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            onClick={() => onChoose(p)}
          >
            <MediaThumb photo={p} alt="" />
          </button>
        ))}
      </div>
      {!expanded && chapter.photo_count > chapter.photos.length && (
        <Button
          type="button"
          variant="link"
          size="sm"
          data-testid="event-form-cover-media-more"
          className="min-h-11 px-0"
          onClick={onExpand}
        >
          {t("events.coverFromMedia.showAll", { count: chapter.photo_count })}
        </Button>
      )}
    </li>
  );
}
