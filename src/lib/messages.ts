import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { loadSupabase } from "@/lib/supabase-lazy";
import { CONTACT_KEY } from "@/lib/contact-messages";

// Messages (20261228090000_messages.sql, docs/messages.md): direct and group conversations between members, and the
// person's Contact us threads in the same inbox. Every read and write goes through RPCs; RLS lets only the people in a
// conversation read it (managers included), and the database checks who may write to whom, blocks and limits.
export const MESSAGE_LIMITS = { body: 2000, note: 1000, people: 20 } as const;

export const MESSAGES_KEY = "messages";

const lastMessage = z.object({
  /** Null when the message was deleted. */
  preview: z.string().nullable(),
  deleted: z.boolean(),
  mine: z.boolean(),
  /** Null once the sender's account is deleted. */
  sender_name: z.string().nullable(),
  at: z.string(),
});

export const conversationMember = z.object({
  id: z.string().uuid().nullable(),
  /** Null once the account is deleted ("Deleted user"). */
  name: z.string().nullable(),
  role: z.string().nullable(),
  /** The caller has blocked this person. */
  blocked: z.boolean(),
});
export type ConversationMember = z.infer<typeof conversationMember>;

export const conversationItem = z.object({
  id: z.string().uuid(),
  kind: z.enum(["direct", "contact"]),
  is_group: z.boolean(),
  /** Contact us only: the subject, branch and state; `side` is "sender" (the follower) or "team". */
  subject: z.string().nullable(),
  branch: z.string().nullable(),
  branch_id: z.string().uuid().nullable(),
  status: z.enum(["open", "resolved"]).nullable(),
  waiting_on: z.enum(["team", "sender"]).nullable(),
  side: z.enum(["sender", "team"]).nullable(),
  can_add: z.boolean(),
  can_leave: z.boolean(),
  muted: z.boolean(),
  /** The other people (direct), or the sender (Contact us, team side). */
  members: z.array(conversationMember),
  last: lastMessage.nullable(),
  last_at: z.string(),
  unread: z.number(),
});
export type ConversationItem = z.infer<typeof conversationItem>;

export const message = z.object({
  id: z.string().uuid(),
  body: z.string().nullable(),
  deleted: z.boolean(),
  sender_id: z.string().uuid().nullable(),
  sender_name: z.string().nullable(),
  mine: z.boolean(),
  /** Contact us: written as the branch team. */
  from_team: z.boolean(),
  at: z.string(),
  can_delete: z.boolean(),
  can_report: z.boolean(),
});
export type Message = z.infer<typeof message>;

export const conversation = conversationItem.extend({
  messages: z.array(message),
  /** Contact us only. */
  sender_id: z.string().uuid().nullable().optional(),
  sender_name: z.string().nullable().optional(),
  sender_email: z.string().nullable().optional(),
  can_resolve: z.boolean().optional(),
  can_delete: z.boolean().optional(),
});
export type Conversation = z.infer<typeof conversation>;

export const messageCounts = z.object({ unread: z.number(), reports: z.number() });
export const messagePerson = z.object({
  id: z.string().uuid(),
  name: z.string(),
  role: z.string(),
});
export type MessagePerson = z.infer<typeof messagePerson>;

export const messageReport = z.object({
  id: z.string().uuid(),
  status: z.enum(["open", "resolved"]),
  note: z.string(),
  body: z.string(),
  sent_at: z.string(),
  created_at: z.string(),
  resolved_at: z.string().nullable(),
  branch: z.string().nullable(),
  reported_id: z.string().uuid().nullable(),
  reported_name: z.string().nullable(),
  /** Reviewers only. */
  reporter_name: z.string().nullable(),
  mine: z.boolean(),
  can_resolve: z.boolean(),
});
export type MessageReport = z.infer<typeof messageReport>;

/** The composer's error (i18n key), or null. */
export function validateMessage(body: string): string | null {
  const length = body.trim().length;
  return length < 1 || length > MESSAGE_LIMITS.body ? "messages.errors.body" : null;
}
export function validateNote(note: string): string | null {
  const length = note.trim().length;
  return length < 1 || length > MESSAGE_LIMITS.note ? "messages.errors.note" : null;
}

/** The name shown for a person: their name, or "Deleted user" (i18n key) once the account is gone. */
export const personName = (name: string | null | undefined, deleted: string) =>
  name?.trim() ? name : deleted;

/** A conversation's title: the Contact us subject, or the other people's names (deleted accounts as `deleted`). */
export function conversationTitle(c: ConversationItem, deleted: string, contactSender?: string) {
  if (c.kind === "contact") return c.subject ?? "";
  if (c.members.length === 0) return contactSender ?? deleted;
  return c.members.map((m) => personName(m.name, deleted)).join(", ");
}

async function rpc<T>(promise: PromiseLike<{ data: T; error: unknown }>) {
  const { data, error } = await promise;
  if (error) throw error;
  return data;
}
const client = () => loadSupabase();

export const fetchConversations = async (search: string) =>
  z
    .array(conversationItem)
    .parse(await rpc((await client()).rpc("list_conversations", { p_search: search })));
export const fetchConversation = async (id: string) =>
  conversation.nullable().parse(await rpc((await client()).rpc("get_conversation", { p_id: id })));
export const fetchMessageCounts = async () =>
  messageCounts.parse(await rpc((await client()).rpc("get_message_counts")));
export const fetchMessagePeople = async (search: string) =>
  z
    .array(messagePerson)
    .parse(await rpc((await client()).rpc("list_message_people", { p_search: search })));
export const fetchMessageReports = async (filter: "open" | "resolved") =>
  z
    .array(messageReport)
    .parse(await rpc((await client()).rpc("list_message_reports", { p_filter: filter })));
export const fetchMyMessageReports = async () =>
  z.array(messageReport).parse(await rpc((await client()).rpc("list_my_message_reports")));

export const startConversation = async (userIds: string[], body: string) =>
  rpc((await client()).rpc("start_conversation", { p: { user_ids: userIds, body: body.trim() } }));
export const sendMessage = async (id: string, body: string) =>
  rpc((await client()).rpc("send_message", { p_conversation: id, p_body: body.trim() }));
export const addConversationMembers = async (id: string, userIds: string[]) =>
  rpc((await client()).rpc("add_conversation_members", { p_id: id, p_user_ids: userIds }));
export const leaveConversation = async (id: string) =>
  rpc((await client()).rpc("leave_conversation", { p_id: id }));
export const hideConversation = async (id: string) =>
  rpc((await client()).rpc("hide_conversation", { p_id: id }));
export const deleteMessage = async (id: string) =>
  rpc((await client()).rpc("delete_message", { p_id: id }));
export const markConversationRead = async (id: string) =>
  rpc((await client()).rpc("mark_conversation_read", { p_id: id }));
export const setConversationMuted = async (id: string, muted: boolean) =>
  rpc((await client()).rpc("set_conversation_muted", { p_id: id, p_muted: muted }));
export const blockUser = async (id: string, block: boolean) =>
  rpc((await client()).rpc("block_user", { p_user: id, p_block: block }));
export const reportMessage = async (id: string, note: string) =>
  rpc((await client()).rpc("report_message", { p: { message_id: id, note: note.trim() } }));
export const setMessageReportStatus = async (id: string, status: "open" | "resolved") =>
  rpc((await client()).rpc("set_message_report_status", { p_id: id, p_status: status }));

/** Polling while a page is open: new messages show without a reload (no realtime channel). */
const LIVE = 15000;

export function useConversations(userId: string | undefined, search: string) {
  return useQuery({
    queryKey: [MESSAGES_KEY, "list", userId, search],
    queryFn: () => fetchConversations(search),
    enabled: !!userId,
    refetchInterval: LIVE,
  });
}
export function useConversation(id: string | undefined) {
  return useQuery({
    queryKey: [MESSAGES_KEY, "one", id],
    queryFn: () => fetchConversation(id!),
    enabled: !!id,
    refetchInterval: LIVE,
  });
}
/** The Messages icon's count (and open reports for Requests). */
export function useMessageCounts(userId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [MESSAGES_KEY, "counts", userId],
    queryFn: fetchMessageCounts,
    enabled: enabled && !!userId,
    staleTime: 15000,
    refetchInterval: 60000,
  });
}
export function useMessagePeople(search: string, enabled: boolean) {
  return useQuery({
    queryKey: [MESSAGES_KEY, "people", search],
    queryFn: () => fetchMessagePeople(search),
    enabled,
    staleTime: 60000,
  });
}
export function useMessageReports(
  userId: string | undefined,
  filter: "open" | "resolved",
  enabled: boolean,
) {
  return useQuery({
    queryKey: [MESSAGES_KEY, "reports", userId, filter],
    queryFn: () => fetchMessageReports(filter),
    enabled: enabled && !!userId,
  });
}
export function useMyMessageReports(userId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [MESSAGES_KEY, "my-reports", userId],
    queryFn: fetchMyMessageReports,
    enabled: enabled && !!userId,
  });
}

/** Every Messages list, conversation and count, the Contact us queries, and the menu counts they feed. */
export function useMessagesRefresh() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      [MESSAGES_KEY, CONTACT_KEY, "notification-counts", "notifications"].map((key) =>
        qc.invalidateQueries({ queryKey: [key] }),
      ),
    );
}
