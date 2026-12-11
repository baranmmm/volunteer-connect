// Mailing list (docs/mailing-list.md): a Branch Manager's contacts, tags and saved segments, the send to a segment,
// test sends and the members' "Keep me informed". Every check is in the database RPCs (mailing_branch()); these
// server functions only pass the caller's session through.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireMember } from "@/lib/require-member";
import type { Json } from "@/integrations/supabase/types";
import type {
  MailingContact,
  MailingContactDetail,
  MailingCount,
  MailingFilter,
  MailingSegment,
  MailingTag,
  SegmentSendResult,
} from "./mailing-list";

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ids = z.array(uuid).max(100);

export const mailingFilterSchema = z
  .object({
    tags_any: ids.optional(),
    tags_none: ids.optional(),
    sources: z.array(z.enum(["landing", "event_registration", "member_registration"])).optional(),
    joined_after: date.optional(),
    joined_before: date.optional(),
    attended_events: ids.optional(),
    registered_events: ids.optional(),
    min_attended: z.number().int().min(1).max(1000).optional(),
    attended_since: date.optional(),
    branches_any: ids.optional(),
    ticket_types: ids.optional(),
    answers: z
      .array(
        z.union([
          z
            .object({
              question_id: uuid,
              value: z.union([z.string().max(200), z.number(), z.boolean()]),
            })
            .strict(),
          z.object({ question_id: uuid, contains: z.string().trim().min(1).max(200) }).strict(),
        ]),
      )
      .max(10)
      .optional(),
  })
  .strict();

function fail(error: { message: string } | null): asserts error is null {
  if (error) throw new Error(error.message);
}

/** Contacts of the caller's branch (newest first), with a search and a segment filter; up to 5000 a page. */
export const listMailingContacts = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(
    z.object({
      search: z.string().max(200).default(""),
      filter: mailingFilterSchema.default({}),
      limit: z.number().int().min(1).max(5000).default(50),
      offset: z.number().int().min(0).default(0),
    }),
  )
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_mailing_contacts", {
      p_search: data.search,
      p_filter: data.filter as Json,
      p_limit: data.limit,
      p_offset: data.offset,
    });
    fail(result.error);
    return result.data as unknown as { total: number; contacts: MailingContact[] };
  });

export const getMailingContact = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ id: uuid }))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_mailing_contact", { p_id: data.id });
    fail(result.error);
    return result.data as unknown as MailingContactDetail;
  });

export const updateMailingContact = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ id: uuid, fullName: z.string().max(120) }))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("update_mailing_contact", {
      p_id: data.id,
      p_full_name: data.fullName,
    });
    fail(result.error);
    return result.data as unknown as MailingContact;
  });

/** Removes the contact from the caller's branch list (they keep their other branches). */
export const removeMailingContact = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ id: uuid }))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("remove_mailing_contact", { p_id: data.id });
    fail(result.error);
  });

export const listMailingTags = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .handler(async ({ context }) => {
    const result = await context.supabase.rpc("list_mailing_tags");
    fail(result.error);
    return (result.data ?? []) as unknown as MailingTag[];
  });

/** Creates (no id) or renames a tag. */
export const saveMailingTag = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ id: uuid.nullable(), name: z.string().max(200) }))
  .handler(async ({ data, context }) => {
    const result = data.id
      ? await context.supabase.rpc("rename_mailing_tag", { p_id: data.id, p_name: data.name })
      : await context.supabase.rpc("create_mailing_tag", { p_name: data.name });
    fail(result.error);
    return result.data as unknown as MailingTag;
  });

export const deleteMailingTag = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ id: uuid }))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("delete_mailing_tag", { p_id: data.id });
    fail(result.error);
  });

export const setMailingContactTag = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ contactId: uuid, tagId: uuid, on: z.boolean() }))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("set_mailing_contact_tag", {
      p_subscriber: data.contactId,
      p_tag: data.tagId,
      p_on: data.on,
    });
    fail(result.error);
  });

export const listMailingSegments = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .handler(async ({ context }) => {
    const result = await context.supabase.rpc("list_mailing_segments");
    fail(result.error);
    return (result.data ?? []) as unknown as MailingSegment[];
  });

export const saveMailingSegment = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(
    z.object({ id: uuid.nullable(), name: z.string().max(200), filter: mailingFilterSchema }),
  )
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("save_mailing_segment", {
      p_id: data.id,
      p_name: data.name,
      p_filter: data.filter as Json,
    });
    fail(result.error);
    return result.data as unknown as MailingSegment;
  });

export const deleteMailingSegment = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ id: uuid }))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("delete_mailing_segment", { p_id: data.id });
    fail(result.error);
  });

/** Contacts per branch: a Branch Manager their branch, a Regional Director their region, NCs every branch. */
export const getMailingCounts = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .handler(async ({ context }) => {
    const result = await context.supabase.rpc("get_mailing_counts");
    fail(result.error);
    return (result.data ?? []) as unknown as MailingCount[];
  });

/** Branches and public events (any branch, newest first) a segment can filter on; questions load per event. */
export const listMailingFilterOptions = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .handler(async ({ context }) => {
    const [branches, events] = await Promise.all([
      context.supabase.from("branches").select("id, name").is("deleted_at", null).order("name"),
      context.supabase
        .from("events")
        .select("id, title, start_at, start_date")
        .eq("audience", "public")
        .is("deleted_at", null)
        .order("start_at", { ascending: false, nullsFirst: false })
        .limit(300),
    ]);
    fail(branches.error);
    fail(events.error);
    return { branches: branches.data, events: events.data };
  });

const sendInput = z.object({
  eventId: uuid,
  segmentId: uuid.nullable(),
  filter: mailingFilterSchema.nullable(),
  dryRun: z.boolean(),
});
/**
 * A Branch Manager's announcement to a saved segment or the whole list: the dry run counts and estimates the days;
 * the send queues it (once per contact and event) and starts sending within the daily limit.
 */
export const announceToSegment = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(sendInput)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("announce_event_to_segment", {
      p_event: data.eventId,
      ...(data.segmentId ? { p_segment: data.segmentId } : {}),
      ...(data.filter && !data.segmentId ? { p_filter: data.filter as Json } : {}),
      p_dry_run: data.dryRun,
    });
    fail(result.error);
    if (!data.dryRun) {
      const { flushEventEmails } = await import("./event-emails.server");
      await flushEventEmails(4, 50);
    }
    return result.data as unknown as SegmentSendResult;
  });

/** Sends the event's announcement to the caller only, marked "[Test]" (at most 5 an hour). */
export const sendAnnouncementTest = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ eventId: uuid }))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("queue_announcement_test", { p_event: data.eventId });
    fail(result.error);
    const { flushEventEmails } = await import("./event-emails.server");
    // A test is transactional (priority 1, email_priority()): it goes out now.
    await flushEventEmails(1, 10);
  });

/** Whether the member gets event updates by email (the registration form's "Keep me informed" tick). */
export const getMyEventUpdates = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .handler(async ({ context }) => {
    const result = await context.supabase.rpc("get_my_event_updates");
    fail(result.error);
    const value = (result.data ?? {}) as { subscribed?: boolean; branches?: string[] };
    return { subscribed: value.subscribed === true, branches: value.branches ?? [] };
  });

/** The member ticked "Keep me informed" when registering: subscribes them (their branches, the event's branch). */
export const keepMeInformed = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ eventId: uuid }))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("keep_me_informed", { p_event: data.eventId });
    fail(result.error);
  });
