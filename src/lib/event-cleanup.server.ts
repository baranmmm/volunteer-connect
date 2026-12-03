import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  purgeEventRequest,
  purgeMeeting,
  purgeRecycleItem,
  purgeTask,
  purgeWorkFile,
} from "./recycle-bin.server";

export const CLEANUP_EVENT_BATCH = 25;
export const CLEANUP_FILE_BATCH = 100;
/** The scheduled routes' secret check (src/lib/scheduled-jobs.server.ts). */
export { bearerAuthorized as cleanupAuthorized } from "./scheduled-jobs.server";

export async function cleanupDeletedEvents(client: SupabaseClient<Database>, now = new Date()) {
  const counts = { events: 0, users: 0, files: 0, requests: 0 };
  const started = await client.from("event_cleanup_audit").insert({}).select("id").single();
  if (started.error) throw new Error("Cleanup unavailable");
  let failed = false;
  try {
    const cutoff = new Date(now.getTime() - 30 * 86400000).toISOString();
    const result = await client
      .from("events")
      .select("id")
      .lt("deleted_at", cutoff)
      .order("deleted_at")
      .order("id")
      .limit(CLEANUP_EVENT_BATCH);
    if (result.error) throw new Error("Cleanup unavailable");
    const users = await client
      .from("profiles")
      .select("id")
      .lt("deleted_at", cutoff)
      .order("deleted_at")
      .order("id")
      .limit(CLEANUP_EVENT_BATCH);
    if (users.error) throw new Error("Cleanup unavailable");
    for (const item of [
      ...result.data.map((e) => ({ ...e, type: "event" as const })),
      ...users.data.map((u) => ({ ...u, type: "user" as const })),
    ]) {
      try {
        const purged = await purgeRecycleItem(client, item.type, item.id);
        counts.events += purged.events;
        counts.users += purged.users;
        counts.files += purged.files;
      } catch (e) {
        if (
          e instanceof Error &&
          ["Event cannot be purged", "Item cannot be purged"].includes(e.message)
        )
          continue;
        failed = true;
      }
    }
    // Series rows whose events have all been purged.
    const series = await client.rpc("purge_expired_series");
    if (series.error) failed = true;
    // Event requests past their 30 days: those with attachments one by one (Storage first), then the rest at once.
    const expiredRequests = await client
      .from("event_requests")
      .select("id")
      .lt("deleted_at", cutoff)
      .order("deleted_at")
      .order("id")
      .limit(CLEANUP_EVENT_BATCH);
    if (expiredRequests.error) failed = true;
    for (const request of expiredRequests.data ?? []) {
      try {
        const purged = await purgeEventRequest(client, request.id);
        counts.requests += purged.requests;
        counts.files += purged.files;
      } catch {
        failed = true;
      }
    }
    // Meetings past their 30 days that still have files (Storage first), then expired tasks and file-less meetings.
    const expiredMeetings = await client
      .from("meetings")
      .select("id")
      .lt("deleted_at", cutoff)
      .order("deleted_at")
      .order("id")
      .limit(CLEANUP_EVENT_BATCH);
    if (expiredMeetings.error) failed = true;
    for (const meeting of expiredMeetings.data ?? []) {
      try {
        counts.files += (await purgeMeeting(client, meeting.id)).files;
      } catch {
        failed = true;
      }
    }
    // Tasks past their 30 days (their files first, bucket task-files), and deleted task and meeting files past theirs.
    const expiredTasks = await client
      .from("tasks")
      .select("id")
      .lt("deleted_at", cutoff)
      .order("deleted_at")
      .order("id")
      .limit(CLEANUP_EVENT_BATCH);
    if (expiredTasks.error) failed = true;
    for (const task of expiredTasks.data ?? []) {
      try {
        counts.files += (await purgeTask(client, task.id)).files;
      } catch {
        failed = true;
      }
    }
    for (const type of ["task_file", "meeting_file"] as const) {
      const expiredFiles = await client
        .from(type === "task_file" ? "task_files" : "meeting_files")
        .select("id")
        .lt("deleted_at", cutoff)
        .order("deleted_at")
        .order("id")
        .limit(CLEANUP_FILE_BATCH);
      if (expiredFiles.error) failed = true;
      for (const file of expiredFiles.data ?? []) {
        try {
          counts.files += (await purgeWorkFile(client, type, file.id)).files;
        } catch {
          failed = true;
        }
      }
    }
    const work = await client.rpc("purge_expired_work_items");
    if (work.error) failed = true;
    // Volunteer applications, and branches/regions nothing refers to any more (no files involved).
    const applications = await client.rpc("purge_expired_volunteer_applications");
    if (applications.error) throw new Error("Cleanup unavailable");
    const structure = await client.rpc("purge_expired_structure");
    if (structure.error) throw new Error("Cleanup unavailable");
    const requests = await client.rpc("purge_expired_event_requests");
    if (requests.error) failed = true;
    else counts.requests += requests.data ?? 0;
    // Contact us messages deleted more than 30 days ago (rows only; their thread goes with them).
    const messages = await client.rpc("purge_expired_contact_messages");
    if (messages.error) failed = true;
    else counts.requests += messages.data ?? 0;
    // Messages (20261228090000): conversations idle for 24 months or deleted / left by everyone, Contact us threads
    // idle for 24 months, reports older than 24 months (rows only; no files).
    const conversations = await client.rpc("purge_expired_conversations");
    if (conversations.error) failed = true;
    else counts.requests += conversations.data ?? 0;
  } catch {
    failed = true;
  }
  const audit = await client
    .from("event_cleanup_audit")
    .update({
      finished_at: new Date().toISOString(),
      events_purged: counts.events,
      users_purged: counts.users,
      files_purged: counts.files,
      requests_purged: counts.requests,
      outcome: failed ? "failed" : "completed",
    })
    .eq("id", started.data.id);
  return { counts, failed: failed || audit.error !== null };
}
