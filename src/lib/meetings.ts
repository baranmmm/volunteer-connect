import { z } from "zod";
import { linkedTask, person, WORK_SCOPES } from "./tasks";

// Shared (client and server) meeting schemas, file rules and helpers. Visibility and editing are decided by the
// database (can_view_meeting / can_edit_meeting); can_edit only drives the UI.

export const MEETING_STATUSES = ["scheduled", "completed", "cancelled"] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];
export const LOCATION_TYPES = ["in_person", "online"] as const;
/**
 * Who a meeting is for: "all" (All volunteers, the default of branch meetings) or "core" (Core team only), branch
 * meetings only (20261226090100); "private" (Only me: the creator and the invitees, any scope, 20270115090000).
 * Region and national meetings otherwise have none. A branch meeting saved before audiences existed (blank) still
 * counts as Core team only.
 */
export const MEETING_AUDIENCES = ["all", "core", "private"] as const;
export type MeetingAudience = (typeof MEETING_AUDIENCES)[number];

export const meeting = z.object({
  id: z.string().uuid(),
  scope: z.enum(WORK_SCOPES),
  branch_id: z.string().uuid().nullable(),
  region_id: z.string().uuid().nullable(),
  branch: z.string().nullable(),
  region: z.string().nullable(),
  title: z.string(),
  description: z.string().nullable(),
  starts_at: z.string(),
  ends_at: z.string(),
  location_type: z.enum(LOCATION_TYPES),
  location: z.string().nullable(),
  online_url: z.string().nullable(),
  status: z.enum(MEETING_STATUSES),
  created_by: z.string().uuid().nullable(),
  created_by_name: z.string().nullable(),
  invitee_count: z.number(),
  invited: z.boolean(),
  can_edit: z.boolean(),
  /** The meeting's calendar entry (an event with category "meeting"): /events/<event_id>. */
  event_id: z.string().uuid(),
  series_id: z.string().uuid().nullable(),
  series_position: z.number().nullable(),
  series_count: z.number().nullable(),
  audience: z.enum(MEETING_AUDIENCES).nullable().optional(),
  /**
   * Included by the audience rule (20270118090000): an All volunteers or Core team only branch meeting the viewer sees
   * without being its creator or an explicit invitee. Cards show the audience marker instead of "Invited".
   */
  included: z.boolean().optional(),
});
export type Meeting = z.infer<typeof meeting>;

/**
 * A guest from outside (no account, 20270115090000): name, optional organisation and email. The email and invited_at
 * come only to those who can edit the meeting. Guests are never task assignees.
 */
export const meetingGuest = z.object({
  id: z.string().uuid(),
  name: z.string(),
  organisation: z.string().nullable(),
  email: z.string().nullable().optional(),
  invited: z.boolean(),
  invited_at: z.string().nullable().optional(),
});
export type MeetingGuest = z.infer<typeof meetingGuest>;
export const MAX_MEETING_GUESTS = 100;
/** What the form sends: the whole list (missing guests are removed). send_invite queues an invitation email. */
export const meetingGuestInput = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(120),
  organisation: z.string().trim().max(120).nullable().optional(),
  email: z.string().trim().max(254).nullable().optional(),
  send_invite: z.boolean().optional(),
});
export type MeetingGuestInput = z.infer<typeof meetingGuestInput>;
const GUEST_EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** null when the guest row may be added; otherwise an i18n key. */
export function validateMeetingGuest(g: { name: string; email?: string | null | undefined }) {
  if (!g.name.trim()) return "meetings.guests.errors.name";
  if (g.name.trim().length > 120) return "meetings.guests.errors.tooLong";
  const email = g.email?.trim() ?? "";
  if (email && (email.length > 254 || !GUEST_EMAIL.test(email)))
    return "meetings.guests.errors.email";
  return null;
}

/** A branch meeting that is Core team only, or saved before audiences existed (blank: it counts as Core team only). */
export function meetingCoreOnly(m: { scope: string; audience?: string | null | undefined }) {
  return m.scope === "branch" && (m.audience == null || m.audience === "core");
}
/** Only me (private): seen only by its creator and invitees. */
export function meetingPrivate(m: { audience?: string | null | undefined }) {
  return m.audience === "private";
}
/**
 * The form's starting choice: a new branch meeting is for All volunteers; a branch meeting saved with a blank audience
 * shows Core team only (its current meaning); region and national meetings start with none (invitees and managers).
 */
export function initialMeetingAudience(
  scope: string,
  existing?: { audience?: MeetingAudience | null | undefined } | null,
): MeetingAudience | null {
  if (existing) {
    if (existing.audience) return existing.audience;
    return scope === "branch" ? "core" : null;
  }
  return scope === "branch" ? "all" : null;
}
/** The audience a form sends for its scope: region and national meetings keep only "private". */
export function audienceForScope(
  scope: string,
  audience: MeetingAudience | null,
): MeetingAudience | null {
  if (audience === "private") return "private";
  if (scope !== "branch") return null;
  return audience ?? "all";
}
/** set_meeting_audience: done, or refused with the invitees who are not in the Core team (nothing changed). */
export const meetingAudienceResult = z.object({
  ok: z.boolean(),
  not_core: z
    .array(z.object({ id: z.string().uuid(), full_name: z.string().nullable() }))
    .optional(),
});
export type MeetingAudienceResult = z.infer<typeof meetingAudienceResult>;
/**
 * The invitees who may not join a Core team only meeting: everyone the picker does not mark core_ok (the picker only
 * marks people for core-eligible callers), current invitees no longer in its list included.
 */
export function nonCoreInvitees<P extends { id: string; core_ok?: boolean | undefined }>(
  people: readonly P[],
  invitees: readonly string[],
): string[] {
  const byId = new Map(people.map((p) => [p.id, p]));
  return invitees.filter((id) => {
    const p = byId.get(id);
    return !p || p.core_ok !== true;
  });
}

export const meetingDecision = z.object({
  id: z.string().uuid(),
  text: z.string(),
  created_at: z.string(),
  tasks: z.array(linkedTask),
});
export const agendaItem = z.object({
  id: z.string().uuid(),
  position: z.number(),
  title: z.string(),
  notes: z.string().nullable(),
  /** Resolved items do not show under "From last meeting" in the next occurrence. */
  resolved: z.boolean(),
  /** Copied from the series agenda template. */
  standing: z.boolean(),
  decisions: z.array(meetingDecision),
});
export const meetingFile = z.object({
  id: z.string().uuid(),
  kind: z.enum(["image", "pdf", "document"]),
  storage_path: z.string(),
  original_name: z.string(),
  created_at: z.string(),
  /** The uploader (20261224090000); they and the meeting's editors may delete the file. */
  created_by: z.string().uuid().nullable().optional(),
  created_by_name: z.string().nullable().optional(),
  can_delete: z.boolean().optional(),
});
export const MEETING_REPEAT_FREQS = ["weekly", "monthly"] as const;
export type MeetingRepeatFreq = (typeof MEETING_REPEAT_FREQS)[number];
export const MAX_MEETING_OCCURRENCES = 52;
export const meetingSeries = z.object({
  id: z.string().uuid(),
  freq: z.enum(MEETING_REPEAT_FREQS),
  interval: z.number(),
  count: z.number(),
  agenda_template: z.array(z.string()),
  previous_id: z.string().uuid().nullable(),
  next_id: z.string().uuid().nullable(),
});
export const seriesTask = z.object({
  id: z.string().uuid(),
  title: z.string(),
  status: z.enum(["todo", "in_progress", "blocked", "done"]),
  due_date: z.string().nullable(),
  assignees: z.array(z.string().nullable()),
});
/** "From last meeting": the previous occurrence's unresolved agenda items and its open tasks (live). */
export const fromLastMeeting = z.object({
  meeting_id: z.string().uuid(),
  title: z.string(),
  starts_at: z.string(),
  items: z.array(
    z.object({ id: z.string().uuid(), title: z.string(), notes: z.string().nullable() }),
  ),
  tasks: z.array(seriesTask),
});
export const meetingDetail = meeting.extend({
  invitees: z.array(person),
  agenda: z.array(agendaItem),
  files: z.array(meetingFile.extend({ url: z.string().nullable().optional() })),
  /** Upload files: the meeting's editors and its invitees (not trustees). Absent before 20261224090000. */
  can_upload_files: z.boolean().optional(),
  series: meetingSeries.nullable(),
  from_last: fromLastMeeting.nullable(),
  guests: z.array(meetingGuest).optional().default([]),
  /** How many people the All volunteers / Core team only rule includes (null for other audiences). */
  audience_count: z.number().nullable().optional(),
});
/** get_meeting_series_tasks: every task created from the series' decisions, with its occurrence. */
export const meetingSeriesTask = seriesTask.extend({
  meeting_id: z.string().uuid(),
  meeting_starts_at: z.string(),
});
export type MeetingSeriesTask = z.infer<typeof meetingSeriesTask>;
export type FromLastMeeting = z.infer<typeof fromLastMeeting>;
export type MeetingDetail = z.infer<typeof meetingDetail>;
export type AgendaItem = z.infer<typeof agendaItem>;
export type MeetingFile = z.infer<typeof meetingFile> & { url?: string | null | undefined };

export const meetingInput = z.object({
  scope: z.enum(WORK_SCOPES).optional(),
  branch_id: z.string().uuid().nullable().optional(),
  region_id: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).nullable().optional(),
  starts_at: z.string().datetime({ offset: true }),
  ends_at: z.string().datetime({ offset: true }),
  location_type: z.enum(LOCATION_TYPES),
  location: z.string().max(300).nullable().optional(),
  online_url: z.string().max(500).nullable().optional(),
  invitee_ids: z.array(z.string().uuid()).max(100).optional(),
  audience: z.enum(MEETING_AUDIENCES).nullable().optional(),
  guests: z.array(meetingGuestInput).max(MAX_MEETING_GUESTS).optional(),
});
export type MeetingInput = z.infer<typeof meetingInput>;
/** Create only: agenda titles of the form, and the repeat settings of a recurring meeting. */
export const meetingRecurrence = z.object({
  freq: z.enum(MEETING_REPEAT_FREQS),
  interval: z.number().int().min(1).max(4),
  count: z.number().int().min(2).max(MAX_MEETING_OCCURRENCES),
});
export type MeetingRecurrence = z.infer<typeof meetingRecurrence>;
export const meetingCreateInput = meetingInput.extend({
  agenda: z.array(z.string().trim().min(1).max(200)).max(30).optional(),
  recurrence: meetingRecurrence.nullable().optional(),
});
export type MeetingCreateInput = z.infer<typeof meetingCreateInput>;
/** Edit scopes of a recurring meeting, as for recurring events. */
export const MEETING_SERIES_MODES = ["this", "following", "all"] as const;
export type MeetingSeriesMode = (typeof MEETING_SERIES_MODES)[number];

/**
 * Carry-over candidates (list_meeting_carry_over for a new meeting, list_meeting_carry_in for an existing one): the
 * unresolved agenda items of other meetings of the same place (past or upcoming) that the caller may edit, newest
 * meeting first. A chain of copies shows once, as its latest copy, and never when the meeting already has a copy. Each
 * comes with its decisions and the decisions' not-done tasks (shared along the chain, never moved).
 */
export const carryOverMeeting = z.object({
  meeting_id: z.string().uuid(),
  meeting_title: z.string(),
  starts_at: z.string(),
  /** Core team only (or undecided): carrying it into an All volunteers meeting asks first. */
  core_only: z.boolean().optional(),
  /** Only me: its items go only into private meetings (the database refuses the others). */
  private: z.boolean().optional(),
  items: z.array(
    z.object({
      id: z.string().uuid(),
      title: z.string(),
      notes: z.string().nullable(),
      decisions: z.array(
        z.object({
          id: z.string().uuid(),
          text: z.string(),
          tasks: z.array(
            z.object({
              id: z.string().uuid(),
              title: z.string(),
              status: z.enum(["todo", "in_progress", "blocked", "done"]),
              group_id: z.string().uuid().nullable(),
              assignees: z.array(z.string().nullable()),
            }),
          ),
        }),
      ),
    }),
  ),
});
export type CarryOverMeeting = z.infer<typeof carryOverMeeting>;
export type CarryOverItem = CarryOverMeeting["items"][number];
/**
 * What carry_over_agenda receives: per chosen item, the chosen decisions. Tasks are never moved (20261221090000): the
 * copies show their original decisions' tasks, so task_ids stays empty (the database ignores it).
 */
export const carryOverChoice = z.object({
  item_id: z.string().uuid(),
  decision_ids: z.array(z.string().uuid()).max(50),
  task_ids: z.array(z.string().uuid()).max(500),
});
export type CarryOverChoice = z.infer<typeof carryOverChoice>;

/**
 * Carrying items into a meeting that is not Core team only, when one of them comes from a Core team only meeting: their
 * decisions and tasks become visible to all volunteers, so the app asks first.
 */
export function carryNeedsConfirm(
  targetCoreOnly: boolean,
  meetings: readonly CarryOverMeeting[],
  choices: readonly CarryOverChoice[],
) {
  if (targetCoreOnly) return false;
  const chosen = new Set(choices.map((c) => c.item_id));
  return meetings.some((m) => m.core_only && m.items.some((i) => chosen.has(i.id)));
}

/** Everything of an item: every decision (the default when an item is ticked). */
export function fullCarryOver(item: CarryOverItem): CarryOverChoice {
  return { item_id: item.id, decision_ids: item.decisions.map((d) => d.id), task_ids: [] };
}
/** Folds case, accents and the Turkish dotless i, so "cikis" finds "Çıkış". */
export function carrySearchKey(text: string): string {
  return text.toLocaleLowerCase("tr").normalize("NFD").replace(/\p{M}/gu, "").replace(/ı/g, "i");
}

/**
 * The picker's search: items whose title or any decision text contains every word of the query; meetings without a
 * match drop out. An empty query keeps everything.
 */
export function filterCarryOver(meetings: CarryOverMeeting[], query: string): CarryOverMeeting[] {
  const words = carrySearchKey(query).split(/\s+/).filter(Boolean);
  if (!words.length) return meetings;
  return meetings
    .map((m) => ({
      ...m,
      items: m.items.filter((item) => {
        const hay = carrySearchKey([item.title, ...item.decisions.map((d) => d.text)].join("\n"));
        return words.every((w) => hay.includes(w));
      }),
    }))
    .filter((m) => m.items.length > 0);
}

/** Ticks or unticks one decision of a chosen item. */
export function toggleCarryDecision(
  choice: CarryOverChoice,
  decisionId: string,
  on: boolean,
): CarryOverChoice {
  return {
    ...choice,
    decision_ids: on
      ? [...new Set([...choice.decision_ids, decisionId])]
      : choice.decision_ids.filter((x) => x !== decisionId),
  };
}

/** How many recent past meetings and next upcoming meetings the /meetings timeline shows without expanding. */
export const TIMELINE_RECENT_PAST = 2;
export const TIMELINE_NEXT_UPCOMING = 3;
/**
 * The /meetings timeline, oldest first in every part: `earlier` (older past meetings, collapsed), `recent` (the two
 * most recent past ones, shown faded), `next` (the next three upcoming, prominent) and `later` (the rest of the
 * upcoming ones, collapsed). Inputs: list_meetings('upcoming') (soonest first) and list_meetings('past') (latest first).
 */
export function meetingTimeline<T extends { id: string; starts_at: string }>(
  upcoming: readonly T[],
  past: readonly T[],
) {
  const byStart = (a: T, b: T) =>
    Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.id.localeCompare(b.id);
  const pastAsc = [...past].sort(byStart);
  const upcomingAsc = [...upcoming].sort(byStart);
  const split = Math.max(0, pastAsc.length - TIMELINE_RECENT_PAST);
  return {
    earlier: pastAsc.slice(0, split),
    recent: pastAsc.slice(split),
    next: upcomingAsc.slice(0, TIMELINE_NEXT_UPCOMING),
    later: upcomingAsc.slice(TIMELINE_NEXT_UPCOMING),
  };
}

export type MeetingFormErrors = Partial<
  Record<"title" | "start" | "end" | "location" | "online_url" | "audience", string>
>;
/** Form rules (the database checks them again). Error values are i18n keys. */
export function validateMeetingForm(v: {
  title: string;
  start: Date | null;
  end: Date | null;
  location_type: "in_person" | "online";
  location: string;
  online_url: string;
}): MeetingFormErrors {
  const errors: MeetingFormErrors = {};
  if (!v.title.trim()) errors.title = "meetings.errors.title";
  if (!v.start) errors.start = "meetings.errors.start";
  if (!v.end) errors.end = "meetings.errors.end";
  else if (v.start && v.end <= v.start) errors.end = "meetings.errors.endAfterStart";
  else if (v.start && v.end.getTime() - v.start.getTime() > 7 * 86400000)
    errors.end = "meetings.errors.tooLong";
  // The place is optional (20261227090000); a link, when given, must be https.
  const link = v.online_url.trim();
  if (v.location_type === "online" && link && !/^https:\/\/\S+$/.test(link))
    errors.online_url = "meetings.errors.onlineUrl";
  return errors;
}

/**
 * A meeting whose place is not set yet: "location" (in person, no location: "Location to be confirmed") or "link"
 * (online, no link: "Link will be shared before the meeting"); null when the place is known.
 */
export function meetingPlacePending(m: {
  location_type: string | null | undefined;
  location?: string | null | undefined;
  online_url?: string | null | undefined;
}): "location" | "link" | null {
  if (m.location_type === "online") return m.online_url?.trim() ? null : "link";
  return m.location?.trim() ? null : "location";
}

// ---------------------------------------------------------------------------------------------------------------
// Files: private bucket meeting-files, 25 MB per file; PDF, JPEG/PNG/WebP, DOCX, PPTX, XLSX.

export const MEETING_FILE_BUCKET = "meeting-files";
export const MAX_MEETING_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_MEETING_FILES = 20;
const MIME_EXT: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};
export const MEETING_FILE_ACCEPT = [
  ...Object.keys(MIME_EXT),
  ".pdf",
  ".docx",
  ".pptx",
  ".xlsx",
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
].join(",");
export function meetingFileExtension(type: string, name: string): string | null {
  if (MIME_EXT[type]) return MIME_EXT[type]!;
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "jpeg") return "jpg";
  return Object.values(MIME_EXT).includes(ext) ? ext : null;
}
export function meetingFileContentType(ext: string) {
  return Object.entries(MIME_EXT).find(([, e]) => e === ext)?.[0] ?? "application/octet-stream";
}
/** null when the file may be uploaded; otherwise an i18n key. */
export function validateMeetingFile(
  file: { type: string; name: string; size: number },
  count: number,
) {
  if (count >= MAX_MEETING_FILES) return "meetings.files.tooMany";
  if (!meetingFileExtension(file.type, file.name)) return "meetings.files.badType";
  if (file.size > MAX_MEETING_FILE_BYTES) return "meetings.files.tooLarge";
  return null;
}
