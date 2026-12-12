import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireMember } from "@/lib/require-member";
import type { Attendee } from "./attendees";
import type { TicketLine } from "./tickets";

const eventId = z.object({ eventId: z.string().uuid() });

/** Members and guests of an event for its scope managers (National Coordinators: counts only, the RPC refuses). */
export const listAttendees = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_event_attendees", { p_event_id: data.eventId });
    if (result.error) throw new Error(result.error.message);
    return (result.data ?? []) as Attendee[];
  });

/** Check-in after the start: 'attended' or 'no_show', or 'registered' to undo it. */
export const setAttendeeCheckIn = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(
    z.object({
      registrationId: z.string().uuid(),
      status: z.enum(["attended", "no_show", "registered"]),
    }),
  )
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("mark_attendance", {
      p_registration_id: data.registrationId,
      p_status: data.status,
    });
    if (result.error) throw new Error(result.error.message);
  });

/**
 * Group check-in: how many of a booking's places arrived (default all), or which named people (`people`). 0 undoes
 * the check-in; the others can arrive later with the same QR code. The RPC checks the right and the window.
 */
export const checkInPlaces = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(
    z.object({
      registrationId: z.string().uuid(),
      places: z.number().int().min(0).max(10).optional(),
      people: z.array(z.string().uuid()).max(10).optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("check_in_places", {
      p_registration: data.registrationId,
      ...(data.places === undefined ? {} : { p_places: data.places }),
      ...(data.people ? { p_people: data.people } : {}),
    });
    if (result.error) throw new Error(result.error.message);
    return z
      .object({
        status: z.string(),
        places: z.number().int(),
        arrived_places: z.number().int().nullable(),
      })
      .parse(result.data);
  });

/** A named person of a booking, as the scan shows them. */
export type ScanPerson = { id: string; name: string; ticket: string | null; arrived: boolean };

/** What a QR scan on the attendees page found. */
export type ScanResult =
  | {
      result: "checked_in" | "already";
      name: string | null;
      places: number;
      checkedInAt: string | null;
      checkedInBy: string | null;
      tickets: TicketLine[];
      /** After a group check-in: how many of the places arrived. */
      arrived?: number;
    }
  | {
      /** A booking of several places: the scanner confirms how many arrived (or ticks the people). */
      result: "group";
      registrationId: string;
      name: string | null;
      places: number;
      arrived: number;
      tickets: TicketLine[];
      people: ScanPerson[];
    }
  | {
      result: "not_found";
      reason: "invalid" | "other_event" | "waitlisted" | "cancelled";
      name: string | null;
    };

/**
 * QR check-in: the scanned code is a signed registration id. The attendee list (read as the scanning user, so only
 * organisers and shared people get this far) must hold it, and mark_attendance checks the right to check in again.
 */
export const scanCheckIn = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ eventId: z.string().uuid(), code: z.string().max(500) }))
  .handler(async ({ data, context }): Promise<ScanResult> => {
    const { extractCheckInCode } = await import("@/lib/check-in-qr");
    const { verifyCheckInToken } = await import("@/lib/email/links.server");
    const { attendeeListSchema } = await import("@/lib/attendee-list");
    const list = await context.supabase.rpc("get_event_attendee_list", { p_event: data.eventId });
    if (list.error) throw new Error(list.error.message);
    const parsed = attendeeListSchema.parse(list.data);
    const id = await verifyCheckInToken(extractCheckInCode(data.code));
    if (!id) return { result: "not_found", reason: "invalid", name: null };
    const row = parsed.attendees.find((a) => a.registration_id === id);
    if (!row) return { result: "not_found", reason: "other_event", name: null };
    if (row.status === "waitlisted" || row.status === "cancelled")
      return { result: "not_found", reason: row.status, name: row.full_name };
    if (!parsed.check_in_open) throw new Error("Event has not started");
    const { arrivedOf } = await import("@/lib/attendee-list");
    const arrived = arrivedOf(row);
    if (row.status === "attended" && arrived >= row.places)
      return {
        result: "already",
        name: row.full_name,
        places: row.places,
        checkedInAt: row.checked_in_at,
        checkedInBy: row.checked_in_by_name,
        tickets: row.tickets,
      };
    // Several places: nothing is written yet; the scanner confirms how many arrived.
    if (row.places > 1)
      return {
        result: "group",
        registrationId: row.registration_id,
        name: row.full_name,
        places: row.places,
        arrived,
        tickets: row.tickets,
        people: row.people.map((p) => ({
          id: p.id,
          name: p.full_name,
          ticket: row.tickets.find((x) => x.ticket_type_id === p.ticket_type_id)?.name ?? null,
          arrived: !!p.arrived_at,
        })),
      };
    const marked = await context.supabase.rpc("mark_attendance", {
      p_registration_id: id,
      p_status: "attended",
    });
    if (marked.error) throw new Error(marked.error.message);
    return {
      result: "checked_in",
      name: row.full_name,
      places: row.places,
      checkedInAt: null,
      checkedInBy: null,
      tickets: row.tickets,
    };
  });

/** Organisers: the event's attendee email settings (reminders, the thank-you and the no-show email, each on or off). */
const emailSettingsSchema = z.object({
  reminders_enabled: z.boolean(),
  thank_you_email_enabled: z.boolean(),
  no_show_email_enabled: z.boolean(),
});
export type EventEmailSettings = z.infer<typeof emailSettingsSchema>;

export const getEventEmailSettings = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ eventId: z.string().uuid() }))
  .handler(async ({ data, context }): Promise<EventEmailSettings> => {
    const result = await context.supabase.rpc("get_event_email_settings", {
      p_event: data.eventId,
    });
    if (result.error) throw new Error(result.error.message);
    return emailSettingsSchema.parse(result.data);
  });

export const setEventEmailSettings = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(
    z.object({ eventId: z.string().uuid(), settings: emailSettingsSchema.partial().strict() }),
  )
  .handler(async ({ data, context }): Promise<EventEmailSettings> => {
    const result = await context.supabase.rpc("set_event_email_settings", {
      p_event: data.eventId,
      p_settings: data.settings,
    });
    if (result.error) throw new Error(result.error.message);
    return emailSettingsSchema.parse(result.data);
  });

export type AnnounceTarget = "branch" | "region" | "all";
/**
 * The announcement targets this manager may use: BM their branch's mailing list (`mailing`: the whole list or a saved
 * segment); RD their region or a branch in it; NC any.
 */
export const announceOptions = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .handler(async ({ context }) => {
    const roles = await context.supabase
      .from("user_roles")
      .select("role, region_id")
      .eq("user_id", context.userId);
    if (roles.error) throw new Error(roles.error.message);
    const nc = roles.data.some((r) => r.role === "national_coordinator");
    const directorRegion =
      roles.data.find((r) => r.role === "regional_director")?.region_id ?? null;
    let regions = context.supabase
      .from("regions")
      .select("id, name")
      .is("deleted_at", null)
      .order("name");
    let branches = context.supabase
      .from("branches")
      .select("id, name, region_id")
      .is("deleted_at", null)
      .order("name");
    if (!nc) {
      if (directorRegion) {
        regions = regions.eq("id", directorRegion);
        branches = branches.eq("region_id", directorRegion);
      } else {
        const profile = await context.supabase
          .from("profiles")
          .select("branch_id")
          .eq("id", context.userId)
          .single();
        if (profile.error) throw new Error(profile.error.message);
        if (!roles.data.some((r) => r.role === "branch_manager") || !profile.data.branch_id)
          return { all: false, regions: [], branches: [], mailing: false };
        const own = await branches.eq("id", profile.data.branch_id);
        if (own.error) throw new Error(own.error.message);
        // Branch Managers send to their branch's mailing list: the whole list or a saved segment.
        return { all: false, regions: [], branches: own.data, mailing: true };
      }
    }
    const [r, b] = await Promise.all([regions, branches]);
    if (r.error) throw new Error(r.error.message);
    if (b.error) throw new Error(b.error.message);
    return { all: nc, regions: r.data, branches: b.data, mailing: false };
  });

const announceInput = z.object({
  eventId: z.string().uuid(),
  target: z.enum(["branch", "region", "all"]),
  branchId: z.string().uuid().nullable(),
  regionId: z.string().uuid().nullable(),
  dryRun: z.boolean(),
});
/** "Announce to subscribers": a dry run counts the recipients; otherwise queues and starts sending (daily limit). */
export const announceEvent = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(announceInput)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("announce_event", {
      p_event: data.eventId,
      p_target: data.target,
      ...(data.target === "branch" && data.branchId ? { p_branch: data.branchId } : {}),
      ...(data.target === "region" && data.regionId ? { p_region: data.regionId } : {}),
      p_dry_run: data.dryRun,
    });
    if (result.error) throw new Error(result.error.message);
    if (!data.dryRun) {
      const { flushEventEmails } = await import("./event-emails.server");
      await flushEventEmails(4, 50);
    }
    return Number(result.data ?? 0);
  });

export const listAnnouncements = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_event_announcements", { p_event: data.eventId });
    if (result.error) throw new Error(result.error.message);
    return result.data ?? [];
  });

/**
 * A walk-in: someone who came without booking, added once check-in opens and checked in at once (add_walk_in checks the
 * right and the window). With ticket types the tickets give the places. "Keep me informed" sends the usual
 * confirmation email (an email is needed).
 */
export const addWalkIn = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(
    z.object({
      eventId: z.string().uuid(),
      name: z.string().trim().min(1).max(120),
      email: z.string().trim().max(254).optional(),
      phone: z.string().trim().max(40).optional(),
      places: z.number().int().min(1).max(10).optional(),
      tickets: z.record(z.string().uuid(), z.number().int().min(0).max(10)).optional(),
      keepInformed: z.boolean(),
      keepInformedBranchId: z.string().uuid().optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("add_walk_in", {
      p_event: data.eventId,
      p_name: data.name,
      ...(data.email ? { p_email: data.email } : {}),
      ...(data.phone ? { p_phone: data.phone } : {}),
      ...(data.places ? { p_places: data.places } : {}),
      ...(data.tickets ? { p_tickets: data.tickets } : {}),
      p_keep_informed: data.keepInformed,
      ...(data.keepInformed && data.keepInformedBranchId
        ? { p_keep_informed_branch: data.keepInformedBranchId }
        : {}),
    });
    if (result.error) throw new Error(result.error.message);
    // "Keep me informed": the confirmation email goes out now, not at the next scheduled run.
    if (data.keepInformed) {
      const { flushEventEmails } = await import("./event-emails.server");
      await flushEventEmails(1, 10);
    }
    return z
      .object({ registration_id: z.string().uuid(), places: z.number().int() })
      .parse(result.data);
  });

/** Removes a walk-in added by mistake (walk-ins only; the same people who may add them). */
export const removeWalkIn = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ registrationId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("remove_walk_in", {
      p_registration: data.registrationId,
    });
    if (result.error) throw new Error(result.error.message);
  });

/** Branch names for a national event's "Keep me informed" choice. */
export const listBranchNames = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .handler(async ({ context }) => {
    const result = await context.supabase
      .from("branches")
      .select("id, name")
      .is("deleted_at", null)
      .order("name");
    if (result.error) throw new Error(result.error.message);
    return result.data;
  });
