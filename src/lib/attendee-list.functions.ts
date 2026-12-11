import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireMember } from "@/lib/require-member";
import {
  attendeeListSchema,
  candidateSchema,
  shareHistorySchema,
  shareSchema,
} from "./attendee-list";

// The attendees page and its sharing. Every call is a user-scoped RPC; the database decides who may read the list
// (organisers and shared people), share it (a branch event's Branch Managers) or see the share history (organisers).
const eventId = z.object({ eventId: z.string().uuid() });
const fail = (error: { message: string } | null) => {
  if (error) throw new Error(error.message);
};

export const getAttendeeList = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_event_attendee_list", { p_event: data.eventId });
    fail(result.error);
    const parsed = attendeeListSchema.parse(result.data);
    // Answers travel as JSON text: the shapes are checked by the database, and the page reads them with answerText.
    return {
      ...parsed,
      attendees: parsed.attendees.map((a) => ({
        ...a,
        answers: a.answers as Record<string, never>,
      })),
    };
  });

export const listAttendeeShares = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("list_attendee_shares", { p_event: data.eventId });
    fail(result.error);
    return z.array(shareSchema).parse(result.data ?? []);
  });

export const listShareCandidates = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId.extend({ search: z.string().max(100) }))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("list_attendee_share_candidates", {
      p_event: data.eventId,
      p_search: data.search,
    });
    fail(result.error);
    return z.array(candidateSchema).parse(result.data ?? []);
  });

export const shareAttendeeList = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId.extend({ userId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("share_attendee_list", {
      p_event: data.eventId,
      p_user: data.userId,
    });
    fail(result.error);
    return z.array(shareSchema).parse(result.data ?? []);
  });

export const unshareAttendeeList = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId.extend({ userId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("unshare_attendee_list", {
      p_event: data.eventId,
      p_user: data.userId,
    });
    fail(result.error);
    return z.array(shareSchema).parse(result.data ?? []);
  });

export const listAttendeeShareHistory = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("list_attendee_share_history", {
      p_event: data.eventId,
    });
    fail(result.error);
    return z.array(shareHistorySchema).parse(result.data ?? []);
  });
