import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireMember } from "@/lib/require-member";
import {
  mapTicketTypeIds,
  ticketOptionsSchema,
  ticketSettingsSchema,
  ticketTypeInputSchema,
  type TicketTypeInput,
} from "./tickets";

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

/**
 * Saves the full list of ticket types (in order) and the "collect names" setting. `scope` "following" / "all" (a new
 * recurring event, or a series-wide edit) also writes the series' template and its upcoming occurrences, matching
 * types by name (mapTicketTypeIds) and without sales windows; `failed` counts the occurrences that refused the list
 * (for example a capacity below the places already booked there).
 */
export const saveTicketSettings = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(
    eventId.extend({
      collectNames: z.boolean(),
      types: z.array(ticketTypeInputSchema).max(20),
      scope: z.enum(["event", "following", "all"]).default("event"),
      /** The event the list was loaded from, when it differs from eventId (an edit of a series can return a new id). */
      loadedFrom: z.string().uuid().nullable().optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    const read = async (id: string) => {
      const result = await db.rpc("get_event_ticket_settings", { p_event: id });
      fail(result.error);
      return ticketSettingsSchema.parse(result.data).types.filter((x) => !x.archived);
    };
    const write = async (id: string, types: TicketTypeInput[]) => {
      const result = await db.rpc("set_event_ticket_settings", {
        p_event: id,
        p_collect_names: data.collectNames,
        p_types: types as never,
      });
      fail(result.error);
      return ticketSettingsSchema.parse(result.data);
    };
    const types: TicketTypeInput[] =
      data.scope === "event"
        ? data.types
        : data.types.map((x) => ({ ...x, sales_start: null, sales_end: null }));
    const loadedFrom = data.loadedFrom ?? data.eventId;
    // The list's ids belong to the event it was loaded from (read before any write: names may change).
    const source = await read(loadedFrom).catch(() => []);
    const listFor = async (id: string) =>
      id === loadedFrom ? types : mapTicketTypeIds(source, await read(id), types);
    const saved = await write(data.eventId, await listFor(data.eventId));
    if (data.scope === "event") return { ...saved, failed: 0 };
    let failed = 0;
    const { seriesTargets } = await import("./series-targets.server");
    for (const id of await seriesTargets(db, data.eventId, data.scope)) {
      try {
        await write(id, await listFor(id));
      } catch {
        failed++;
      }
    }
    return { ...saved, failed };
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

const ticketTypeLabelsSchema = z.array(
  z.object({
    id: z.string().uuid(),
    name: z.string(),
    event_id: z.string().uuid(),
    event_title: z.string(),
  }),
);
export type TicketTypeLabel = z.infer<typeof ticketTypeLabelsSchema>[number];

/** The event and type names behind a saved segment's ticket-type conditions (the mailing list's managers). */
export const getTicketTypeLabels = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ ids: z.array(z.string().uuid()).max(50) }))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_ticket_type_labels", { p_ids: data.ids });
    fail(result.error);
    return ticketTypeLabelsSchema.parse(result.data ?? []);
  });
