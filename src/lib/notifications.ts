import { z } from "zod";

// In-app notices. Texts are rendered from the kind and the stored title (i18n keys notifications.kinds.*), never from
// stored sentences.
export const NOTIFICATION_KINDS = [
  "task_assigned",
  "task_group_created",
  "task_status_changed",
  "task_reminder",
  "task_note_mention",
  "task_note_added",
  "task_request_received",
  "task_request_accepted",
  "task_request_declined",
  "meeting_invited",
  "meeting_changed",
  "meeting_cancelled",
  "meeting_request_received",
  "meeting_request_approved",
  "meeting_request_declined",
  "review_waiting",
  "daily_digest",
  "email_budget_warning",
  "volunteer_application_approved",
  "volunteer_application_declined",
  "media_upload_approved",
  "media_upload_declined",
  "media_download_approved",
  "media_download_declined",
  "media_photo_nudge",
  // Sign-up and roles chosen by the Branch Manager (20261223090000): someone joined the branch; a role was changed.
  "member_joined",
  "role_changed",
  // Core team (20261226090100): added to or removed from the branch's Core team (payload.core).
  "core_team_changed",
  // Take / Join (20261224090000): someone took or joined a task you created or are on.
  "task_joined",
  // Contact us (20261227090100): a message (or a sender's reply, payload.reply) for the branch team; a team reply.
  "contact_message_received",
  "contact_message_reply",
  // Messages (20261228090000): new messages in a conversation (one notice per conversation while unread, payload.count;
  // counted on the Messages icon, not the bell); a reported message for its reviewers.
  "message_received",
  "message_reported",
  // Registration forms (20261231090000): a Branch Manager shared an event's attendee list with you (in the app only).
  "attendee_list_shared",
] as const;

export const notification = z.object({
  id: z.string().uuid(),
  kind: z.string(),
  entity_type: z.enum([
    "task",
    "meeting",
    "task_request",
    "meeting_request",
    "review",
    "digest",
    "volunteer_application",
    "email_budget",
    "media_upload_request",
    // Media part 2 (20261217090000): download decisions and the post-event photo nudge.
    "media_download_request",
    "event",
    // member_joined and role_changed (20261223090000): the person.
    "user",
    "contact_message",
    "conversation",
    "message_report",
  ]),
  entity_id: z.string().uuid(),
  title: z.string(),
  link: z.string().startsWith("/"),
  payload: z.object({
    reason: z.string().optional(),
    /** volunteer_application_approved: the role the applicant was approved as (volunteer or trustee); role_changed:
     * the new role (and `previous`). */
    role: z.string().optional(),
    /** meeting_changed: what was added to an empty place ("link_added" | "location_added"). */
    change: z.string().optional(),
    /** core_team_changed: true when added to the branch's Core team, false when removed. */
    core: z.boolean().optional(),
    /** contact_message_received: true when the sender replied in an existing thread. */
    reply: z.boolean().optional(),
    /** task_joined: "take" (nobody was on the task) or "join". */
    action: z.string().optional(),
    status: z.string().optional(),
    previous: z.string().optional(),
    reminder: z.string().optional(),
    due_date: z.string().nullable().optional(),
    starts_at: z.string().optional(),
    /** Branch of the task or meeting (grouping: "4 tasks in Medway were completed"). */
    branch: z.string().optional(),
    note_id: z.string().optional(),
    /** review_waiting: what waits for the reviewer (updated in place). */
    total: z.number().optional(),
    work: z.number().optional(),
    event_requests: z.number().optional(),
    applications: z.number().optional(),
    branches: z.array(z.string()).optional(),
    /** daily_digest: how many notices of each kind it holds. */
    count: z.number().optional(),
    kinds: z.record(z.string(), z.number()).optional(),
    day: z.string().optional(),
    /** media_upload_approved: photos added and duplicates skipped. */
    added: z.number().optional(),
    skipped: z.number().optional(),
    /** email_budget_warning: emails sent today and the provider's daily limit. */
    sent: z.number().optional(),
    limit: z.number().optional(),
  }),
  created_at: z.string(),
  read_at: z.string().nullable(),
  actor_name: z.string().nullable(),
  /** Set on notices that came with a daily summary: the summary notice they belong to. */
  digest_id: z.string().uuid().nullable().optional(),
});
export type Notification = z.infer<typeof notification>;

export const notificationCounts = z.object({
  tasks: z.number(),
  requests: z.number(),
  meetings: z.number(),
  total: z.number(),
});
export type NotificationCounts = z.infer<typeof notificationCounts>;

/** The i18n key of a notice (unknown kinds fall back to a generic text). */
export function notificationKey(kind: string) {
  return (NOTIFICATION_KINDS as readonly string[]).includes(kind)
    ? `notifications.kinds.${kind}`
    : "notifications.kinds.other";
}

// ---------------------------------------------------------------------------------------------------------------
// Settings (Profile > Notifications). Direct assignments, mentions and requests waiting for review are always on and
// immediate ("locked"); the others can be turned off or delivered in the daily summary (08:00 London).

export const NOTIFICATION_TYPES = [
  "task_assigned",
  "mention",
  "review",
  "task_status",
  "task_note",
  "task_reminder",
  "meeting",
  "request_decided",
  /** The post-event "Share your photos" nudge (in the app and push on, email off by default). */
  "media",
  /** New messages (in the app and push on; email only in the daily summary, never the text). */
  "message",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
/**
 * How a type's email arrives: at once, in the daily summary, or both (meetings: invitations at once); "none": never
 * emailed to this person (volunteers get no daily summary, so the types that only had it have no email for them).
 */
export const NOTIFICATION_EMAIL_TIMINGS = ["immediate", "digest", "mixed", "none"] as const;
export type NotificationEmailTiming = (typeof NOTIFICATION_EMAIL_TIMINGS)[number];
export const notificationSetting = z.object({
  type: z.enum(NOTIFICATION_TYPES),
  /** In the app (always true for locked types). */
  enabled: z.boolean(),
  /** Email on/off (any type, locked ones included). */
  email: z.boolean(),
  /** Push notifications on/off (any type; on by default for assignments, @mentions, requests waiting and meetings). */
  push: z.boolean(),
  locked: z.boolean(),
  email_timing: z.enum(NOTIFICATION_EMAIL_TIMINGS),
});
export type NotificationSetting = z.infer<typeof notificationSetting>;
export const notificationSettings = z.object({
  task_reminder_emails: z.boolean(),
  /** Whether this person gets the daily summary email (every member role except a volunteer). */
  digest: z.boolean().optional().default(true),
  // A type the database added before this app version knows it (migrations run before the code) is left out instead
  // of breaking the whole settings screen.
  types: z.array(z.unknown()).transform((list) =>
    list.flatMap((item) => {
      const parsed = notificationSetting.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    }),
  ),
});
export type NotificationSettings = z.infer<typeof notificationSettings>;

/** What waits for the caller's decision (Requests badge, mobile More badge, dashboard "Waiting for you"). */
export const reviewWaiting = z.object({
  work: z.number(),
  event_requests: z.number(),
  applications: z.number(),
  total: z.number(),
  branches: z.array(z.string()),
});
export type ReviewWaiting = z.infer<typeof reviewWaiting>;
