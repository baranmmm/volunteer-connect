import { eventWhen, type EventTime } from "@/lib/event-rules";

/**
 * Sharing a published public event: the links of the Share menu and the "Your event is live" dialog. Every link is the
 * guest-facing event page (/events/<id>) with `?src=<where it was shared>`, so a later version can count where
 * visitors come from; the page itself ignores it. Facebook and LinkedIn take only the link: the title, date and picture
 * come from the page's Open Graph tags.
 */
export const SHARE_TARGETS = ["whatsapp", "facebook", "x", "linkedin", "email"] as const;
export type ShareTarget = (typeof SHARE_TARGETS)[number];
/** `copy`: Copy link; `share`: the phone's own share sheet. */
export type ShareSource = ShareTarget | "copy" | "share";

export type ShareableEvent = EventTime & { id: string; title: string };
export type ShareContent = { title: string; when: string };

/** `src` of an event address: short lower-case words only, anything else is ignored. */
export function shareSourceParam(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-z]{1,20}$/.test(value) ? value : undefined;
}

/** Published public events only: never drafts, cancelled or members-only events, meetings or past-event records. */
export function isShareable(event: {
  status: string;
  audience?: string;
  category?: string;
  past_record?: boolean | undefined;
}) {
  return (
    event.status === "published" &&
    event.audience === "public" &&
    event.category !== "meeting" &&
    !event.past_record
  );
}

export function eventShareUrl(origin: string, id: string, source: ShareSource) {
  return `${origin}/events/${id}?src=${source}`;
}

/** The title, date and time (London) as the event page shows them. */
export function eventShareContent(
  event: ShareableEvent,
  locale: string,
  allDay: string,
): ShareContent {
  const when = eventWhen(event, locale);
  return {
    title: event.title,
    when: when ? `${when.text}${when.allDay ? ` · ${allDay}` : ""}` : "",
  };
}

const lines = (...parts: string[]) => parts.filter(Boolean).join("\n");

/** The address each share option opens (`url` already carries its own `src`). */
export function shareHref(target: ShareTarget, content: ShareContent, url: string): string {
  const { title, when } = content;
  const e = encodeURIComponent;
  switch (target) {
    case "whatsapp":
      return `https://wa.me/?text=${e(lines(title, when, url))}`;
    case "facebook":
      return `https://www.facebook.com/sharer/sharer.php?u=${e(url)}`;
    case "x": {
      // A post has 280 characters and the link takes 23 of them.
      const short = title.length > 160 ? `${title.slice(0, 159).trimEnd()}…` : title;
      return `https://x.com/intent/post?text=${e(lines(short, when))}&url=${e(url)}`;
    }
    case "linkedin":
      return `https://www.linkedin.com/sharing/share-offsite/?url=${e(url)}`;
    case "email":
      return `mailto:?subject=${e(title)}&body=${e([title, when, "", url].join("\r\n"))}`;
  }
}
