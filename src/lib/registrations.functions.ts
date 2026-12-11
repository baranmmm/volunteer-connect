import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { answersSchema } from "@/lib/event-questions";
import { peopleInputSchema, ticketChoiceSchema } from "@/lib/tickets";
import { requireMember } from "@/lib/require-member";
import {
  registrationResult,
  registrationSummary,
  type ManagerRegistration,
  type MyRegistration,
} from "./registrations";

// Every write is a SECURITY DEFINER RPC (no client write grants on event_registrations); RLS scopes the reads.
const eventId = z.object({ eventId: z.string().uuid() });
const fail = (error: { message: string } | null) => {
  if (error) throw new Error(error.message);
};
/** Sends the confirmation / cancellation email the RPC queued (public events). Never fails the user's action. */
async function sendQueuedEmails() {
  try {
    const { flushOutbox, requestOrigin } = await import("@/lib/email/outbox.server");
    await flushOutbox({ maxPriority: 1, origin: await requestOrigin() });
  } catch {
    /* rows stay queued for the scheduled sender */
  }
}

export const getRegistrationSummary = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_event_registration_summary", {
      p_event_id: data.eventId,
    });
    fail(result.error);
    return registrationSummary.parse(result.data);
  });
export const registerForEvent = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(
    eventId.extend({
      showName: z.boolean().optional(),
      // Answers to the event's questions ({question id: value}); the database checks them.
      answers: answersSchema.optional(),
      // Ticket types ({type id: quantity}) and named people, when the event has them; the database checks both.
      tickets: ticketChoiceSchema.optional(),
      people: peopleInputSchema.optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    // Without showName the database default applies: names are shown unless the volunteer hides them.
    const result = await context.supabase.rpc("register_for_event", {
      p_event_id: data.eventId,
      ...(data.showName === undefined ? {} : { p_show_name: data.showName }),
      ...(data.answers ? { p_answers: data.answers as never } : {}),
      ...(data.tickets ? { p_tickets: data.tickets as never } : {}),
      ...(data.people ? { p_people: data.people as never } : {}),
    });
    fail(result.error);
    await sendQueuedEmails();
    return registrationResult.parse(result.data);
  });
export const cancelRegistration = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("cancel_registration", { p_event_id: data.eventId });
    fail(result.error);
    // Also a promoted waitlisted attendee's email.
    await sendQueuedEmails();
    return registrationResult.parse(result.data);
  });
export const setRegistrationShowName = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId.extend({ showName: z.boolean() }))
  .handler(async ({ data, context }) => {
    fail(
      (
        await context.supabase.rpc("set_registration_show_name", {
          p_event_id: data.eventId,
          p_show_name: data.showName,
        })
      ).error,
    );
  });
/** Managers only (the RPC checks can_manage_event_scope). */
export const listRegistrations = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_event_registrations", {
      p_event_id: data.eventId,
    });
    fail(result.error);
    return (result.data ?? []) as ManagerRegistration[];
  });
export const markAttendance = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(
    z.object({ registrationId: z.string().uuid(), status: z.enum(["attended", "no_show"]) }),
  )
  .handler(async ({ data, context }) => {
    fail(
      (
        await context.supabase.rpc("mark_attendance", {
          p_registration_id: data.registrationId,
          p_status: data.status,
        })
      ).error,
    );
  });
/**
 * The member's own check-in QR code for an event: only while they hold a place (registered or checked in). The
 * registration comes from the user-scoped summary, so nobody gets a code for someone else's registration.
 */
export const getMyCheckInCode = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_event_registration_summary", {
      p_event_id: data.eventId,
    });
    fail(result.error);
    const s = registrationSummary.parse(result.data);
    if (!s.my_registration_id || (s.my_status !== "registered" && s.my_status !== "attended"))
      return null;
    const { checkInToken } = await import("@/lib/email/links.server");
    return { code: await checkInToken(s.my_registration_id), status: s.my_status };
  });
export const myRegistrations = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .handler(async ({ context }) => {
    const result = await context.supabase.rpc("get_my_registrations");
    fail(result.error);
    return (result.data ?? []) as MyRegistration[];
  });
export const dismissRegistrationNotice = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ registrationId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    fail(
      (
        await context.supabase.rpc("dismiss_registration_notice", {
          p_registration_id: data.registrationId,
        })
      ).error,
    );
  });
