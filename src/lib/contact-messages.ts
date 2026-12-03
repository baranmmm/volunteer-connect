import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { loadSupabase } from "@/lib/supabase-lazy";

// Contact us (20261227090100_contact_messages.sql): a signed-in person writes to one of their branches; the branch's
// active Branch Managers (none: the region's Regional Directors; none: the National Coordinators) answer in a simple
// thread. Every write goes through RPCs (privacy notice, limits and permissions checked there); RLS limits reads to
// the sender and those managers.
export const CONTACT_LIMITS = { subject: 120, body: 2000, perDay: 5 } as const;

export const contactPost = z.object({
  id: z.string().uuid(),
  body: z.string(),
  from_team: z.boolean(),
  mine: z.boolean(),
  created_at: z.string(),
  author_name: z.string().nullable(),
});
export type ContactPost = z.infer<typeof contactPost>;

export const contactMessage = z.object({
  id: z.string().uuid(),
  subject: z.string(),
  status: z.enum(["open", "resolved"]),
  /** Who is expected to write next: the branch team, or the sender (after a team reply). */
  waiting_on: z.enum(["team", "sender"]),
  branch_id: z.string().uuid(),
  branch: z.string().nullable(),
  created_at: z.string(),
  last_post_at: z.string(),
  resolved_at: z.string().nullable(),
  sender_id: z.string().uuid().nullable(),
  /** Null once the sender's account is deleted. */
  sender_name: z.string().nullable(),
  /** Managers only. */
  sender_email: z.string().nullable(),
  mine: z.boolean(),
  can_reply: z.boolean(),
  can_resolve: z.boolean(),
  can_delete: z.boolean(),
  post_count: z.number(),
  posts: z.array(contactPost).optional(),
});
export type ContactMessage = z.infer<typeof contactMessage>;

export const contactCounts = z.object({ review: z.number(), mine: z.number() });
export type ContactCounts = z.infer<typeof contactCounts>;

export type ContactInput = { branch_id: string; subject: string; body: string };
export type ContactErrors = Partial<Record<keyof ContactInput, string>>;

/** Field errors (i18n keys) before sending; the database checks the same rules. */
export function validateContact(input: ContactInput): ContactErrors {
  const errors: ContactErrors = {};
  if (!input.branch_id) errors.branch_id = "contact.errors.branch";
  const subject = input.subject.trim().length;
  if (subject < 1 || subject > CONTACT_LIMITS.subject) errors.subject = "contact.errors.subject";
  const body = input.body.trim().length;
  if (body < 1 || body > CONTACT_LIMITS.body) errors.body = "contact.errors.body";
  return errors;
}

/** A reply's error (i18n key), or null. */
export function validateReply(body: string): string | null {
  const length = body.trim().length;
  return length < 1 || length > CONTACT_LIMITS.body ? "contact.errors.body" : null;
}

async function rpc<T>(promise: PromiseLike<{ data: T; error: unknown }>) {
  const { data, error } = await promise;
  if (error) throw error;
  return data;
}

export const fetchMyContactMessages = async () =>
  z.array(contactMessage).parse(await rpc((await loadSupabase()).rpc("list_my_contact_messages")));
export const fetchContactMessagesToReview = async (filter: "open" | "resolved") =>
  z
    .array(contactMessage)
    .parse(
      await rpc(
        (await loadSupabase()).rpc("list_contact_messages_to_review", { p_filter: filter }),
      ),
    );
/** One message with its thread, or null when it is gone or not the caller's to see. */
export const fetchContactMessage = async (id: string) =>
  contactMessage
    .nullable()
    .parse(await rpc((await loadSupabase()).rpc("get_contact_message", { p_id: id })));
export const fetchContactCounts = async () =>
  contactCounts.parse(await rpc((await loadSupabase()).rpc("get_contact_message_counts")));

export const submitContactMessage = async (input: ContactInput) =>
  rpc(
    (await loadSupabase()).rpc("submit_contact_message", {
      p: { branch_id: input.branch_id, subject: input.subject.trim(), body: input.body.trim() },
    }),
  );
export const replyContactMessage = async (id: string, body: string) =>
  rpc((await loadSupabase()).rpc("reply_contact_message", { p_id: id, p_body: body.trim() }));
export const setContactMessageStatus = async (id: string, status: "open" | "resolved") =>
  rpc((await loadSupabase()).rpc("set_contact_message_status", { p_id: id, p_status: status }));
export const deleteContactMessage = async (id: string) =>
  rpc((await loadSupabase()).rpc("delete_contact_message", { p_id: id }));

/** Query keys (every list, thread and count sits under "contact-messages", so one invalidation refreshes all). */
export const CONTACT_KEY = "contact-messages";

export function useMyContactMessages(userId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [CONTACT_KEY, "mine", userId],
    queryFn: fetchMyContactMessages,
    enabled: enabled && !!userId,
  });
}
export function useContactMessagesToReview(
  userId: string | undefined,
  filter: "open" | "resolved",
  enabled: boolean,
) {
  return useQuery({
    queryKey: [CONTACT_KEY, "review", userId, filter],
    queryFn: () => fetchContactMessagesToReview(filter),
    enabled: enabled && !!userId,
  });
}
export function useContactMessage(id: string | null | undefined) {
  return useQuery({
    queryKey: [CONTACT_KEY, "one", id],
    queryFn: () => fetchContactMessage(id!),
    enabled: !!id,
  });
}
/** Messages waiting for me as a branch team member ('review') and team answers waiting for me ('mine'). */
export function useContactCounts(userId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [CONTACT_KEY, "counts", userId],
    queryFn: fetchContactCounts,
    enabled: enabled && !!userId,
    staleTime: 15000,
    refetchInterval: 120000,
  });
}

/** Every Contact us list, thread and count, plus the menu counts they feed. */
export function useContactRefresh() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      [CONTACT_KEY, "notification-counts", "notifications"].map((key) =>
        qc.invalidateQueries({ queryKey: [key] }),
      ),
    );
}
