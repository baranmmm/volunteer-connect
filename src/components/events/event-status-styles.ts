// Status styling shared by the event components. Colours come only from the --status-* tokens in styles.css.
import { Ban, CircleCheck, PencilLine, Radio } from "lucide-react";
import type { EventDisplayStatus } from "@/lib/event-status";

export type StoredStatus = "draft" | "published" | "cancelled";
export const storedStatus = (status: string): StoredStatus =>
  status === "draft" || status === "cancelled" ? status : "published";

export const STATUS_ICON = {
  draft: PencilLine,
  published: CircleCheck,
  cancelled: Ban,
  live: Radio,
} as const;

/** Badge colours come only from the --status-* theme tokens in styles.css. */
export const STATUS_BADGE: Record<StoredStatus, string> = {
  draft: "border-dashed border-status-draft-border bg-status-draft-bg text-status-draft",
  published: "border-status-published bg-status-published-bg text-status-published",
  cancelled: "border-status-cancelled bg-status-cancelled-bg text-status-cancelled",
};

/**
 * Card surfaces in the list view (and the dashboard rows). The left stripe and the background come from the item
 * type (`item-accent`, src/lib/item-types.ts); drafts add a dashed outline. The status itself is the badge.
 */
export const STATUS_CARD: Record<EventDisplayStatus, string> = {
  draft: "border-dashed border-status-draft-border",
  published: "",
  live: "",
  cancelled: "",
};

/** Compact entries in the month grid (stripe and background from `item-pill`). */
export const STATUS_CELL: Record<EventDisplayStatus, string> = {
  draft: "border border-dashed border-status-draft-border",
  published: "",
  live: "",
  cancelled: "",
};

/** Legend sample of a draft's dashed outline (the other statuses are shown by their icon only). */
export const DRAFT_SWATCH = "border-2 border-dashed border-status-draft-border bg-status-draft-bg";

/** Cancelled titles are struck through everywhere. */
export const cancelledTitle = (status: string) =>
  status === "cancelled" ? "line-through decoration-2" : "";

/** Icon colour per status (legend). */
export const STATUS_TEXT: Record<EventDisplayStatus, string> = {
  draft: "text-status-draft",
  published: "text-status-published",
  live: "text-status-live",
  cancelled: "text-status-cancelled",
};
