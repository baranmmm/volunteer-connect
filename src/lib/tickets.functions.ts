import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireMember } from "@/lib/require-member";
import { ticketOptionsSchema, ticketSettingsSchema, ticketTypeInputSchema } from "./tickets";

// Ticket types: user-scoped RPCs; the database checks who may read or change them (20270106090000_ticket_types.sql).
const eventId = z.object({ eventId: z.string().uuid() });
const fail = (error: { message: string } | null) => {
  if (error) throw new Error(error.message);
};

/** The event's ticket types and "Collect each person's name", for its editors. */
export const getTicketSettings = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_event_ticket_settings", {
      p_event: data.eventId,
    });
    fail(result.error);
    return ticketSettingsSchema.parse(result.data);
  });

/** Saves the full list of ticket types (in order) and the "collect names" setting. */
export const saveTicketSettings = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(
    eventId.extend({
      collectNames: z.boolean(),
      types: z.array(ticketTypeInputSchema).max(20),
    }),
  )
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("set_event_ticket_settings", {
      p_event: data.eventId,
      p_collect_names: data.collectNames,
      p_types: data.types as never,
    });
    fail(result.error);
    return ticketSettingsSchema.parse(result.data);
  });

/** What the signed-in member may book (members-only types for volunteers and above). */
export const getTicketOptions = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_event_ticket_options", {
      p_event: data.eventId,
    });
    fail(result.error);
    return ticketOptionsSchema.parse(result.data);
  });
