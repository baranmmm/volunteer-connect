// The key facts of an event (date, time, place) as the event pages, cards and the calendar show them: pure helpers
// (no React, no Leaflet), London time, the user's language.
import type { TFunction } from "i18next";
import { eventEnd, eventStart, type EventTime } from "@/lib/event-rules";

const LONDON = "Europe/London";
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const asDate = (v: string) => new Date(DATE_ONLY.test(v) ? `${v}T12:00:00Z` : v);
const londonDay = (v: string) =>
  DATE_ONLY.test(v)
    ? v
    : new Intl.DateTimeFormat("en-CA", {
        timeZone: LONDON,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(v));

/** "Sunday 15 February 2027" (en-GB) / "15 Şubat 2027 Pazar" (tr-TR). */
export function fullDate(value: string, locale: string) {
  const text = new Intl.DateTimeFormat(locale, {
    timeZone: LONDON,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(asDate(value));
  // en-GB writes "Sunday, 15 February 2027" in some engines: one style everywhere.
  return text.replace(/^(\p{L}+),\s/u, "$1 ");
}

/** "17:30" in London. */
export function clockTime(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: LONDON,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(value));
}

export type KeyInfoText = {
  /** The date line: one day, or "first day to last day". */
  date: string;
  /** The time line: "17:30 to 20:30", "All day", or the start and end times of a multi-day event. Null: no time. */
  time: string | null;
};

/** Null for an event without a date (an unscheduled draft). */
export function keyInfoText(event: EventTime, locale: string, t: TFunction): KeyInfoText | null {
  const start = eventStart(event);
  if (!start) return null;
  const end = eventEnd(event);
  const oneDay = !end || londonDay(end) === londonDay(start);
  const date = oneDay
    ? fullDate(start, locale)
    : t("events.keyInfo.range", { start: fullDate(start, locale), end: fullDate(end, locale) });
  if (event.all_day || DATE_ONLY.test(start)) return { date, time: t("events.allDay") };
  if (!end) return { date, time: clockTime(start, locale) };
  return {
    date,
    time: t(oneDay ? "events.keyInfo.range" : "events.keyInfo.startsEnds", {
      start: clockTime(start, locale),
      end: clockTime(end, locale),
    }),
  };
}

/** The card's date badge: day number and short month ("15", "Feb"). Null without a date. */
export function dateBadge(event: EventTime, locale: string) {
  const start = eventStart(event);
  if (!start) return null;
  const d = asDate(start);
  return {
    day: new Intl.DateTimeFormat(locale, { timeZone: LONDON, day: "numeric" }).format(d),
    month: new Intl.DateTimeFormat(locale, { timeZone: LONDON, month: "short" }).format(d),
  };
}

const comparable = (v: string) =>
  v
    .toLowerCase()
    .replace(/[’'`.]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The address without a repeated venue name at its start (older events stored "Venue, Venue, street..."). */
export function addressWithoutVenue(venue: string, address: string): string | null {
  let rest = address.trim();
  const name = comparable(venue);
  if (name) {
    for (;;) {
      const parts = rest.split(/\s*[,\n]\s*/);
      if (parts.length && comparable(parts[0]!) === name) rest = parts.slice(1).join(", ").trim();
      else break;
    }
  }
  return rest && comparable(rest) !== name ? rest : null;
}

/**
 * The venue name and the address from the one location field: the first line, else the text before the first comma,
 * is the venue; the rest is the address (null when there is nothing more, or when it only repeats the venue).
 */
export function splitVenue(location: string): { venue: string; address: string | null } {
  const text = location.trim();
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length > 1) {
    const venue = lines[0]!;
    return {
      venue,
      address: addressWithoutVenue(venue, lines.slice(1).join(", ").replace(/,\s*,/g, ",")),
    };
  }
  const comma = text.indexOf(",");
  if (comma > 0) {
    const venue = text.slice(0, comma).trim();
    return { venue, address: addressWithoutVenue(venue, text.slice(comma + 1)) };
  }
  return { venue: text, address: null };
}

/** The location as one line for map searches. */
export const oneLineAddress = (location: string) =>
  location
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(", ");

/** Google Maps search and directions links (they open the Google Maps app on phones). */
export function googleMapsLinks(location: string) {
  const q = encodeURIComponent(oneLineAddress(location));
  return {
    search: `https://www.google.com/maps/search/?api=1&query=${q}`,
    directions: `https://www.google.com/maps/dir/?api=1&destination=${q}`,
  };
}

const UK_POSTCODE = /\b([A-Z]{1,2}[0-9][A-Z0-9]?)\s*([0-9][A-Z]{2})\b/i;
/** The first UK postcode in an address, normalised ("SW1A 1AA"); null when there is none. */
export function findPostcode(text: string): string | null {
  const m = UK_POSTCODE.exec(text);
  return m ? `${m[1]!.toUpperCase()} ${m[2]!.toUpperCase()}` : null;
}

export type VenuePoint = { latitude: number; longitude: number };
/** A usable venue point, or null. */
export function venuePoint(
  lat: number | null | undefined,
  lng: number | null | undefined,
): VenuePoint | null {
  return typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng)
    ? { latitude: lat, longitude: lng }
    : null;
}

/** "Sun 15 Feb" (the year too when it is not this year), London. */
export function shortDate(value: string, locale: string, now = new Date()) {
  const d = asDate(value);
  const year = londonDay(value).slice(0, 4) !== londonDay(now.toISOString()).slice(0, 4);
  return new Intl.DateTimeFormat(locale, {
    timeZone: LONDON,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: year ? "numeric" : undefined,
  })
    .format(d)
    .replace(/^(\p{L}+\.?),\s/u, "$1 ");
}

/**
 * The compact date and time of a card: "Sun 15 Feb · 17:30 – 20:30", "Sun 15 Feb – Tue 17 Feb · All day",
 * "Sun 15 Feb, 17:30 – Mon 16 Feb, 11:00". Null without a date.
 */
export function cardWhen(event: EventTime, locale: string, t: TFunction, now = new Date()) {
  const start = eventStart(event);
  if (!start) return null;
  const end = eventEnd(event);
  const oneDay = !end || londonDay(end) === londonDay(start);
  const allDay = event.all_day || DATE_ONLY.test(start);
  if (allDay)
    return `${oneDay ? shortDate(start, locale, now) : `${shortDate(start, locale, now)} – ${shortDate(end!, locale, now)}`} · ${t("events.allDay")}`;
  if (!end) return `${shortDate(start, locale, now)} · ${clockTime(start, locale)}`;
  if (oneDay)
    return `${shortDate(start, locale, now)} · ${clockTime(start, locale)} – ${clockTime(end, locale)}`;
  return `${shortDate(start, locale, now)}, ${clockTime(start, locale)} – ${shortDate(end, locale, now)}, ${clockTime(end, locale)}`;
}
