// Email templates (server-rendered; not i18n keys). Every email follows the recipient's language (English or Turkish):
// members their preferred language, guests and subscribers the language they registered or subscribed in. Pure: the sender passes every link and the clock.
// Each email has a branded HTML part (inline CSS, table layout, no remote images) and a plain-text part. All text that
// comes from people (event titles, descriptions, names, places) is escaped in HTML.
import { eventStart, eventWhen } from "@/lib/event-rules";
import {
  eventPlace,
  googleCalendarUrl,
  LOCATION_TBA_TEXT,
  mapUrl,
  ONLINE_TEXT,
  registrationIcs,
  type IcsEvent,
} from "./ics";
import enLocale from "@/locales/en.json";
import trLocale from "@/locales/tr.json";

export type EmailTemplate =
  | "guest_confirm"
  | "registration_confirmed"
  | "event_update"
  | "event_reminder"
  | "event_thank_you"
  | "event_no_show"
  | "registration_cancelled"
  | "event_cancelled"
  | "subscriber_confirm"
  | "event_announcement"
  | "event_announcement_test"
  | "task_reminder"
  | "daily_digest"
  | "notice"
  | "meeting_guest_invite"
  | "meeting_guest_cancelled";

export const EMAIL_TEMPLATES: readonly EmailTemplate[] = [
  "guest_confirm",
  "registration_confirmed",
  "event_update",
  "event_reminder",
  "event_thank_you",
  "event_no_show",
  "registration_cancelled",
  "event_cancelled",
  "subscriber_confirm",
  "event_announcement",
  "event_announcement_test",
  "task_reminder",
  "daily_digest",
  "notice",
  "meeting_guest_invite",
  "meeting_guest_cancelled",
];
export const isEmailTemplate = (value: string): value is EmailTemplate =>
  (EMAIL_TEMPLATES as readonly string[]).includes(value);

export type EmailEvent = IcsEvent & { branch?: string | null; region?: string | null };
export type EmailRegistration = {
  id: string;
  status: string;
  places: number;
  guest: boolean;
  waitlist_position: number | null;
  /** The booking's ticket lines (events with ticket types). */
  tickets?: EmailTicket[];
};
export type EmailTicket = { name: string; price_pence: number | null; quantity: number };
/** An upcoming public event in the "Sorry we missed you" email. */
export type EmailNextEvent = {
  id: string;
  title: string;
  start_at: string | null;
  start_date: string | null;
  all_day: boolean;
};
/** The thank-you and "Sorry we missed you" emails' links, read at send time (email_post_event_context). */
export type EmailPostEvent = {
  /** The branch's donate link, else the app's public donate page. */
  donateUrl: string;
  /** Where the event's photos are (the landing gallery), when it has gallery photos. */
  photosUrl: string | null;
  /** The feedback form's signed link (/e/feedback?t=; thank-you email only). */
  feedbackUrl?: string | null;
  nextEvents: EmailNextEvent[];
};

export type RenderContext = {
  /** Absolute app origin, e.g. https://hub.example.org (no trailing slash). */
  origin: string;
  toEmail: string;
  toName?: string | null;
  /** The sender address and name (ORGANIZER in calendar attachments). */
  from: { email: string; name?: string | null };
  payload?: Record<string, unknown>;
  /**
   * The recipient's language: a member's preferred language, a guest's or subscriber's language when they registered
   * or subscribed (read at send time; English when unknown).
   */
  language?: "en" | "tr" | null;
  /** The thank-you and "Sorry we missed you" emails: donate and photos links, the next events. */
  postEvent?: EmailPostEvent | null;
  /** The notice of an immediate notice email (template 'notice'), read at send time. */
  notice?: EmailNotice | null;
  event?: EmailEvent | null;
  registration?: EmailRegistration | null;
  /**
   * The online meeting link, set by the sender only for confirmation and reminder emails to people who hold a place
   * (members, and guests who confirmed their email) on a published online event. Never in calendar files or
   * announcements.
   */
  onlineUrl?: string | null;
  /** A meeting guest's invitation or cancellation (a person from outside, no account), read by the sender. */
  meetingGuest?: EmailMeetingGuest | null;
  /** Signed links, built by the sender. */
  links?: {
    guestConfirm?: string;
    /** The signed "Can't make it?" cancel link (guests and members). */
    cancel?: string;
    /** The check-in QR image (confirmations and reminders). */
    checkInQr?: string;
    subscriberConfirm?: string;
    unsubscribe?: string;
    /** One-click unsubscribe endpoint for the List-Unsubscribe header. */
    unsubscribeOneClick?: string;
    /** Member notice emails: stop this notice type's emails (page and one-click endpoint). */
    noticeUnsubscribe?: string;
    noticeUnsubscribeOneClick?: string;
    /** Daily summary: one stop link per notice type in it. */
    typeUnsubscribe?: Record<string, string>;
  };
  now?: Date;
};

/** A meeting guest's email: the meeting as it is now (invitation) or as it was (cancellation). */
export type EmailMeetingGuest = {
  /** The calendar entry's UID. */
  guestId: string;
  name: string | null;
  /** "Updated": the date, time or place changed since the last invitation. */
  updated: boolean;
  title: string;
  startsAt: string;
  endsAt: string;
  locationType: "in_person" | "online";
  location: string | null;
  /** Guests get the online link in the email body (never in the calendar file). */
  onlineUrl: string | null;
  /** The branch (or region) holding the meeting. */
  host: string | null;
  sequence: number;
};

type Lang = "en" | "tr";
const langOf = (ctx: RenderContext): Lang => (ctx.language === "tr" ? "tr" : "en");

export type EmailAttachment = { name: string; contentType: string; content: string };
export type RenderedEmail = {
  subject: string;
  text: string;
  html: string;
  attachments: EmailAttachment[];
  /** List-Unsubscribe target (announcements only). */
  listUnsubscribe?: { url: string; oneClick?: string | undefined } | null | undefined;
};

const BLUE = "#008AC4";
const SLATE = "#28303D";
const MUTED = "#5B6472";
const BG = "#F3F6F9";
const FONT = "Inter, 'Helvetica Neue', Arial, sans-serif";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Only http(s) links reach an href (everything is escaped as an attribute). */
function safeUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? url : "#";
}

/** "Event" when the title is empty; long titles are shortened for subject lines (no newlines). */
function subjectTitle(title: string, lang: Lang = "en"): string {
  const t = title.replace(/\s+/g, " ").trim() || (lang === "tr" ? "Etkinlik" : "Event");
  return t.length > 120 ? `${t.slice(0, 117)}…` : t;
}

export function eventWhenText(event: EmailEvent, lang: Lang = "en"): string {
  const when = eventWhen(event, lang === "tr" ? "tr-TR" : "en-GB");
  if (!when) return lang === "tr" ? "Tarih daha sonra bildirilecek" : "Date to be confirmed";
  return when.allDay
    ? when.text
    : `${when.text} (${lang === "tr" ? "Birleşik Krallık saati" : "UK time"})`;
}

/** The place in the recipient's language ("To be announced" and "Online" translated; addresses as written). */
function placeText(event: EmailEvent, lang: Lang): string {
  const place = eventPlace(event);
  if (lang !== "tr") return place;
  if (place === LOCATION_TBA_TEXT) return "Duyurulacak";
  if (place === ONLINE_TEXT) return "Çevrim içi";
  return place;
}

function eventStarted(event: EmailEvent, now: Date): boolean {
  const start = eventStart(event);
  if (!start) return false;
  // All-day events count as started from the London start date onwards.
  if (/^\d{4}-\d{2}-\d{2}$/.test(start)) {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(now);
    return start <= today;
  }
  return Date.parse(start) <= now.getTime();
}

const eventUrl = (origin: string, event: { id: string }) => `${origin}/events/${event.id}`;

/** An app path from a notification (e.g. /tasks?task=…) as an absolute link on this origin. */
export function absoluteAppLink(origin: string, link: unknown): string {
  if (
    typeof link === "string" &&
    link.startsWith("/") &&
    !link.startsWith("//") &&
    !/[\s\\]/.test(link)
  )
    return `${origin}${link}`;
  return `${origin}/dashboard`;
}

// ─── Building blocks ─────────────────────────────────────────────────────────────────────────────────────────────

type Block =
  | { kind: "p"; text: string }
  | { kind: "strong"; text: string }
  | {
      kind: "event";
      event: EmailEvent;
      places?: number | null;
      lang?: Lang;
      tickets?: EmailTicket[] | undefined;
    }
  | { kind: "button"; label: string; url: string }
  | { kind: "link"; label: string; url: string }
  | { kind: "note"; text: string }
  /** The check-in QR code: an image in HTML, a link to the image in plain text. */
  | { kind: "qr"; url: string; alt: string; caption: string; linkLabel: string };

type Layout = {
  subject: string;
  preheader: string;
  heading: string;
  blocks: Block[];
  footer: string[];
  footerLinks?: { label: string; url: string }[];
  /** The html lang attribute (default "en"). */
  lang?: "en" | "tr";
};

function htmlParagraphs(text: string): string {
  return escapeHtml(text).replace(/\r?\n/g, "<br>");
}

const CARD = {
  en: {
    when: "When",
    where: "Where",
    host: "Hosted by",
    places: "Places",
    tickets: "Tickets",
    free: "Free",
  },
  tr: {
    when: "Ne zaman",
    where: "Nerede",
    host: "Düzenleyen",
    places: "Kişi sayısı",
    tickets: "Biletler",
    free: "Ücretsiz",
  },
} as const;

/** "2 × Adult (£10.00), 1 × Child (Free)": prices are shown only (nobody pays online). */
export function ticketsText(tickets: EmailTicket[], lang: Lang = "en"): string {
  const money = new Intl.NumberFormat(lang === "tr" ? "tr-TR" : "en-GB", {
    style: "currency",
    currency: "GBP",
  });
  return tickets
    .map(
      (x) =>
        `${x.quantity} × ${x.name} (${x.price_pence === null ? CARD[lang].free : money.format(x.price_pence / 100)})`,
    )
    .join(", ");
}

function eventCardHtml(
  event: EmailEvent,
  places?: number | null,
  lang: Lang = "en",
  tickets?: EmailTicket[],
): string {
  const L = CARD[lang];
  const row = (label: string, value: string) =>
    `<tr><td style="padding:4px 12px 4px 0;color:${MUTED};font-size:13px;vertical-align:top;white-space:nowrap;">${label}</td>` +
    `<td style="padding:4px 0;color:${SLATE};font-size:14px;vertical-align:top;">${htmlParagraphs(value)}</td></tr>`;
  const rows = [row(L.when, eventWhenText(event, lang)), row(L.where, placeText(event, lang))];
  if (event.branch) rows.push(row(L.host, `Dialogue Society ${event.branch}`));
  if (tickets?.length) rows.push(row(L.tickets, ticketsText(tickets, lang)));
  else if (places && places > 1) rows.push(row(L.places, String(places)));
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;border-left:4px solid ${BLUE};background:#F7FBFD;">` +
    `<tr><td style="padding:14px 16px;">` +
    `<div style="font-size:17px;font-weight:600;color:${SLATE};margin:0 0 8px;">${escapeHtml(event.title)}</div>` +
    `<table role="presentation" cellpadding="0" cellspacing="0">${rows.join("")}</table>` +
    `</td></tr></table>`
  );
}

function eventCardText(
  event: EmailEvent,
  places?: number | null,
  lang: Lang = "en",
  tickets?: EmailTicket[],
): string {
  const L = CARD[lang];
  const lines = [
    event.title,
    `${L.when}: ${eventWhenText(event, lang)}`,
    `${L.where}: ${placeText(event, lang)}`,
  ];
  if (event.branch) lines.push(`${L.host}: Dialogue Society ${event.branch}`);
  if (tickets?.length) lines.push(`${L.tickets}: ${ticketsText(tickets, lang)}`);
  else if (places && places > 1) lines.push(`${L.places}: ${places}`);
  return lines.join("\n");
}

function blockHtml(block: Block): string {
  switch (block.kind) {
    case "p":
      return `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:${SLATE};">${htmlParagraphs(block.text)}</p>`;
    case "strong":
      return `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:${SLATE};font-weight:600;">${htmlParagraphs(block.text)}</p>`;
    case "note":
      return `<p style="margin:0 0 14px;font-size:13px;line-height:1.5;color:${MUTED};">${htmlParagraphs(block.text)}</p>`;
    case "event":
      return eventCardHtml(block.event, block.places, block.lang, block.tickets);
    case "button":
      return (
        `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 18px;"><tr>` +
        `<td style="border-radius:6px;background:${BLUE};">` +
        `<a href="${escapeHtml(safeUrl(block.url))}" style="display:inline-block;padding:12px 22px;font-family:${FONT};font-size:15px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:6px;">${escapeHtml(block.label)}</a>` +
        `</td></tr></table>`
      );
    case "link":
      return `<p style="margin:0 0 14px;font-size:14px;line-height:1.5;"><a href="${escapeHtml(safeUrl(block.url))}" style="color:${BLUE};text-decoration:underline;">${escapeHtml(block.label)}</a></p>`;
    case "qr":
      return (
        `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 18px;"><tr><td align="center" style="padding:12px;border:1px solid #E3E8EE;border-radius:8px;background:#FFFFFF;">` +
        `<img src="${escapeHtml(safeUrl(block.url))}" width="200" height="200" alt="${escapeHtml(block.alt)}" style="display:block;width:200px;height:200px;border:0;">` +
        `<p style="margin:8px 0 0;font-size:13px;line-height:1.4;color:${MUTED};max-width:220px;">${htmlParagraphs(block.caption)}</p>` +
        `</td></tr></table>`
      );
  }
}

function blockText(block: Block): string {
  switch (block.kind) {
    case "p":
    case "strong":
    case "note":
      return block.text;
    case "event":
      return eventCardText(block.event, block.places, block.lang, block.tickets);
    case "button":
    case "link":
      return `${block.label}: ${block.url}`;
    case "qr":
      return `${block.caption}\n${block.linkLabel}: ${block.url}`;
  }
}

function layoutHtml(layout: Layout): string {
  const footerLinks = (layout.footerLinks ?? [])
    .map(
      (l) =>
        `<a href="${escapeHtml(safeUrl(l.url))}" style="color:${MUTED};text-decoration:underline;">${escapeHtml(l.label)}</a>`,
    )
    .join(" &middot; ");
  return (
    `<!DOCTYPE html><html lang="${layout.lang ?? "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="color-scheme" content="light"><title>${escapeHtml(layout.subject)}</title></head>` +
    `<body style="margin:0;padding:0;background:${BG};font-family:${FONT};color:${SLATE};">` +
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(layout.preheader)}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BG};"><tr><td align="center" style="padding:24px 12px;">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FFFFFF;border-radius:8px;border-top:4px solid ${BLUE};">` +
    `<tr><td style="padding:22px 28px 6px;font-family:${FONT};">` +
    `<span style="font-size:20px;font-weight:700;letter-spacing:-0.2px;color:${BLUE};">Dialogue</span>` +
    `<span style="font-size:20px;font-weight:700;letter-spacing:-0.2px;color:${SLATE};"> Society</span>` +
    `</td></tr>` +
    `<tr><td style="padding:10px 28px 8px;font-family:${FONT};">` +
    `<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;font-weight:700;color:${SLATE};">${escapeHtml(layout.heading)}</h1>` +
    layout.blocks.map(blockHtml).join("") +
    `</td></tr>` +
    `<tr><td style="padding:16px 28px 24px;border-top:1px solid #E3E8EE;font-family:${FONT};">` +
    layout.footer
      .map(
        (f) =>
          `<p style="margin:0 0 6px;font-size:12px;line-height:1.5;color:${MUTED};">${htmlParagraphs(f)}</p>`,
      )
      .join("") +
    (footerLinks
      ? `<p style="margin:6px 0 0;font-size:12px;line-height:1.5;color:${MUTED};">${footerLinks}</p>`
      : "") +
    `</td></tr></table></td></tr></table></body></html>`
  );
}

function layoutText(layout: Layout): string {
  const parts = [
    "Dialogue Society",
    "",
    layout.heading,
    "",
    ...layout.blocks.flatMap((b) => [blockText(b), ""]),
  ];
  parts.push(
    "--",
    ...layout.footer,
    ...(layout.footerLinks ?? []).map((l) => `${l.label}: ${l.url}`),
  );
  return (
    parts
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim() + "\n"
  );
}

// ─── Templates ───────────────────────────────────────────────────────────────────────────────────────────────────

// ─── Event, guest and subscriber emails: English or Turkish ──────────────────────────────────────────────────────

/** The texts of the event, guest and subscriber emails per language (people's own text is never translated). */
const EVENT_TEXT = {
  en: {
    hello: (name?: string | null) => (name?.trim() ? `Hello ${name.trim()},` : "Hello,"),
    org: "Dialogue Society, London",
    guestFooter:
      "You are receiving this email because this address was used to register for a Dialogue Society event.",
    memberFooter:
      "You are receiving this email because you registered for this event in the Dialogue Society Platform.",
    subscriberFooter:
      "You are receiving this email because you subscribed to Dialogue Society event updates.",
    websiteFooter:
      "You are receiving this email because this address was entered on the Dialogue Society website.",
    joinOnline: "Join online",
    joinNote: "This joining link is for you. Please do not share it.",
    viewGuest: "View the event page",
    viewMember: "View the event in the Dialogue Society Platform",
    cantMakeIt: "Can't make it? Please cancel so someone else can take your place.",
    cancelMine: "Cancel my registration",
    maps: "Open the address in Maps",
    qr: "Show this QR code at the entrance to check in.",
    qrAlt: "Your check-in QR code",
    qrLink: "Your check-in QR code",
    googleCalendar: "Add to Google Calendar",
    confirm: {
      subject: (t: string) => `Confirm your registration: ${t}`,
      preheader: "One more step: confirm your email address to complete your registration.",
      heading: "Confirm your registration",
      intro:
        "Thank you for registering. Please confirm your email address to complete your registration for:",
      button: "Confirm your registration",
      note: "This link is valid for 48 hours. Your place is not reserved until you confirm. If you did not register, you can ignore this email.",
    },
    registered: {
      waitSubject: (t: string) => `You're on the waiting list: ${t}`,
      waitHeading: "You're on the waiting list",
      waitIntro: (n: number | null) =>
        n != null
          ? `The event is full at the moment. You are number ${n} on the waiting list. We will email you if a place becomes available.`
          : "The event is full at the moment. You are on the waiting list, and we will email you if a place becomes available.",
      promotedSubject: (t: string) => `A place is now available for you: ${t}`,
      promotedHeading: "Good news: you have a place",
      promotedIntro:
        "A place became available, and you have moved from the waiting list to the attendee list.",
      subject: (t: string) => `You're registered: ${t}`,
      heading: "You're registered",
      resentHeading: "Your registration details",
      intro: "Your registration is confirmed. We look forward to seeing you.",
      resentIntro:
        "You are already registered for this event. Here are your registration details again.",
      icsAdds: "The attached calendar invitation adds the event to your calendar.",
      onlineLater: "You will receive the joining link when a place becomes available for you.",
    },
    update: {
      announcedSubject: (t: string) => `Location announced: ${t}`,
      subject: (t: string) => `Event update: ${t}`,
      announcedIntro:
        "The location of this event has now been announced. Here are the current details:",
      intro: "The time or place of this event has changed. Here are the current details:",
      announcedHeading: "The location is now announced",
      heading: "The event details have changed",
      stillWaiting:
        "You are still on the waiting list. We will email you if a place becomes available.",
      onlineGuest:
        "Your joining link is on your registration page (the link below), and we will send it again in your reminder.",
      onlineMember: "Your joining link is on the event page in the Dialogue Society Platform.",
      icsUpdates: "The attached calendar invitation updates the entry in your calendar.",
    },
    reminder: {
      todayIntro:
        "This is a reminder that you are registered for this event, which takes place today.",
      twoDaysIntro:
        "This is a reminder that you are registered for this event, which takes place in two days.",
      todaySubject: (t: string) => `Today: ${t}`,
      subject: (t: string) => `Reminder: ${t}`,
      todayHeading: "See you today",
      heading: "See you soon",
      ics: "The attached calendar invitation adds the event to your calendar (or keeps it up to date).",
    },
    cancelled: {
      subject: (t: string) => `Registration cancelled: ${t}`,
      heading: "Your registration is cancelled",
      intro: "Your registration for this event has been cancelled. Thank you for letting us know.",
      againGuest:
        "Changed your mind? You are welcome to register again on the event page while registration is open.",
      againMember:
        "Changed your mind? You can register again on the event page in the Dialogue Society Platform while registration is open.",
    },
    eventCancelled: {
      subject: (t: string) => `Event cancelled: ${t}`,
      heading: "This event has been cancelled",
      intro: "We are sorry to let you know that this event has been cancelled.",
      note: "You don't need to do anything. We hope to see you at another event soon.",
    },
    subscriber: {
      subject: "Confirm your subscription to Dialogue Society event updates",
      heading: "Confirm your subscription",
      intro:
        "Please confirm that you would like to receive emails about upcoming Dialogue Society events.",
      button: "Confirm my subscription",
      note: "This link is valid for 7 days. If you did not ask for event updates, you can ignore this email and you will not hear from us.",
    },
    announcement: {
      test: "This is a test of the announcement. Only you received it; no subscriber did.",
      intro: "We would love to see you at our next event:",
      button: "See details and register",
      subject: (t: string) => `New event: ${t}`,
      heading: "A new Dialogue Society event",
      unsubscribe: "Unsubscribe",
    },
  },
  tr: {
    hello: (name?: string | null) => (name?.trim() ? `Merhaba ${name.trim()},` : "Merhaba,"),
    org: "Dialogue Society, Londra",
    guestFooter:
      "Bu e-postayı, bu adres bir Dialogue Society etkinliğine kayıt için kullanıldığı için alıyorsunuz.",
    memberFooter:
      "Bu e-postayı, Dialogue Society Platformu'nda bu etkinliğe kayıt olduğunuz için alıyorsunuz.",
    subscriberFooter:
      "Bu e-postayı, Dialogue Society etkinlik duyurularına abone olduğunuz için alıyorsunuz.",
    websiteFooter:
      "Bu e-postayı, bu adres Dialogue Society web sitesine girildiği için alıyorsunuz.",
    joinOnline: "Çevrim içi katıl",
    joinNote: "Bu katılım bağlantısı size özeldir. Lütfen paylaşmayın.",
    viewGuest: "Etkinlik sayfasını görüntüle",
    viewMember: "Etkinliği Dialogue Society Platformu'nda görüntüle",
    cantMakeIt:
      "Gelemeyecek misiniz? Yerinizi bir başkası alabilsin diye lütfen kaydınızı iptal edin.",
    cancelMine: "Kaydımı iptal et",
    maps: "Adresi Haritalar'da aç",
    qr: "Girişte bu QR kodunu göstererek yoklamanızı yaptırın.",
    qrAlt: "Giriş QR kodunuz",
    qrLink: "Giriş QR kodunuz",
    googleCalendar: "Google Takvim'e ekle",
    confirm: {
      subject: (t: string) => `Kaydınızı onaylayın: ${t}`,
      preheader: "Son bir adım: kaydınızı tamamlamak için e-posta adresinizi onaylayın.",
      heading: "Kaydınızı onaylayın",
      intro:
        "Kaydınız için teşekkürler. Şu etkinliğe kaydınızı tamamlamak için lütfen e-posta adresinizi onaylayın:",
      button: "Kaydımı onayla",
      note: "Bu bağlantı 48 saat geçerlidir. Onaylayana kadar yeriniz ayrılmaz. Kayıt olmadıysanız bu e-postayı dikkate almayabilirsiniz.",
    },
    registered: {
      waitSubject: (t: string) => `Bekleme listesindesiniz: ${t}`,
      waitHeading: "Bekleme listesindesiniz",
      waitIntro: (n: number | null) =>
        n != null
          ? `Etkinlik şu anda dolu. Bekleme listesinde ${n}. sıradasınız. Bir yer açılırsa size e-posta göndereceğiz.`
          : "Etkinlik şu anda dolu. Bekleme listesindesiniz; bir yer açılırsa size e-posta göndereceğiz.",
      promotedSubject: (t: string) => `Sizin için bir yer açıldı: ${t}`,
      promotedHeading: "Müjde: artık bir yeriniz var",
      promotedIntro: "Bir yer açıldı ve bekleme listesinden katılımcı listesine geçtiniz.",
      subject: (t: string) => `Kaydınız tamam: ${t}`,
      heading: "Kaydınız tamam",
      resentHeading: "Kayıt bilgileriniz",
      intro: "Kaydınız onaylandı. Sizi görmeyi dört gözle bekliyoruz.",
      resentIntro: "Bu etkinliğe zaten kayıtlısınız. Kayıt bilgileriniz yeniden aşağıda.",
      icsAdds: "Ekteki takvim daveti etkinliği takviminize ekler.",
      onlineLater: "Sizin için bir yer açıldığında katılım bağlantısını alacaksınız.",
    },
    update: {
      announcedSubject: (t: string) => `Yer duyuruldu: ${t}`,
      subject: (t: string) => `Etkinlik güncellemesi: ${t}`,
      announcedIntro: "Bu etkinliğin yeri artık belli oldu. Güncel bilgiler şöyle:",
      intro: "Bu etkinliğin saati veya yeri değişti. Güncel bilgiler şöyle:",
      announcedHeading: "Etkinliğin yeri duyuruldu",
      heading: "Etkinlik bilgileri değişti",
      stillWaiting: "Hâlâ bekleme listesindesiniz. Bir yer açılırsa size e-posta göndereceğiz.",
      onlineGuest:
        "Katılım bağlantınız kayıt sayfanızda (aşağıdaki bağlantı); hatırlatma e-postanızda da yeniden göndereceğiz.",
      onlineMember: "Katılım bağlantınız Dialogue Society Platformu'ndaki etkinlik sayfasında.",
      icsUpdates: "Ekteki takvim daveti takviminizdeki kaydı günceller.",
    },
    reminder: {
      todayIntro: "Hatırlatma: kayıtlı olduğunuz bu etkinlik bugün.",
      twoDaysIntro: "Hatırlatma: kayıtlı olduğunuz bu etkinlik iki gün sonra.",
      todaySubject: (t: string) => `Bugün: ${t}`,
      subject: (t: string) => `Hatırlatma: ${t}`,
      todayHeading: "Bugün görüşmek üzere",
      heading: "Yakında görüşmek üzere",
      ics: "Ekteki takvim daveti etkinliği takviminize ekler (ya da güncel tutar).",
    },
    cancelled: {
      subject: (t: string) => `Kayıt iptal edildi: ${t}`,
      heading: "Kaydınız iptal edildi",
      intro: "Bu etkinliğe kaydınız iptal edildi. Bize haber verdiğiniz için teşekkürler.",
      againGuest:
        "Fikrinizi mi değiştirdiniz? Kayıtlar açık olduğu sürece etkinlik sayfasından yeniden kayıt olabilirsiniz.",
      againMember:
        "Fikrinizi mi değiştirdiniz? Kayıtlar açık olduğu sürece Dialogue Society Platformu'ndaki etkinlik sayfasından yeniden kayıt olabilirsiniz.",
    },
    eventCancelled: {
      subject: (t: string) => `Etkinlik iptal edildi: ${t}`,
      heading: "Bu etkinlik iptal edildi",
      intro: "Üzülerek bildiririz ki bu etkinlik iptal edildi.",
      note: "Sizin bir şey yapmanıza gerek yok. Sizi yakında başka bir etkinlikte görmeyi umuyoruz.",
    },
    subscriber: {
      subject: "Dialogue Society etkinlik duyurularına aboneliğinizi onaylayın",
      heading: "Aboneliğinizi onaylayın",
      intro:
        "Yaklaşan Dialogue Society etkinlikleri hakkında e-posta almak istediğinizi lütfen onaylayın.",
      button: "Aboneliğimi onayla",
      note: "Bu bağlantı 7 gün geçerlidir. Etkinlik duyuruları istemediyseniz bu e-postayı dikkate almayabilirsiniz; size başka e-posta göndermeyeceğiz.",
    },
    announcement: {
      test: "Bu, duyurunun bir denemesidir. Yalnızca siz aldınız; hiçbir abone almadı.",
      intro: "Sizi bir sonraki etkinliğimizde görmekten mutluluk duyarız:",
      button: "Ayrıntılar ve kayıt",
      subject: (t: string) => `Yeni etkinlik: ${t}`,
      heading: "Yeni bir Dialogue Society etkinliği",
      unsubscribe: "Abonelikten çık",
    },
  },
} as const;

function requireEvent(ctx: RenderContext): EmailEvent {
  if (!ctx.event) throw new Error("Email context missing");
  return ctx.event;
}
function requireRegistration(ctx: RenderContext): EmailRegistration {
  if (!ctx.registration) throw new Error("Email context missing");
  return ctx.registration;
}

/** The online joining link (only when the sender provided one for this person). */
function joinBlocks(ctx: RenderContext, lang: Lang): Block[] {
  if (!ctx.onlineUrl) return [];
  const T = EVENT_TEXT[lang];
  return [
    { kind: "button", label: T.joinOnline, url: ctx.onlineUrl },
    { kind: "note", text: T.joinNote },
  ];
}

/**
 * The event page and "Can't make it?": the signed cancel link (guests and members, no sign-in needed) until the
 * start. Members also get the event in the app.
 */
function manageBlocks(
  ctx: RenderContext,
  event: EmailEvent,
  registration: EmailRegistration,
  now: Date,
  lang: Lang,
): Block[] {
  const T = EVENT_TEXT[lang];
  const blocks: Block[] = [
    {
      kind: "link",
      label: registration.guest ? T.viewGuest : T.viewMember,
      url: eventUrl(ctx.origin, event),
    },
  ];
  const cancellable =
    ["pending", "registered", "waitlisted"].includes(registration.status) &&
    !eventStarted(event, now);
  if (cancellable && ctx.links?.cancel) {
    blocks.push(
      { kind: "note", text: T.cantMakeIt },
      { kind: "link", label: T.cancelMine, url: ctx.links.cancel },
    );
  }
  return blocks;
}

/** The check-in QR code for someone with a place at an in-person event. */
function qrBlocks(
  ctx: RenderContext,
  event: EmailEvent,
  registration: EmailRegistration,
  lang: Lang,
): Block[] {
  const url = ctx.links?.checkInQr;
  if (!url || event.location_type === "online") return [];
  if (!["registered", "attended"].includes(registration.status)) return [];
  const T = EVENT_TEXT[lang];
  return [{ kind: "qr", url, alt: T.qrAlt, caption: T.qr, linkLabel: T.qrLink }];
}

/** Directions and "Add to calendar" links (reminders). */
function planBlocks(ctx: RenderContext, event: EmailEvent, lang: Lang): Block[] {
  const T = EVENT_TEXT[lang];
  const blocks: Block[] = [];
  const map = mapUrl(event);
  if (map) blocks.push({ kind: "link", label: T.maps, url: map });
  const calendar = googleCalendarUrl(event, eventUrl(ctx.origin, event));
  if (calendar) blocks.push({ kind: "link", label: T.googleCalendar, url: calendar });
  return blocks;
}

function ics(
  ctx: RenderContext,
  event: EmailEvent,
  registration: EmailRegistration,
  method: "REQUEST" | "CANCEL",
  sequence: number,
): EmailAttachment[] {
  const content = registrationIcs({
    method,
    registrationId: registration.id,
    event,
    sequence,
    organizer: ctx.from,
    attendee: { email: ctx.toEmail, name: ctx.toName },
    url: eventUrl(ctx.origin, event),
    now: ctx.now,
  });
  if (!content) return [];
  return [
    {
      name: method === "CANCEL" ? "cancelled.ics" : "invite.ics",
      contentType: `text/calendar; charset=utf-8; method=${method}`,
      content,
    },
  ];
}

function footerFor(registration: EmailRegistration, lang: Lang): string[] {
  const T = EVENT_TEXT[lang];
  return [registration.guest ? T.guestFooter : T.memberFooter, T.org];
}

function build(
  layout: Layout,
  attachments: EmailAttachment[] = [],
  listUnsubscribe?: RenderedEmail["listUnsubscribe"],
): RenderedEmail {
  return {
    subject: layout.subject,
    text: layoutText(layout),
    html: layoutHtml(layout),
    attachments,
    listUnsubscribe: listUnsubscribe ?? null,
  };
}

function guestConfirm(ctx: RenderContext): RenderedEmail {
  const event = requireEvent(ctx);
  const registration = requireRegistration(ctx);
  if (!ctx.links?.guestConfirm) throw new Error("Email context missing");
  const lang = langOf(ctx);
  const T = EVENT_TEXT[lang];
  return build({
    lang,
    subject: T.confirm.subject(subjectTitle(event.title, lang)),
    preheader: T.confirm.preheader,
    heading: T.confirm.heading,
    blocks: [
      { kind: "p", text: T.hello(ctx.toName) },
      { kind: "p", text: T.confirm.intro },
      {
        kind: "event",
        event,
        places: registration.places,
        lang,
        tickets: registration.tickets,
      },
      { kind: "button", label: T.confirm.button, url: ctx.links.guestConfirm },
      { kind: "note", text: T.confirm.note },
    ],
    footer: [T.guestFooter, T.org],
  });
}

function registrationConfirmed(ctx: RenderContext, now: Date): RenderedEmail {
  const event = requireEvent(ctx);
  const registration = requireRegistration(ctx);
  const lang = langOf(ctx);
  const T = EVENT_TEXT[lang];
  const R = T.registered;
  const payload = ctx.payload ?? {};
  const title = subjectTitle(event.title, lang);
  const waitlisted = registration.status === "waitlisted";
  const promoted = payload["promoted"] === true && !waitlisted;
  const resent = payload["resent"] === true;
  let subject: string, heading: string, intro: string;
  if (waitlisted) {
    subject = R.waitSubject(title);
    heading = R.waitHeading;
    intro = R.waitIntro(registration.waitlist_position);
  } else if (promoted) {
    subject = R.promotedSubject(title);
    heading = R.promotedHeading;
    intro = R.promotedIntro;
  } else {
    subject = R.subject(title);
    heading = resent ? R.resentHeading : R.heading;
    intro = resent ? R.resentIntro : R.intro;
  }
  const blocks: Block[] = [
    { kind: "p", text: T.hello(ctx.toName) },
    { kind: "p", text: intro },
    {
      kind: "event",
      event,
      places: registration.places,
      lang,
      tickets: registration.tickets,
    },
  ];
  if (!waitlisted) {
    blocks.push(...joinBlocks(ctx, lang));
    blocks.push(...qrBlocks(ctx, event, registration, lang));
    blocks.push({ kind: "note", text: R.icsAdds });
  } else if (event.location_type === "online") blocks.push({ kind: "note", text: R.onlineLater });
  blocks.push(...manageBlocks(ctx, event, registration, now, lang));
  return build(
    { lang, subject, preheader: intro, heading, blocks, footer: footerFor(registration, lang) },
    waitlisted ? [] : ics(ctx, event, registration, "REQUEST", event.ics_sequence),
  );
}

function eventUpdate(ctx: RenderContext, now: Date): RenderedEmail {
  const event = requireEvent(ctx);
  const registration = requireRegistration(ctx);
  const lang = langOf(ctx);
  const T = EVENT_TEXT[lang];
  const U = T.update;
  const announced = ctx.payload?.["location_announced"] === true && !event.location_tba;
  const title = subjectTitle(event.title, lang);
  const intro = announced ? U.announcedIntro : U.intro;
  const waitlisted = registration.status === "waitlisted";
  const blocks: Block[] = [
    { kind: "p", text: T.hello(ctx.toName) },
    { kind: "p", text: intro },
    {
      kind: "event",
      event,
      places: registration.places,
      lang,
      tickets: registration.tickets,
    },
  ];
  if (waitlisted) blocks.push({ kind: "note", text: U.stillWaiting });
  else {
    if (event.location_type === "online")
      blocks.push({
        kind: "note",
        text: registration.guest ? U.onlineGuest : U.onlineMember,
      });
    blocks.push({ kind: "note", text: U.icsUpdates });
  }
  blocks.push(...manageBlocks(ctx, event, registration, now, lang));
  return build(
    {
      lang,
      subject: announced ? U.announcedSubject(title) : U.subject(title),
      preheader: intro,
      heading: announced ? U.announcedHeading : U.heading,
      blocks,
      footer: footerFor(registration, lang),
    },
    waitlisted ? [] : ics(ctx, event, registration, "REQUEST", event.ics_sequence),
  );
}

function eventReminder(ctx: RenderContext, now: Date): RenderedEmail {
  const event = requireEvent(ctx);
  const registration = requireRegistration(ctx);
  const lang = langOf(ctx);
  const T = EVENT_TEXT[lang];
  const M = T.reminder;
  const title = subjectTitle(event.title, lang);
  const today = ctx.payload?.["when"] === "today";
  const intro = today ? M.todayIntro : M.twoDaysIntro;
  return build(
    {
      lang,
      subject: today ? M.todaySubject(title) : M.subject(title),
      preheader: intro,
      heading: today ? M.todayHeading : M.heading,
      blocks: [
        { kind: "p", text: T.hello(ctx.toName) },
        { kind: "p", text: intro },
        {
          kind: "event",
          event,
          places: registration.places,
          lang,
          tickets: registration.tickets,
        },
        ...joinBlocks(ctx, lang),
        ...qrBlocks(ctx, event, registration, lang),
        ...planBlocks(ctx, event, lang),
        { kind: "note", text: M.ics },
        ...manageBlocks(ctx, event, registration, now, lang),
      ],
      footer: footerFor(registration, lang),
    },
    ics(ctx, event, registration, "REQUEST", event.ics_sequence),
  );
}

function registrationCancelled(ctx: RenderContext): RenderedEmail {
  const event = requireEvent(ctx);
  const registration = requireRegistration(ctx);
  const lang = langOf(ctx);
  const T = EVENT_TEXT[lang];
  const C = T.cancelled;
  return build(
    {
      lang,
      subject: C.subject(subjectTitle(event.title, lang)),
      preheader: C.intro,
      heading: C.heading,
      blocks: [
        { kind: "p", text: T.hello(ctx.toName) },
        { kind: "p", text: C.intro },
        { kind: "event", event, lang },
        { kind: "note", text: registration.guest ? C.againGuest : C.againMember },
        {
          kind: "link",
          label: registration.guest ? T.viewGuest : T.viewMember,
          url: eventUrl(ctx.origin, event),
        },
      ],
      footer: footerFor(registration, lang),
    },
    // The attendee's own cancellation: the database already raised this registration's offset, so the SEQUENCE
    // (event counter + offset) is above every invitation the person received.
    ics(ctx, event, registration, "CANCEL", event.ics_sequence),
  );
}

function eventCancelled(ctx: RenderContext): RenderedEmail {
  const event = requireEvent(ctx);
  const registration = requireRegistration(ctx);
  const lang = langOf(ctx);
  const T = EVENT_TEXT[lang];
  const C = T.eventCancelled;
  return build(
    {
      lang,
      subject: C.subject(subjectTitle(event.title, lang)),
      preheader: C.intro,
      heading: C.heading,
      blocks: [
        { kind: "p", text: T.hello(ctx.toName) },
        { kind: "p", text: C.intro },
        { kind: "event", event, lang },
        { kind: "note", text: C.note },
      ],
      footer: footerFor(registration, lang),
    },
    // Only registered attendees received an invitation; the database already bumped the SEQUENCE.
    registration.status === "waitlisted"
      ? []
      : ics(ctx, event, registration, "CANCEL", event.ics_sequence),
  );
}

// ─── After the event: thank-you (checked in) and "Sorry we missed you" (no-shows) ────────────────────────────────

const POST_EVENT_TEXT = {
  en: {
    thankYou: {
      subject: (t: string) => `Thank you for coming: ${t}`,
      heading: "Thank you for coming",
      intro:
        "Thank you for joining us at this event. We hope you enjoyed it, and we would love to see you again.",
      photos: "Photos from our events are on our website.",
      photosLink: "See the photos",
      feedback:
        "We would love to hear what you thought. The feedback form takes a couple of minutes and is open for 14 days.",
      feedbackButton: "Give feedback",
    },
    noShow: {
      subject: (t: string) => `Sorry we missed you: ${t}`,
      heading: "Sorry we missed you",
      intro:
        "We are sorry you could not make it to this event. We hope all is well, and we would love to see you at one of our next events.",
      next: "Coming up next",
      allEvents: "See all upcoming events",
    },
    donate:
      "Our events are made possible by the support of people like you. If you would like to help us keep bringing people together, please consider a donation.",
    donateButton: "Donate",
  },
  tr: {
    thankYou: {
      subject: (t: string) => `Katıldığınız için teşekkürler: ${t}`,
      heading: "Katıldığınız için teşekkürler",
      intro:
        "Bu etkinlikte bize katıldığınız için teşekkür ederiz. Keyif aldığınızı umuyor, sizi yeniden aramızda görmeyi çok isteriz.",
      photos: "Etkinliklerimizin fotoğrafları web sitemizde.",
      photosLink: "Fotoğrafları görün",
      feedback:
        "Düşüncelerinizi duymayı çok isteriz. Geri bildirim formu birkaç dakikanızı alır ve 14 gün açık kalır.",
      feedbackButton: "Geri bildirim ver",
    },
    noShow: {
      subject: (t: string) => `Sizi aramızda göremedik: ${t}`,
      heading: "Sizi aramızda göremedik",
      intro:
        "Bu etkinliğe katılamamanıza üzüldük. Umarız her şey yolundadır; sizi sonraki etkinliklerimizden birinde görmeyi çok isteriz.",
      next: "Sıradaki etkinlikler",
      allEvents: "Tüm yaklaşan etkinlikleri görün",
    },
    donate:
      "Etkinliklerimiz sizin gibi destekçilerimiz sayesinde mümkün oluyor. İnsanları bir araya getirmeye devam etmemize yardımcı olmak isterseniz bağış yapmayı düşünebilirsiniz.",
    donateButton: "Bağış yap",
  },
} as const;

function requirePostEvent(ctx: RenderContext): EmailPostEvent {
  if (!ctx.postEvent) throw new Error("Email context missing");
  return ctx.postEvent;
}

function donateBlocks(post: EmailPostEvent, lang: Lang): Block[] {
  const T = POST_EVENT_TEXT[lang];
  return [
    { kind: "p", text: T.donate },
    { kind: "button", label: T.donateButton, url: post.donateUrl },
  ];
}

function nextEventWhen(event: EmailNextEvent, lang: Lang): string {
  const when = eventWhen(
    { ...event, end_at: null, end_date: null },
    lang === "tr" ? "tr-TR" : "en-GB",
  );
  return when?.text ?? "";
}

function eventThankYou(ctx: RenderContext): RenderedEmail {
  const event = requireEvent(ctx);
  const registration = requireRegistration(ctx);
  const post = requirePostEvent(ctx);
  const lang = langOf(ctx);
  const T = EVENT_TEXT[lang];
  const P = POST_EVENT_TEXT[lang];
  const blocks: Block[] = [
    { kind: "p", text: T.hello(ctx.toName) },
    { kind: "p", text: P.thankYou.intro },
    { kind: "event", event, lang },
  ];
  if (post.feedbackUrl)
    blocks.push(
      { kind: "p", text: P.thankYou.feedback },
      { kind: "button", label: P.thankYou.feedbackButton, url: post.feedbackUrl },
    );
  if (post.photosUrl)
    blocks.push(
      { kind: "p", text: P.thankYou.photos },
      { kind: "link", label: P.thankYou.photosLink, url: post.photosUrl },
    );
  blocks.push(...donateBlocks(post, lang), {
    kind: "link",
    label: registration.guest ? T.viewGuest : T.viewMember,
    url: eventUrl(ctx.origin, event),
  });
  return build({
    lang,
    subject: P.thankYou.subject(subjectTitle(event.title, lang)),
    preheader: P.thankYou.intro,
    heading: P.thankYou.heading,
    blocks,
    footer: footerFor(registration, lang),
  });
}

function eventNoShow(ctx: RenderContext): RenderedEmail {
  const event = requireEvent(ctx);
  const registration = requireRegistration(ctx);
  const post = requirePostEvent(ctx);
  const lang = langOf(ctx);
  const T = EVENT_TEXT[lang];
  const P = POST_EVENT_TEXT[lang];
  const blocks: Block[] = [
    { kind: "p", text: T.hello(ctx.toName) },
    { kind: "p", text: P.noShow.intro },
    { kind: "event", event, lang },
  ];
  if (post.nextEvents.length) {
    blocks.push({ kind: "strong", text: P.noShow.next });
    for (const next of post.nextEvents) {
      const when = nextEventWhen(next, lang);
      blocks.push({
        kind: "link",
        label: when
          ? `${subjectTitle(next.title, lang)} (${when})`
          : subjectTitle(next.title, lang),
        url: eventUrl(ctx.origin, next),
      });
    }
  }
  blocks.push(
    { kind: "link", label: P.noShow.allEvents, url: `${ctx.origin}/events` },
    ...donateBlocks(post, lang),
  );
  return build({
    lang,
    subject: P.noShow.subject(subjectTitle(event.title, lang)),
    preheader: P.noShow.intro,
    heading: P.noShow.heading,
    blocks,
    footer: footerFor(registration, lang),
  });
}

function subscriberConfirm(ctx: RenderContext): RenderedEmail {
  if (!ctx.links?.subscriberConfirm) throw new Error("Email context missing");
  const lang = langOf(ctx);
  const T = EVENT_TEXT[lang];
  const S = T.subscriber;
  return build({
    lang,
    subject: S.subject,
    preheader: S.intro,
    heading: S.heading,
    blocks: [
      { kind: "p", text: T.hello(ctx.toName) },
      { kind: "p", text: S.intro },
      { kind: "button", label: S.button, url: ctx.links.subscriberConfirm },
      { kind: "note", text: S.note },
    ],
    footer: [T.websiteFooter, T.org],
  });
}

/**
 * The announcement as subscribers get it; `test` (the manager's test send, to themselves) marks the subject and the
 * heading "[Test]" and adds a line saying no subscriber got this copy.
 */
function eventAnnouncement(ctx: RenderContext, test = false): RenderedEmail {
  const event = requireEvent(ctx);
  if (!ctx.links?.unsubscribe) throw new Error("Email context missing");
  const lang = langOf(ctx);
  const T = EVENT_TEXT[lang];
  const A = T.announcement;
  const mark = test ? (lang === "tr" ? "[Deneme] " : "[Test] ") : "";
  const description = event.description.trim();
  const blocks: Block[] = [
    ...(test ? [{ kind: "note", text: A.test } as Block] : []),
    { kind: "p", text: T.hello(ctx.toName) },
    { kind: "p", text: A.intro },
    { kind: "event", event, lang },
  ];
  if (description)
    blocks.push({
      kind: "p",
      text: description.length > 600 ? `${description.slice(0, 597)}…` : description,
    });
  blocks.push({ kind: "button", label: A.button, url: eventUrl(ctx.origin, event) });
  return build(
    {
      lang,
      subject: `${mark}${A.subject(subjectTitle(event.title, lang))}`,
      preheader: `${eventWhenText(event, lang)} · ${placeText(event, lang)}`,
      heading: `${mark}${A.heading}`,
      blocks,
      footer: [T.subscriberFooter, T.org],
      footerLinks: [{ label: A.unsubscribe, url: ctx.links.unsubscribe }],
    },
    [],
    { url: ctx.links.unsubscribe, oneClick: ctx.links.unsubscribeOneClick },
  );
}

// ─── Member notice emails (notice, task_reminder, daily_digest): English or Turkish ──────────────────────────────
// Every one names its notice type and carries a signed "stop these emails" link for that type (one per type in the
// daily summary) and a link to Profile > Notifications.

/** The notice type's name as in Profile > Notifications (the app's own translations). */
export function noticeTypeLabel(type: string, lang: Lang): string {
  const types = (lang === "tr" ? trLocale : enLocale).notifications.settings.types as Record<
    string,
    string
  >;
  return types[type] ?? type;
}

const MEMBER_TEXT = {
  en: {
    hello: (name?: string | null) => EVENT_TEXT.en.hello(name),
    why: (label: string) =>
      `You are receiving this email because emails for “${label}” are on in your Dialogue Society Platform notification settings.`,
    stop: "Stop these emails",
    stopType: (label: string) => `Stop emails for “${label}”`,
    settings: "Notification settings",
    ukTime: "UK time",
  },
  tr: {
    hello: (name?: string | null) => (name?.trim() ? `Merhaba ${name.trim()},` : "Merhaba,"),
    why: (label: string) =>
      `Bu e-postayı, Dialogue Society Platform bildirim ayarlarınızda “${label}” e-postaları açık olduğu için alıyorsunuz.`,
    stop: "Bu e-postaları durdur",
    stopType: (label: string) => `“${label}” e-postalarını durdur`,
    settings: "Bildirim ayarları",
    ukTime: "Birleşik Krallık saati",
  },
} as const;

function memberFooter(ctx: RenderContext, lang: Lang, type: string | null) {
  const text = MEMBER_TEXT[lang];
  const links: { label: string; url: string }[] = [];
  if (type && ctx.links?.noticeUnsubscribe)
    links.push({ label: text.stop, url: ctx.links.noticeUnsubscribe });
  links.push({ label: text.settings, url: `${ctx.origin}/profile#notifications` });
  return { footer: type ? [text.why(noticeTypeLabel(type, lang))] : [], footerLinks: links };
}

function memberBuild(
  ctx: RenderContext,
  lang: Lang,
  type: string,
  layout: Omit<Layout, "footer" | "lang">,
) {
  const footer = memberFooter(ctx, lang, type);
  return build(
    { ...layout, lang, footer: footer.footer, footerLinks: footer.footerLinks },
    [],
    ctx.links?.noticeUnsubscribe
      ? { url: ctx.links.noticeUnsubscribe, oneClick: ctx.links.noticeUnsubscribeOneClick }
      : null,
  );
}

function londonDayIn(value: string, lang: Lang): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00Z`) : new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat(lang === "tr" ? "tr-TR" : "en-GB", {
    timeZone: "Europe/London",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

function londonDateTime(value: string, lang: Lang): string | null {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const text = new Intl.DateTimeFormat(lang === "tr" ? "tr-TR" : "en-GB", {
    timeZone: "Europe/London",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
  return `${text} (${MEMBER_TEXT[lang].ukTime})`;
}

function taskReminder(ctx: RenderContext): RenderedEmail {
  const lang = langOf(ctx);
  const payload = ctx.payload ?? {};
  const rawTitle = typeof payload["task_title"] === "string" ? payload["task_title"] : "";
  const fallback = lang === "tr" ? "Görev" : "Task";
  const title = subjectTitle(rawTitle || fallback);
  const due =
    typeof payload["due_date"] === "string" && payload["due_date"]
      ? londonDayIn(payload["due_date"], lang)
      : null;
  const kind = payload["reminder"];
  const link = absoluteAppLink(ctx.origin, payload["link"]);
  let subject: string, intro: string;
  if (lang === "tr") {
    if (kind === "overdue") {
      subject = `Süresi geçen görev: ${title}`;
      intro = due
        ? `Bu görevin son günü ${due} idi ve henüz tamamlanmadı.`
        : "Bu görevin süresi geçti ve henüz tamamlanmadı.";
    } else if (kind === "repeat") {
      subject = `Görev hatırlatması: ${title}`;
      intro = due
        ? `Son günü ${due} olan bu görev için bir hatırlatma.`
        : "Bu görev için bir hatırlatma.";
    } else {
      subject = `Görevin son günü yaklaşıyor: ${title}`;
      intro = due ? `Bu görevin son günü ${due}.` : "Bu görevin son günü yaklaşıyor.";
    }
  } else if (kind === "overdue") {
    subject = `Overdue task: ${title}`;
    intro = due
      ? `This task was due on ${due} and is not done yet.`
      : "This task is overdue and not done yet.";
  } else if (kind === "repeat") {
    subject = `Task reminder: ${title}`;
    intro = due ? `A reminder about this task, due on ${due}.` : "A reminder about this task.";
  } else {
    subject = `Task due soon: ${title}`;
    intro = due ? `This task is due on ${due}.` : "This task is due soon.";
  }
  return memberBuild(ctx, lang, "task_reminder", {
    subject,
    preheader: intro,
    heading: lang === "tr" ? "Görev hatırlatması" : "Task reminder",
    blocks: [
      { kind: "p", text: MEMBER_TEXT[lang].hello(ctx.toName) },
      { kind: "strong", text: rawTitle.trim() || fallback },
      { kind: "p", text: intro },
      { kind: "button", label: lang === "tr" ? "Görevi aç" : "Open the task", url: link },
    ],
  });
}

/** The notice behind an immediate notice email (from notice_email_context at send time). */
export type EmailNotice = {
  kind: string;
  title: string;
  link: string;
  payload: Record<string, unknown>;
  actor_name: string | null;
  /** Meeting invitations: where it takes place, read at send time (never the online link itself). */
  place?: { online: boolean; location: string | null; link_set: boolean } | null;
};

/** "Where" for a meeting invitation: the location, "Online", or the to-be-confirmed text when it is not set yet. */
function meetingWhere(place: NonNullable<EmailNotice["place"]>, tr: boolean): string {
  if (place.online)
    return place.link_set
      ? tr
        ? "Çevrim içi (bağlantı toplantı sayfasında)"
        : "Online (the link is on the meeting page)"
      : tr
        ? "Çevrim içi — bağlantı toplantıdan önce paylaşılacak"
        : "Online — link will be shared before the meeting";
  const location = place.location?.trim();
  if (location) return location;
  return tr ? "Yer daha sonra bildirilecek" : "Location to be confirmed";
}

function listNames(names: string[], lang: Lang): string {
  if (names.length <= 1) return names[0] ?? "";
  const and = lang === "tr" ? " ve " : " and ";
  return `${names.slice(0, -1).join(", ")}${and}${names[names.length - 1]}`;
}

function notice(ctx: RenderContext): RenderedEmail {
  const n = ctx.notice;
  const type = typeof ctx.payload?.["type"] === "string" ? ctx.payload["type"] : null;
  if (!n || !type) throw new Error("Email context missing");
  const lang = langOf(ctx);
  const tr = lang === "tr";
  const actor = n.actor_name?.trim() || null;
  const title = n.title.trim();
  const url = absoluteAppLink(ctx.origin, n.link);
  const hello: Block = { kind: "p", text: MEMBER_TEXT[lang].hello(ctx.toName) };
  if (n.kind === "review_waiting") {
    const total = typeof n.payload["total"] === "number" ? n.payload["total"] : 1;
    const branches = Array.isArray(n.payload["branches"])
      ? (n.payload["branches"] as unknown[]).filter((b): b is string => typeof b === "string")
      : [];
    const from = branches.length ? listNames(branches, lang) : null;
    const subject = tr
      ? `${total} istek incelemenizi bekliyor`
      : total === 1
        ? "1 request is waiting for your review"
        : `${total} requests are waiting for your review`;
    const intro = tr
      ? from
        ? `${from} şubelerinden ${total} istek kararınızı bekliyor.`
        : `${total} istek kararınızı bekliyor.`
      : `${total === 1 ? "1 request" : `${total} requests`}${from ? ` from ${from}` : ""} ${total === 1 ? "is" : "are"} waiting for your decision.`;
    return memberBuild(ctx, lang, type, {
      subject,
      preheader: intro,
      heading: tr ? "İncelemenizi bekleyenler" : "Waiting for your review",
      blocks: [
        hello,
        { kind: "p", text: intro },
        { kind: "button", label: tr ? "İncelenecekleri aç" : "Open To review", url },
      ],
    });
  }
  if (n.kind === "meeting_invited") {
    const startsAt = typeof n.payload["starts_at"] === "string" ? n.payload["starts_at"] : null;
    const when = startsAt ? londonDateTime(startsAt, lang) : null;
    const intro = tr
      ? actor
        ? `${actor} sizi bir toplantıya davet etti:`
        : "Bir toplantıya davet edildiniz:"
      : actor
        ? `${actor} invited you to a meeting:`
        : "You are invited to a meeting:";
    const blocks: Block[] = [
      hello,
      { kind: "p", text: intro },
      { kind: "strong", text: title || (tr ? "Toplantı" : "Meeting") },
    ];
    if (when) blocks.push({ kind: "p", text: `${tr ? "Ne zaman" : "When"}: ${when}` });
    if (n.place)
      blocks.push({ kind: "p", text: `${tr ? "Nerede" : "Where"}: ${meetingWhere(n.place, tr)}` });
    blocks.push({ kind: "button", label: tr ? "Toplantıyı aç" : "Open the meeting", url });
    return memberBuild(ctx, lang, type, {
      subject: `${tr ? "Toplantı daveti" : "Meeting invitation"}: ${subjectTitle(title || (tr ? "Toplantı" : "Meeting"))}`,
      preheader: intro,
      heading: tr ? "Toplantı daveti" : "You are invited to a meeting",
      blocks,
    });
  }
  if (n.kind === "task_note_mention") {
    const intro = tr
      ? `${actor ?? "Biri"} bu görevdeki bir notta sizden bahsetti:`
      : `${actor ?? "Someone"} mentioned you in a note on this task:`;
    const name = title || (tr ? "Görev" : "Task");
    return memberBuild(ctx, lang, type, {
      subject: `${tr ? "Sizden bahsedildi" : "You were mentioned"}: ${subjectTitle(name)}`,
      preheader: intro,
      heading: tr ? "Bir notta sizden bahsedildi" : "You were mentioned in a note",
      blocks: [
        hello,
        { kind: "p", text: intro },
        { kind: "strong", text: name },
        { kind: "button", label: tr ? "Notu aç" : "Open the note", url },
      ],
    });
  }
  // Contact us (20261227090100): the subject and branch only; the message itself stays in the app.
  if (n.kind === "contact_message_received" || n.kind === "contact_message_reply") {
    const branch = typeof n.payload["branch"] === "string" ? n.payload["branch"].trim() : "";
    const name = title || (tr ? "Mesaj" : "Message");
    const received = n.kind === "contact_message_received";
    const reply = received && n.payload["reply"] === true;
    const who = actor ?? (tr ? "Biri" : "Someone");
    const intro = received
      ? tr
        ? reply
          ? `${who}, ${branch || "şubenize"} gönderdiği mesaja yanıt yazdı:`
          : `${who}, ${branch ? `${branch} şubesine` : "şubenize"} bir mesaj gönderdi:`
        : reply
          ? `${who} replied to their message to ${branch || "your branch"}:`
          : `${who} sent a message to ${branch || "your branch"}:`
      : tr
        ? `${branch ? `${branch} ekibi` : "Şube ekibi"} mesajınızı yanıtladı:`
        : `The ${branch ? `${branch} ` : "branch "}team replied to your message:`;
    return memberBuild(ctx, lang, type, {
      subject: received
        ? `${tr ? (reply ? "Mesaja yanıt" : "Yeni mesaj") : reply ? "Reply to a message" : "New message"}: ${subjectTitle(name)}`
        : `${tr ? "Mesajınıza yanıt" : "Reply to your message"}: ${subjectTitle(name)}`,
      preheader: intro,
      heading: received
        ? tr
          ? "Şubenize bir mesaj var"
          : "A message for your branch"
        : tr
          ? "Mesajınız yanıtlandı"
          : "Your message has a reply",
      blocks: [
        hello,
        { kind: "p", text: intro },
        { kind: "strong", text: name },
        { kind: "button", label: tr ? "Mesajı aç" : "Open the message", url },
      ],
    });
  }
  // A reported message (20261228090000): who reported it and the branch only; the message stays in the app.
  if (n.kind === "message_reported") {
    const branch = typeof n.payload["branch"] === "string" ? n.payload["branch"].trim() : "";
    const who = actor ?? (tr ? "Bir üye" : "A member");
    const intro = tr
      ? `${who} bir mesajı şikâyet etti${branch ? ` (${branch})` : ""}. İncelemeniz için İstekler sayfasında bekliyor.`
      : `${who} reported a message${branch ? ` (${branch})` : ""}. It is waiting for your review in Requests.`;
    return memberBuild(ctx, lang, type, {
      subject: tr
        ? "Şikâyet edilen bir mesaj incelemenizi bekliyor"
        : "A reported message is waiting for your review",
      preheader: intro,
      heading: tr ? "Şikâyet edilen mesaj" : "Reported message",
      blocks: [
        hello,
        { kind: "p", text: intro },
        { kind: "button", label: tr ? "Şikâyeti aç" : "Open the report", url },
      ],
    });
  }
  if (n.kind === "task_assigned" || n.kind === "task_group_created") {
    const group = n.kind === "task_group_created";
    const intro = tr
      ? group
        ? `${actor ?? "Bir yönetici"} tüm üyeler için bir görev oluşturdu:`
        : actor
          ? `${actor} size bir görev atadı:`
          : "Size bir görev atandı:"
      : group
        ? `${actor ?? "Someone"} created a task for all members:`
        : actor
          ? `${actor} assigned you a task:`
          : "You have been assigned a task:";
    const name = title || (tr ? "Görev" : "Task");
    return memberBuild(ctx, lang, type, {
      subject: tr
        ? `${group ? "Tüm üyeler için yeni görev" : "Yeni görev"}: ${subjectTitle(name)}`
        : `${group ? "New task for all members" : "New task"}: ${subjectTitle(name)}`,
      preheader: intro,
      heading: tr ? "Size bir görev var" : "A task for you",
      blocks: [
        hello,
        { kind: "p", text: intro },
        { kind: "strong", text: name },
        { kind: "button", label: tr ? "Görevi aç" : "Open the task", url },
      ],
    });
  }
  const sentence = noticeSentence(n, lang);
  if (sentence) {
    // Volunteers get these at once instead of in a daily summary (20261229090000): meeting changes and cancellations,
    // decisions on their requests, their role or Core team. The sentence is the one the app shows in the bell.
    // Volunteers' tasks (20261230090000): someone took or joined it, new notes on it.
    const meeting = n.kind === "meeting_changed" || n.kind === "meeting_cancelled";
    const task = n.kind === "task_joined" || n.kind === "task_note_added";
    const name = subjectTitle(title || (tr ? "Güncelleme" : "Update"));
    const subject =
      n.kind === "task_note_added"
        ? `${tr ? "Yeni not" : "New note"}: ${name}`
        : n.kind === "task_joined"
          ? n.payload["action"] === "take"
            ? `${tr ? "Görev alındı" : "Task taken"}: ${name}`
            : `${tr ? "Görevinize katılan var" : "Someone joined your task"}: ${name}`
          : n.kind === "meeting_changed"
            ? `${tr ? "Toplantı değişti" : "Meeting changed"}: ${name}`
            : n.kind === "meeting_cancelled"
              ? `${tr ? "Toplantı iptal edildi" : "Meeting cancelled"}: ${name}`
              : n.kind === "role_changed"
                ? tr
                  ? "Rolünüz değişti"
                  : "Your role has changed"
                : n.kind === "core_team_changed"
                  ? tr
                    ? "Çekirdek ekip üyeliğiniz"
                    : "Your Core team membership"
                  : n.kind.startsWith("volunteer_application_")
                    ? tr
                      ? "Gönüllülük başvurunuz"
                      : "Your volunteer application"
                    : title
                      ? `${tr ? "İsteğinize karar verildi" : "Decision on your request"}: ${name}`
                      : tr
                        ? "İsteğinize karar verildi"
                        : "Decision on your request";
    return memberBuild(ctx, lang, type, {
      subject,
      preheader: sentence,
      heading: meeting
        ? tr
          ? "Toplantı güncellemesi"
          : "Meeting update"
        : task
          ? tr
            ? "Görevinizde yenilik var"
            : "News on your task"
          : tr
            ? "Size bir güncelleme"
            : "An update for you",
      blocks: [
        hello,
        { kind: "p", text: sentence },
        {
          kind: "button",
          label: meeting
            ? tr
              ? "Toplantıyı aç"
              : "Open the meeting"
            : task
              ? tr
                ? "Görevi aç"
                : "Open the task"
              : tr
                ? "Uygulamada aç"
                : "Open in the hub",
          url,
        },
      ],
    });
  }
  throw new Error("Email context missing");
}

/** Kinds a notice email renders from the app's own sentence (notifications.kinds.* in the locale files). */
const SENTENCE_KINDS = new Set([
  "task_joined",
  "task_note_added",
  "meeting_changed",
  "meeting_cancelled",
  "task_request_accepted",
  "task_request_declined",
  "meeting_request_approved",
  "meeting_request_declined",
  "volunteer_application_approved",
  "volunteer_application_declined",
  "media_upload_approved",
  "media_upload_declined",
  "media_download_approved",
  "media_download_declined",
  "role_changed",
  "core_team_changed",
]);

/** The bell's sentence for a notice (as notificationText in the app), or null for kinds rendered elsewhere. */
export function noticeSentence(n: EmailNotice, lang: Lang): string | null {
  if (!SENTENCE_KINDS.has(n.kind)) return null;
  const locale = lang === "tr" ? trLocale : enLocale;
  const kinds = locale.notifications.kinds as Record<string, string>;
  const roles = locale.common.roles as Record<string, string>;
  const p = n.payload;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const count =
    typeof p["count"] === "number" ? p["count"] : typeof p["added"] === "number" ? p["added"] : 1;
  let key: string = n.kind;
  if (n.kind === "core_team_changed") key = p["core"] ? "core_team_added" : "core_team_removed";
  else if (n.kind === "volunteer_application_approved" && p["role"] === "trustee")
    key = "volunteer_application_approved_trustee";
  else if (
    n.kind === "meeting_changed" &&
    (p["change"] === "link_added" || p["change"] === "location_added")
  )
    key = `meeting_changed_${p["change"]}`;
  else if (n.kind === "task_joined" && p["action"] === "take") key = "task_joined_take";
  else if (n.kind === "task_note_added" && count > 1) key = "task_note_added_many";
  else if (n.kind === "media_upload_approved" || n.kind === "media_download_approved")
    key = `${n.kind}_${count === 1 ? "one" : "other"}`;
  const text = kinds[key];
  if (!text) return null;
  const startsAt = str(p["starts_at"]);
  const role = str(p["role"]) || "follower";
  const values: Record<string, string> = {
    actor: n.actor_name?.trim() || (lang === "tr" ? "Biri" : "Someone"),
    title: n.title.trim(),
    reason: str(p["reason"]),
    branch: str(p["branch"]) || n.title.trim(),
    role: roles[role] ?? role,
    when: (startsAt && londonDateTime(startsAt, lang)) || "",
    count: String(count),
  };
  return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => values[k] ?? "");
}

// ─── Daily summary (members) ─────────────────────────────────────────────────────────────────────────────────────

/** One line per kind: [singular, plural] in English ({n} is the count), one form in Turkish. */
const DIGEST_LINES: Record<string, { en: [string, string]; tr: string }> = {
  task_note_mention: {
    en: ["{n} mention of you in a note", "{n} mentions of you in notes"],
    tr: "Notlarda sizden {n} kez bahsedildi",
  },
  task_note_added: {
    en: ["{n} task with new notes", "{n} tasks with new notes"],
    tr: "Yeni not eklenen {n} görev",
  },
  task_status_changed: {
    en: [
      "{n} task you created was blocked or completed",
      "{n} tasks you created were blocked or completed",
    ],
    tr: "Oluşturduğunuz {n} görev engellendi veya tamamlandı",
  },
  meeting_changed: {
    en: ["{n} meeting changed", "{n} meetings changed"],
    tr: "{n} toplantı değişti",
  },
  meeting_cancelled: {
    en: ["{n} meeting cancelled", "{n} meetings cancelled"],
    tr: "{n} toplantı iptal edildi",
  },
  task_request_accepted: {
    en: ["{n} of your task requests was accepted", "{n} of your task requests were accepted"],
    tr: "{n} görev isteğiniz kabul edildi",
  },
  task_request_declined: {
    en: ["{n} of your task requests was declined", "{n} of your task requests were declined"],
    tr: "{n} görev isteğiniz reddedildi",
  },
  meeting_request_approved: {
    en: ["{n} of your meeting requests was approved", "{n} of your meeting requests were approved"],
    tr: "{n} toplantı isteğiniz onaylandı",
  },
  meeting_request_declined: {
    en: ["{n} of your meeting requests was declined", "{n} of your meeting requests were declined"],
    tr: "{n} toplantı isteğiniz reddedildi",
  },
  volunteer_application_approved: {
    en: ["{n} volunteer application approved", "{n} volunteer applications approved"],
    tr: "{n} gönüllü başvurusu onaylandı",
  },
  media_upload_approved: {
    en: ["{n} of your photo uploads was approved", "{n} of your photo uploads were approved"],
    tr: "{n} fotoğraf yükleme isteğiniz onaylandı",
  },
  media_download_approved: {
    en: [
      "{n} of your download requests was approved",
      "{n} of your download requests were approved",
    ],
    tr: "{n} indirme isteğiniz onaylandı",
  },
  media_download_declined: {
    en: [
      "{n} of your download requests was declined",
      "{n} of your download requests were declined",
    ],
    tr: "{n} indirme isteğiniz reddedildi",
  },
  media_photo_nudge: {
    en: ["{n} event to share photos from", "{n} events to share photos from"],
    tr: "Fotoğraf paylaşabileceğiniz {n} etkinlik",
  },
  media_upload_declined: {
    en: ["{n} of your photo uploads was declined", "{n} of your photo uploads were declined"],
    tr: "{n} fotoğraf yükleme isteğiniz reddedildi",
  },
  volunteer_application_declined: {
    en: ["{n} volunteer application declined", "{n} volunteer applications declined"],
    tr: "{n} gönüllü başvurusu reddedildi",
  },
  member_joined: {
    en: ["{n} person joined your branch", "{n} people joined your branch"],
    tr: "Şubenize {n} kişi katıldı",
  },
  role_changed: {
    en: ["{n} change to your role", "{n} changes to your role"],
    tr: "Rolünüzde {n} değişiklik",
  },
  core_team_changed: {
    en: ["{n} change to your Core team membership", "{n} changes to your Core team membership"],
    tr: "Çekirdek ekip üyeliğinizde {n} değişiklik",
  },
  task_joined: {
    en: ["{n} person took or joined your tasks", "{n} people took or joined your tasks"],
    tr: "{n} kişi görevlerinizi üstlendi veya görevlerinize katıldı",
  },
  // One per conversation with unread messages (the notice's count is not the number of messages).
  message_received: {
    en: ["{n} conversation with new messages", "{n} conversations with new messages"],
    tr: "Yeni mesaj olan {n} konuşma",
  },
};
const DIGEST_OTHER = {
  en: ["{n} other update", "{n} other updates"] as [string, string],
  tr: "{n} diğer güncelleme",
};

const DIGEST_TEXT = {
  en: {
    subject: (n: number) => `Your daily summary: ${n} ${n === 1 ? "update" : "updates"}`,
    heading: "Your daily summary",
    intro: (day: string | null) =>
      day
        ? `Here is what is new for you in the Dialogue Society Platform (summary of ${day}):`
        : "Here is what is new for you in the Dialogue Society Platform:",
    already: "These notices are already in the app, under the bell (new messages under Messages).",
    button: "Open my notifications",
    why: "You are receiving this email because daily summary emails are on in your Dialogue Society Platform notification settings.",
  },
  tr: {
    subject: (n: number) => `Günlük özetiniz: ${n} güncelleme`,
    heading: "Günlük özetiniz",
    intro: (day: string | null) =>
      day
        ? `Dialogue Society Platform'da sizin için yeni olanlar (${day} özeti):`
        : "Dialogue Society Platform'da sizin için yeni olanlar:",
    already:
      "Bu bildirimler uygulamada, zil simgesinin altında (yeni mesajlar Mesajlar bölümünde) zaten duruyor.",
    button: "Bildirimlerimi aç",
    why: "Bu e-postayı, Dialogue Society Platform bildirim ayarlarınızda günlük özet e-postaları açık olduğu için alıyorsunuz.",
  },
} as const;

function digestDay(value: unknown, lang: Lang): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return new Intl.DateTimeFormat(lang === "tr" ? "tr-TR" : "en-GB", {
    timeZone: "Europe/London",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(`${value}T12:00:00Z`));
}

/** The summary lines in a fixed order (known kinds first, then one line for anything else). */
export function digestLines(kinds: unknown, lang: Lang): string[] {
  const counts =
    kinds && typeof kinds === "object" && !Array.isArray(kinds)
      ? Object.entries(kinds as Record<string, unknown>).filter(
          (e): e is [string, number] => typeof e[1] === "number" && e[1] > 0,
        )
      : [];
  const line = (text: { en: [string, string]; tr: string }, n: number) =>
    (lang === "tr" ? text.tr : text.en[n === 1 ? 0 : 1]).replace("{n}", String(n));
  const lines = Object.keys(DIGEST_LINES)
    .map((kind) => [kind, counts.find(([k]) => k === kind)?.[1] ?? 0] as const)
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => line(DIGEST_LINES[kind]!, n));
  const other = counts.filter(([k]) => !(k in DIGEST_LINES)).reduce((sum, [, n]) => sum + n, 0);
  if (other > 0) lines.push(line(DIGEST_OTHER, other));
  return lines;
}

function dailyDigest(ctx: RenderContext): RenderedEmail {
  const payload = ctx.payload ?? {};
  const lang = langOf(ctx);
  const text = DIGEST_TEXT[lang];
  const lines = digestLines(payload["kinds"], lang);
  const count =
    typeof payload["count"] === "number" && payload["count"] > 0 ? payload["count"] : lines.length;
  // The database never queues an empty summary; a malformed row is retried, then fails.
  if (count < 1 || lines.length === 0) throw new Error("Email context missing");
  const intro = text.intro(digestDay(payload["day"], lang));
  // One "stop" link per notice type in this summary, then Profile > Notifications.
  const typeLinks = Object.entries(ctx.links?.typeUnsubscribe ?? {}).map(([type, url]) => ({
    label: MEMBER_TEXT[lang].stopType(noticeTypeLabel(type, lang)),
    url,
  }));
  return build({
    lang,
    subject: text.subject(count),
    preheader: lines.join(" · "),
    heading: text.heading,
    blocks: [
      { kind: "p", text: MEMBER_TEXT[lang].hello(ctx.toName) },
      { kind: "p", text: intro },
      ...lines.map((l): Block => ({ kind: "strong", text: `• ${l}` })),
      { kind: "note", text: text.already },
      { kind: "button", label: text.button, url: `${ctx.origin}/notifications` },
    ],
    footer: [text.why],
    footerLinks: [
      ...typeLinks,
      { label: MEMBER_TEXT[lang].settings, url: `${ctx.origin}/profile#notifications` },
    ],
  });
}

/** Renders one email. Throws when the context is incomplete (the sender then retries the row later). */
export function renderEmail(template: EmailTemplate, ctx: RenderContext): RenderedEmail {
  const now = ctx.now ?? new Date();
  switch (template) {
    case "guest_confirm":
      return guestConfirm(ctx);
    case "registration_confirmed":
      return registrationConfirmed(ctx, now);
    case "event_update":
      return eventUpdate(ctx, now);
    case "event_reminder":
      return eventReminder(ctx, now);
    case "event_thank_you":
      return eventThankYou(ctx);
    case "event_no_show":
      return eventNoShow(ctx);
    case "registration_cancelled":
      return registrationCancelled(ctx);
    case "event_cancelled":
      return eventCancelled(ctx);
    case "subscriber_confirm":
      return subscriberConfirm(ctx);
    case "event_announcement":
      return eventAnnouncement(ctx);
    case "event_announcement_test":
      return eventAnnouncement(ctx, true);
    case "task_reminder":
      return taskReminder(ctx);
    case "daily_digest":
      return dailyDigest(ctx);
    case "notice":
      return notice(ctx);
    case "meeting_guest_invite":
      return meetingGuestEmail(ctx, "REQUEST");
    case "meeting_guest_cancelled":
      return meetingGuestEmail(ctx, "CANCEL");
  }
}

// ─── Meeting guests (people from outside, no account; 20270115090000) ─────────────────────────────────────────────

/**
 * An invitation ("Updated: …" after a date, time or place change) or a cancellation for a meeting guest, with a
 * calendar file (UID = the guest, SEQUENCE from the database). English: guests have no language setting. The online
 * link is in the body only; the footer points to the attendee privacy notice.
 */
function meetingGuestEmail(ctx: RenderContext, method: "REQUEST" | "CANCEL"): RenderedEmail {
  const g = ctx.meetingGuest;
  if (!g) throw new Error("Email context missing");
  const title = g.title.trim() || "Meeting";
  const host = g.host?.trim() ? `Dialogue Society ${g.host.trim()}` : "The Dialogue Society";
  const when = londonDateTime(g.startsAt, "en");
  const end = new Date(g.endsAt);
  const endTime = Number.isFinite(end.getTime())
    ? new Intl.DateTimeFormat("en-GB", {
        timeZone: "Europe/London",
        hour: "2-digit",
        minute: "2-digit",
      }).format(end)
    : null;
  const where =
    g.locationType === "online"
      ? g.onlineUrl
        ? "Online (the link is below)"
        : "Online — the link will be shared before the meeting"
      : g.location?.trim() || "Location to be confirmed";
  const cancelled = method === "CANCEL";
  const subject = cancelled
    ? `Cancelled: ${subjectTitle(title)}`
    : g.updated
      ? `Updated: ${subjectTitle(title)}`
      : `Invitation: ${subjectTitle(title)}`;
  const intro = cancelled
    ? `${host} has cancelled this meeting:`
    : g.updated
      ? `The date, time or place of this meeting has changed:`
      : `${host} invites you to a meeting:`;
  const blocks: Block[] = [
    { kind: "p", text: g.name?.trim() ? `Hello ${g.name.trim()},` : "Hello," },
    { kind: "p", text: intro },
    { kind: "strong", text: title },
  ];
  if (when) blocks.push({ kind: "p", text: `When: ${when}${endTime ? ` to ${endTime}` : ""}` });
  if (!cancelled) {
    blocks.push({ kind: "p", text: `Where: ${where}` });
    if (g.onlineUrl) blocks.push({ kind: "button", label: "Join online", url: g.onlineUrl });
    blocks.push({
      kind: "note",
      text: "The attached calendar file adds the meeting to your calendar.",
    });
  } else {
    blocks.push({
      kind: "note",
      text: "The attached calendar file removes the meeting from your calendar.",
    });
  }
  const content = registrationIcs({
    method,
    registrationId: `meeting-guest-${g.guestId}`,
    event: {
      id: g.guestId,
      title,
      description: "",
      location: g.locationType === "online" ? "" : (g.location ?? ""),
      location_type: g.locationType,
      location_tba: g.locationType === "in_person" && !g.location?.trim(),
      all_day: false,
      start_at: g.startsAt,
      end_at: g.endsAt,
      start_date: null,
      end_date: null,
      ics_sequence: g.sequence,
      status: cancelled ? "cancelled" : "published",
    },
    sequence: g.sequence,
    organizer: ctx.from,
    attendee: { email: ctx.toEmail, name: g.name },
    url: ctx.origin,
    now: ctx.now,
  });
  return build(
    {
      lang: "en",
      subject,
      preheader: intro,
      heading: cancelled
        ? "Meeting cancelled"
        : g.updated
          ? "Meeting updated"
          : "You are invited to a meeting",
      blocks,
      footer: [
        "You are receiving this because you were added to this meeting as a guest.",
        EVENT_TEXT.en.org,
      ],
      footerLinks: [{ label: "How we use your details", url: `${ctx.origin}/privacy/attendees` }],
    },
    content
      ? [
          {
            name: cancelled ? "cancelled.ics" : "invite.ics",
            contentType: `text/calendar; charset=utf-8; method=${method}`,
            content,
          },
        ]
      : [],
  );
}

export const render = renderEmail;
