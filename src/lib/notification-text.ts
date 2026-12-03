import type { TFunction } from "i18next";
import { currentLang, formatDate, type Lang } from "@/lib/i18n";
import { notificationKey, type Notification } from "@/lib/notifications";
import type { NoticeEntry } from "@/lib/notification-groups";

/** "Medway", "Medway and Brighton", "Medway, Brighton and Hastings" (Turkish: "… ve …"). */
export function branchList(names: string[], lang: Lang = currentLang()) {
  return new Intl.ListFormat(lang === "tr" ? "tr" : "en-GB", {
    style: "long",
    type: "conjunction",
  }).format(names);
}

/** The text of a notice (texts come from the kind and stored fields, never stored sentences). */
export function notificationText(n: Notification, t: TFunction, lang: Lang = currentLang()) {
  const p = n.payload;
  if (n.kind === "review_waiting") {
    const branches = p.branches ?? [];
    const key =
      branches.length === 0
        ? "notifications.kinds.review_waiting"
        : branches.length === 1
          ? "notifications.kinds.review_waiting_branch"
          : "notifications.kinds.review_waiting_branches";
    return t(key, { count: p.total ?? 0, branches: branchList(branches, lang) });
  }
  if (n.kind === "role_changed")
    return t("notifications.kinds.role_changed", {
      role: t(`common.roles.${p.role ?? "follower"}`, { defaultValue: p.role ?? "" }),
      branch: p.branch ?? n.title,
    });
  if (n.kind === "core_team_changed")
    return t(
      p.core ? "notifications.kinds.core_team_added" : "notifications.kinds.core_team_removed",
      { branch: p.branch ?? n.title },
    );
  if (n.kind === "email_budget_warning")
    return t("notifications.kinds.email_budget_warning", {
      sent: p.sent ?? 0,
      limit: p.limit ?? 300,
    });
  if (n.kind === "daily_digest")
    return t("notifications.kinds.daily_digest", { count: p.count ?? 0 });
  if (n.kind === "media_upload_approved")
    return t("notifications.kinds.media_upload_approved", {
      actor: n.actor_name || t("notifications.someone"),
      title: n.title,
      count: p.added ?? 0,
    });
  if (n.kind === "media_download_approved")
    return t("notifications.kinds.media_download_approved", {
      actor: n.actor_name || t("notifications.someone"),
      count: p.count ?? 1,
    });
  // A meeting's place set where there was none (20261227090000): "Meeting link added" / "Location added".
  if (n.kind === "meeting_changed" && (p.change === "link_added" || p.change === "location_added"))
    return t(`notifications.kinds.meeting_changed_${p.change}`, {
      actor: n.actor_name || t("notifications.someone"),
      title: n.title,
    });
  // Messages (20261228090000): one notice per conversation, counting new messages (never their text).
  if (n.kind === "message_received")
    return t("notifications.kinds.message_received", {
      actor: n.actor_name || t("messages.deletedUser"),
      count: p.count ?? 1,
    });
  // Several notes on one task while unread: one updating notice.
  if (n.kind === "task_note_added" && (p.count ?? 1) > 1)
    return t("notifications.kinds.task_note_added_many", { count: p.count, title: n.title });
  const key =
    n.kind === "contact_message_received" && p.reply
      ? "notifications.kinds.contact_message_received_reply"
      : n.kind === "task_reminder" && p.reminder === "overdue"
        ? "notifications.kinds.task_reminder_overdue"
        : n.kind === "volunteer_application_approved" && p.role === "trustee"
          ? "notifications.kinds.volunteer_application_approved_trustee"
          : n.kind === "task_joined" && p.action === "take"
            ? "notifications.kinds.task_joined_take"
            : notificationKey(n.kind);
  return t(key, {
    actor: n.actor_name || t("notifications.someone"),
    title: n.title,
    reason: p.reason ?? "",
    branch: p.branch ?? n.title,
    status: p.status ? t(`notifications.taskStatus.${p.status}`, { defaultValue: p.status }) : "",
    due: p.due_date ? formatDate(`${p.due_date}T12:00:00Z`, { dateStyle: "medium" }) : "",
    when: p.starts_at ? formatDate(p.starts_at, { dateStyle: "medium", timeStyle: "short" }) : "",
  });
}

const GROUP_KINDS = new Set([
  "task_assigned",
  "task_status_changed",
  "task_reminder",
  "task_note_mention",
  "task_note_added",
  "meeting_invited",
  "meeting_changed",
  "meeting_cancelled",
  "task_request_accepted",
  "task_request_declined",
  "meeting_request_approved",
  "meeting_request_declined",
]);
/** Kinds whose group line names the branch ("4 tasks in Medway were completed"). */
const BRANCH_KINDS = new Set([
  "task_assigned",
  "task_status_changed",
  "task_reminder",
  "task_note_mention",
  "task_note_added",
  "meeting_invited",
  "meeting_changed",
  "meeting_cancelled",
]);

/** The line of a group of similar notices. */
export function groupText(entry: Extract<NoticeEntry, { type: "group" }>, t: TFunction) {
  const count = entry.items.length;
  if (!GROUP_KINDS.has(entry.kind)) return t("notifications.groups.other", { count });
  let key = entry.kind;
  if (
    entry.kind === "task_status_changed" &&
    (entry.status === "done" || entry.status === "blocked")
  )
    key += `_${entry.status}`;
  if (entry.branch && BRANCH_KINDS.has(entry.kind)) key += "_branch";
  return t(`notifications.groups.${key}`, {
    count,
    branch: entry.branch ?? "",
    status: entry.status
      ? t(`notifications.taskStatus.${entry.status}`, { defaultValue: entry.status })
      : "",
  });
}
