// The email sender (server only): claims queued email_outbox rows and sends them through Brevo, within the daily limit
// (claim_email_batch: email_daily_limit() = 280 a London day, leaving 20 of Brevo's 300 for Supabase Auth emails;
// transactional, then notice emails, reminders, announcements, and the daily summary last).
// * EMAIL_TRANSPORT=capture (the e2e app server, never production): emails are rendered and stored on the row
//   (payload.captured) instead of being sent.
// * Without BREVO_API_KEY / EMAIL_FROM nothing is claimed: the rows stay pending until the sender is configured.
// * Never throws and never logs addresses or content (only template names and error codes).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import {
  brevoConfig,
  parseSender,
  sendWithBrevo,
  type BrevoConfig,
  type SenderAddress,
} from "./brevo.server";
import {
  appOrigin,
  checkInQrUrl,
  emailLink,
  isNoticeEmailType,
  noticeUnsubscribeLinks,
} from "./links.server";
import {
  isEmailTemplate,
  renderEmail,
  type EmailEvent,
  type EmailPostEvent,
  type EmailRegistration,
  type RenderContext,
  type RenderedEmail,
} from "./templates";

type Admin = SupabaseClient<Database>;
type ClaimedRow = Database["public"]["Functions"]["claim_email_batch"]["Returns"][number];
/** Priorities (email_priority): 1 transactional, 2 notice emails, 3 reminders, 4 announcements, 5 daily summaries. */
export type EmailPriority = 1 | 2 | 3 | 4 | 5;
export type FlushOptions = {
  maxPriority?: EmailPriority;
  max?: number;
  origin?: string | null;
  /** About how long to keep claiming (default 20 s); rows not started by then go back for the next run. */
  timeBudgetMs?: number;
};
export type FlushResult = { sent: number; skipped: number; failed: number };

const TIME_BUDGET_MS = 20000;
const BATCH = 25;
/** Placeholder sender for capture mode when EMAIL_FROM is not set (nothing is sent in capture mode). */
const CAPTURE_FROM: SenderAddress = {
  email: "no-reply@dialoguesociety-hub.invalid",
  name: "Dialogue Society",
};

type Transport =
  | { kind: "capture"; from: SenderAddress }
  | { kind: "brevo"; config: BrevoConfig; from: SenderAddress };

function transport(): Transport | null {
  if (process.env["EMAIL_TRANSPORT"]?.trim() === "capture")
    return { kind: "capture", from: parseSender(process.env["EMAIL_FROM"]) ?? CAPTURE_FROM };
  const config = brevoConfig();
  return config ? { kind: "brevo", config, from: config.from } : null;
}

/** Whether a flush can do anything (capture mode, or Brevo configured). */
export const emailSenderConfigured = () => transport() !== null;

type Prepared = { ok: true; ctx: RenderContext } | { ok: false; skip: string };

const EVENT_FIELDS =
  "id,title,description,location,location_type,location_tba,all_day,start_at,end_at,start_date,end_date,ics_sequence,status,branch_id";

function asRecord(value: Json | null | undefined): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function toEmailEvent(raw: Record<string, unknown>, branch: unknown, region: unknown): EmailEvent {
  const str = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string) : null);
  return {
    id: String(raw["id"]),
    title: str("title") ?? "",
    description: str("description") ?? "",
    location: str("location") ?? "",
    location_type: str("location_type") ?? "in_person",
    location_tba: raw["location_tba"] === true,
    all_day: raw["all_day"] === true,
    start_at: str("start_at"),
    end_at: str("end_at"),
    start_date: str("start_date"),
    end_date: str("end_date"),
    ics_sequence: typeof raw["ics_sequence"] === "number" ? raw["ics_sequence"] : 0,
    status: str("status") ?? "published",
    branch: typeof branch === "string" ? branch : null,
    region: typeof region === "string" ? region : null,
  };
}

/** An announced event with its branch name, or null when it no longer exists. */
async function announcementEvent(admin: Admin, id: string): Promise<EmailEvent | null> {
  const { data: event, error } = await admin
    .from("events")
    .select(EVENT_FIELDS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("context_unavailable");
  if (!event) return null;
  let branch: string | null = null;
  if (event.branch_id) {
    const b = await admin.from("branches").select("name").eq("id", event.branch_id).maybeSingle();
    branch = b.data?.name ?? null;
  }
  return toEmailEvent(event as unknown as Record<string, unknown>, branch, null);
}

type Language = "en" | "tr";
const asLanguage = (value: unknown): Language | null =>
  value === "tr" ? "tr" : value === "en" ? "en" : null;

/** A member's preferred language (English when unknown). */
async function memberLanguage(admin: Admin, userId: string | null): Promise<Language> {
  if (!userId) return "en";
  const { data } = await admin
    .from("profiles")
    .select("preferred_language")
    .eq("id", userId)
    .maybeSingle();
  return asLanguage(data?.preferred_language) ?? "en";
}

/** A guest's language: the one they registered in (English for older registrations). */
async function guestLanguage(admin: Admin, registrationId: string): Promise<Language> {
  const { data } = await admin
    .from("event_guests")
    .select("language")
    .eq("registration_id", registrationId)
    .maybeSingle();
  return asLanguage(data?.language) ?? "en";
}

/**
 * A subscriber's language: the one they subscribed in; else a member's with the same address; else their latest
 * guest registration's; else English.
 */
async function subscriberLanguage(admin: Admin, subscriberId: string): Promise<Language> {
  const { data } = await admin
    .from("subscribers")
    .select("language, email")
    .eq("id", subscriberId)
    .maybeSingle();
  const own = asLanguage(data?.language);
  if (own || !data?.email) return own ?? "en";
  const member = await admin
    .from("profiles")
    .select("preferred_language")
    .eq("email", data.email)
    .is("deleted_at", null)
    .maybeSingle();
  const fromMember = asLanguage(member.data?.preferred_language);
  if (fromMember) return fromMember;
  const guest = await admin
    .from("event_guests")
    .select("language")
    .eq("email", data.email)
    .not("language", "is", null)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return asLanguage(guest.data?.language) ?? "en";
}

/**
 * The thank-you and "Sorry we missed you" emails' links at send time: the branch's donate link (else the app's public
 * donate page), the landing gallery when the event has gallery photos, and up to three next public events.
 */
export async function postEventContext(
  admin: Admin,
  registrationId: string,
  origin: string,
): Promise<EmailPostEvent> {
  const { data, error } = await admin.rpc("email_post_event_context", {
    p_registration: registrationId,
  });
  if (error) throw new Error("context_unavailable");
  const context = asRecord(data);
  const donate = context["donate_url"];
  const next = Array.isArray(context["next_events"]) ? context["next_events"] : [];
  return {
    donateUrl:
      typeof donate === "string" && /^https:\/\/\S+$/.test(donate) ? donate : `${origin}/e/donate`,
    photosUrl: context["has_photos"] === true ? `${origin}/#landing-gallery-title` : null,
    feedbackUrl: await emailLink("feedback", registrationId, origin),
    nextEvents: next.flatMap((x) => {
      const e = asRecord(x as Json);
      return typeof e["id"] === "string" && typeof e["title"] === "string"
        ? [
            {
              id: e["id"],
              title: e["title"],
              start_at: typeof e["start_at"] === "string" ? e["start_at"] : null,
              start_date: typeof e["start_date"] === "string" ? e["start_date"] : null,
              all_day: e["all_day"] === true,
            },
          ]
        : [];
    }),
  };
}

async function prepare(
  admin: Admin,
  row: ClaimedRow,
  origin: string,
  from: SenderAddress,
): Promise<Prepared> {
  if (!isEmailTemplate(row.template)) return { ok: false, skip: "unknown_template" };
  const base: RenderContext = {
    origin,
    toEmail: row.to_email,
    toName: row.to_name,
    from,
    payload: asRecord(row.payload),
  };
  if (row.registration_id) {
    const { data, error } = await admin.rpc("email_event_context", {
      p_registration: row.registration_id,
    });
    if (error) throw new Error("context_unavailable");
    const context = asRecord(data);
    const reg = asRecord(context["registration"] as Json);
    const ev = asRecord(context["event"] as Json);
    if (!reg["id"] || !ev["id"]) return { ok: false, skip: "no_context" };
    const registration: EmailRegistration = {
      id: String(reg["id"]),
      status: String(reg["status"] ?? ""),
      places: typeof reg["places"] === "number" ? reg["places"] : 1,
      guest: reg["guest"] === true,
      waitlist_position:
        typeof reg["waitlist_position"] === "number" ? reg["waitlist_position"] : null,
      tickets: Array.isArray(reg["tickets"])
        ? reg["tickets"].flatMap((x) => {
            const line = asRecord(x as Json);
            return typeof line["name"] === "string" && typeof line["quantity"] === "number"
              ? [
                  {
                    name: line["name"],
                    quantity: line["quantity"],
                    price_pence:
                      typeof line["price_pence"] === "number" ? line["price_pence"] : null,
                  },
                ]
              : [];
          })
        : [],
    };
    const links: RenderContext["links"] = {};
    if (registration.guest && row.template === "guest_confirm")
      links.guestConfirm = await emailLink("guest-confirm", registration.id, origin);
    // "Can't make it?": the signed cancel link, for guests and members (no sign-in needed).
    links.cancel = await emailLink("guest-cancel", registration.id, origin);
    // The check-in QR code: confirmations and reminders (the template shows it only for a place at an in-person event).
    if (row.template === "registration_confirmed" || row.template === "event_reminder")
      links.checkInQr = await checkInQrUrl(registration.id, origin);
    // The online link: only in confirmations and reminders, only for someone who holds a place on a published
    // online event (the claim already skipped unconfirmed guests and inactive members).
    const onlineUrl =
      (row.template === "registration_confirmed" || row.template === "event_reminder") &&
      registration.status === "registered" &&
      ev["location_type"] === "online" &&
      ev["status"] === "published" &&
      !ev["deleted_at"] &&
      typeof ev["online_url"] === "string" &&
      /^https:\/\//.test(ev["online_url"])
        ? (ev["online_url"] as string)
        : null;
    const language = registration.guest
      ? await guestLanguage(admin, registration.id)
      : await memberLanguage(admin, row.user_id);
    const postEvent =
      row.template === "event_thank_you" || row.template === "event_no_show"
        ? await postEventContext(admin, registration.id, origin)
        : null;
    return {
      ok: true,
      ctx: {
        ...base,
        language,
        registration,
        onlineUrl,
        postEvent,
        // Per-attendee SEQUENCE: the event's counter plus this registration's cancel/re-register offset.
        event: (() => {
          const event = toEmailEvent(ev, context["branch"], context["region"]);
          const offset = typeof reg["ics_offset"] === "number" ? reg["ics_offset"] : 0;
          return { ...event, ics_sequence: event.ics_sequence + offset };
        })(),
        links,
      },
    };
  }
  if (row.template === "event_announcement_test") {
    // The manager's test send: the announcement as subscribers get it, to the manager only. Its "Unsubscribe" link
    // goes to their profile (they are not a subscriber of this send).
    if (!row.user_id || !row.event_id) return { ok: false, skip: "no_context" };
    const event = await announcementEvent(admin, row.event_id);
    if (!event) return { ok: false, skip: "event_closed" };
    return {
      ok: true,
      ctx: {
        ...base,
        language: await memberLanguage(admin, row.user_id),
        event,
        links: { unsubscribe: `${origin}/profile` },
      },
    };
  }
  if (row.subscriber_id) {
    const links: RenderContext["links"] = {};
    const language = await subscriberLanguage(admin, row.subscriber_id);
    if (row.template === "subscriber_confirm") {
      links.subscriberConfirm = await emailLink("subscriber-confirm", row.subscriber_id, origin);
      return { ok: true, ctx: { ...base, language, links } };
    }
    if (row.template !== "event_announcement" || !row.event_id)
      return { ok: false, skip: "unknown_template" };
    const event = await announcementEvent(admin, row.event_id);
    if (!event) return { ok: false, skip: "event_closed" };
    links.unsubscribe = await emailLink("subscriber-unsubscribe", row.subscriber_id, origin);
    links.unsubscribeOneClick = links.unsubscribe.replace(
      `${origin}/updates/unsubscribe?`,
      `${origin}/api/public/unsubscribe?`,
    );
    return {
      ok: true,
      ctx: {
        ...base,
        language,
        event,
        links,
      },
    };
  }
  if (
    row.template === "task_reminder" ||
    row.template === "daily_digest" ||
    row.template === "notice"
  )
    return prepareMemberNotice(admin, row, origin, base);
  if (row.template === "meeting_guest_invite" || row.template === "meeting_guest_cancelled")
    return prepareMeetingGuest(admin, row, base);
  return { ok: false, skip: "unknown_template" };
}

/**
 * A meeting guest's email (20270115090000): the invitation ("Updated" after a date, time or place change) is read at
 * send time from the guest and the meeting, and skipped when either is gone or the meeting was cancelled; the
 * cancellation carries its own copy of the details (the meeting may be deleted by then). The online link is included
 * for guests (they have no account to open the meeting page).
 */
async function prepareMeetingGuest(
  admin: Admin,
  row: ClaimedRow,
  base: RenderContext,
): Promise<Prepared> {
  const payload = base.payload ?? {};
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const guestId = str(payload["guest_id"]);
  if (!guestId) return { ok: false, skip: "no_context" };
  if (row.template === "meeting_guest_cancelled") {
    const startsAt = str(payload["starts_at"]),
      endsAt = str(payload["ends_at"]);
    if (!startsAt || !endsAt) return { ok: false, skip: "no_context" };
    return {
      ok: true,
      ctx: {
        ...base,
        language: "en",
        meetingGuest: {
          guestId,
          name: str(payload["name"]),
          updated: false,
          title: str(payload["title"]) ?? "",
          startsAt,
          endsAt,
          locationType: "in_person",
          location: null,
          onlineUrl: null,
          host: str(payload["branch"]) ?? str(payload["region"]),
          sequence: typeof payload["sequence"] === "number" ? payload["sequence"] : 1,
        },
      },
    };
  }
  const guest = await admin
    .from("meeting_guests")
    .select("id, meeting_id, name, email, invited_at, ics_sequence")
    .eq("id", guestId)
    .maybeSingle();
  if (guest.error) throw new Error("context_unavailable");
  if (!guest.data || !guest.data.email || !guest.data.invited_at)
    return { ok: false, skip: "no_longer_applies" };
  const meeting = await admin
    .from("meetings")
    .select(
      "title, starts_at, ends_at, location_type, location, online_url, status, deleted_at, scope, branch_id, region_id",
    )
    .eq("id", guest.data.meeting_id)
    .maybeSingle();
  if (meeting.error) throw new Error("context_unavailable");
  const m = meeting.data;
  if (!m || m.deleted_at || m.status === "cancelled") return { ok: false, skip: "event_closed" };
  const host =
    m.scope === "branch" && m.branch_id
      ? (await admin.from("branches").select("name").eq("id", m.branch_id).maybeSingle()).data?.name
      : m.scope === "region" && m.region_id
        ? (await admin.from("regions").select("name").eq("id", m.region_id).maybeSingle()).data
            ?.name
        : null;
  return {
    ok: true,
    ctx: {
      ...base,
      language: "en",
      meetingGuest: {
        guestId,
        name: guest.data.name,
        updated: payload["updated"] === true,
        title: m.title,
        startsAt: m.starts_at,
        endsAt: m.ends_at,
        locationType: m.location_type === "online" ? "online" : "in_person",
        location: m.location,
        onlineUrl:
          m.location_type === "online" && m.online_url && /^https:\/\//.test(m.online_url)
            ? m.online_url
            : null,
        host: host ?? null,
        sequence: guest.data.ics_sequence,
      },
    },
  };
}

/**
 * Member notice emails: the member's language and (for 'notice') the notice at send time (notice_email_context); a
 * notice that was read, removed or whose email was turned off since is skipped. Each email gets its type's signed
 * "stop these emails" link (the daily summary one per type in it).
 */
async function prepareMemberNotice(
  admin: Admin,
  row: ClaimedRow,
  origin: string,
  base: RenderContext,
): Promise<Prepared> {
  if (!row.user_id) return { ok: false, skip: "no_recipient" };
  const { data, error } = await admin.rpc("notice_email_context", { p_id: row.id });
  if (error) throw new Error("context_unavailable");
  const context = asRecord(data);
  if (!data || context["applies"] === false) return { ok: false, skip: "no_longer_applies" };
  const language = context["language"] === "tr" ? "tr" : "en";
  const ctx: RenderContext = { ...base, language };
  const links: NonNullable<RenderContext["links"]> = {};
  if (row.template === "daily_digest") {
    const types = Array.isArray(base.payload?.["types"])
      ? (base.payload["types"] as unknown[])
      : [];
    const typeLinks: Record<string, string> = {};
    for (const type of types)
      if (typeof type === "string" && isNoticeEmailType(type))
        typeLinks[type] = (await noticeUnsubscribeLinks(row.user_id, type, origin)).page;
    links.typeUnsubscribe = typeLinks;
    return { ok: true, ctx: { ...ctx, links } };
  }
  const type = row.template === "task_reminder" ? "task_reminder" : context["type"];
  if (typeof type !== "string" || !isNoticeEmailType(type))
    return { ok: false, skip: "unknown_template" };
  const unsubscribe = await noticeUnsubscribeLinks(row.user_id, type, origin);
  links.noticeUnsubscribe = unsubscribe.page;
  links.noticeUnsubscribeOneClick = unsubscribe.oneClick;
  if (row.template === "task_reminder") return { ok: true, ctx: { ...ctx, links } };
  const n = asRecord(context["notice"] as Json);
  if (!n["kind"]) return { ok: false, skip: "no_longer_applies" };
  const link = typeof n["link"] === "string" ? n["link"] : "/dashboard";
  const place = n["kind"] === "meeting_invited" ? await meetingPlace(admin, link) : null;
  return {
    ok: true,
    ctx: {
      ...ctx,
      payload: { ...(base.payload ?? {}), type },
      links,
      notice: {
        kind: String(n["kind"]),
        title: typeof n["title"] === "string" ? n["title"] : "",
        link,
        payload: asRecord(n["payload"] as Json),
        actor_name: typeof n["actor_name"] === "string" ? n["actor_name"] : null,
        place,
      },
    },
  };
}

/** The meeting's place at send time, for the invitation's "Where" line (whether a link is set, never the link). */
async function meetingPlace(admin: Admin, link: string) {
  const id = /^\/meetings\/([0-9a-f-]{36})(?:[/?#]|$)/i.exec(link)?.[1];
  if (!id) return null;
  const { data } = await admin
    .from("meetings")
    .select("location_type, location, online_url")
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  return {
    online: data.location_type === "online",
    location: data.location_type === "online" ? null : (data.location ?? null),
    link_set: data.location_type === "online" && !!data.online_url,
  };
}

async function finish(
  admin: Admin,
  id: string,
  result: "sent" | "skipped" | "retry",
  error?: string,
) {
  await admin.rpc("finish_email", {
    p_id: id,
    p_result: result,
    ...(error ? { p_error: error } : {}),
  });
}

function captured(rendered: RenderedEmail, to: string) {
  return {
    to,
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
    attachments: rendered.attachments.map((a) => ({ name: a.name, content: a.content })),
    list_unsubscribe: rendered.listUnsubscribe?.oneClick ?? rendered.listUnsubscribe?.url ?? null,
  };
}

/** Claims and sends queued emails (capture mode when EMAIL_TRANSPORT=capture; nothing when BREVO_API_KEY/EMAIL_FROM are
 * missing → rows stay pending). Never throws (logs no personal data). */
export async function flushOutbox(opts: FlushOptions = {}): Promise<FlushResult> {
  const counts: FlushResult = { sent: 0, skipped: 0, failed: 0 };
  try {
    const mode = transport();
    if (!mode) return counts;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as Admin;
    const origin = appOrigin(opts.origin);
    const deadline = Date.now() + (opts.timeBudgetMs ?? TIME_BUDGET_MS);
    let remaining = Math.max(1, Math.min(Math.trunc(opts.max ?? 20), 300));
    let stop = false;
    while (!stop && remaining > 0 && Date.now() < deadline) {
      const claim = await admin.rpc("claim_email_batch", {
        p_max: Math.min(remaining, BATCH),
        p_max_priority: opts.maxPriority ?? 5,
      });
      if (claim.error || !claim.data?.length) break;
      remaining -= claim.data.length;
      for (const row of claim.data) {
        // Out of time (or the sender is misconfigured): give the rest back for the next run.
        if (stop || Date.now() > deadline + 10000) {
          await finish(admin, row.id, "retry", stop ? "sender_unavailable" : "deferred");
          continue;
        }
        try {
          if (row.skip_reason || !row.to_email) {
            await finish(admin, row.id, "skipped", row.skip_reason ?? "no_recipient");
            counts.skipped++;
            continue;
          }
          const prepared = await prepare(admin, row, origin, mode.from);
          if (!prepared.ok) {
            await finish(admin, row.id, "skipped", prepared.skip);
            counts.skipped++;
            continue;
          }
          const rendered = renderEmail(
            row.template as Parameters<typeof renderEmail>[0],
            prepared.ctx,
          );
          if (mode.kind === "capture") {
            const { error } = await admin.rpc("capture_email", {
              p_id: row.id,
              p_rendered: captured(rendered, row.to_email) as unknown as Json,
            });
            if (error) throw new Error("capture_failed");
            counts.sent++;
            continue;
          }
          const sent = await sendWithBrevo(mode.config, {
            to: { email: row.to_email, name: row.to_name },
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
            attachments: rendered.attachments,
            listUnsubscribe: rendered.listUnsubscribe,
          });
          if (sent.result === "sent") {
            await finish(admin, row.id, "sent");
            counts.sent++;
          } else if (sent.result === "invalid") {
            await finish(admin, row.id, "skipped", sent.error);
            counts.skipped++;
          } else {
            await finish(admin, row.id, "retry", sent.error);
            counts.failed++;
            if (sent.fatal) stop = true;
            console.error(`[email] ${row.template} not sent (${sent.error})`);
          }
        } catch (e) {
          const code =
            e instanceof Error && /^[a-z_]+$/.test(e.message) ? e.message : "render_failed";
          console.error(`[email] ${row.template} failed (${code})`);
          counts.failed++;
          try {
            await finish(admin, row.id, "retry", code);
          } catch {
            /* the claim expires after 15 minutes */
          }
        }
      }
    }
  } catch {
    console.error("[email] outbox flush failed");
  }
  return counts;
}

/** The request's origin inside a server function, for links in emails (APP_URL wins in appOrigin). */
export async function requestOrigin(): Promise<string | null> {
  try {
    const { getRequest } = await import("@tanstack/react-start/server");
    const request = getRequest();
    return request?.url ? new URL(request.url).origin : null;
  } catch {
    return null;
  }
}
