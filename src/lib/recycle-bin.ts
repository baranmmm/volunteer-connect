import { z } from "zod";

export const recycleType = z.enum([
  "event",
  "user",
  "series",
  "event_request",
  "volunteer_application",
  "branch",
  "region",
  "task",
  "meeting",
  "task_file",
  "meeting_file",
  "contact_message",
]);
/**
 * Rows the database deletes and restores by itself (no files, no Auth account). Tasks, meetings and their files are
 * not: deleting one permanently can return stored file paths (bucket "task-files" / "meeting-files") that the server
 * removes first (20261224090000).
 */
export const DATABASE_ONLY_TYPES = [
  "volunteer_application",
  "branch",
  "region",
  "contact_message",
] as const;
/** Types whose restore the database finishes by itself (their files stay in place while deleted). */
export const RESTORED_IN_DATABASE = [
  ...DATABASE_ONLY_TYPES,
  "event_request",
  "task",
  "meeting",
  "task_file",
  "meeting_file",
] as const;
/** Work items with stored files: permanent deletion removes the files from Storage first, then the row. */
export const WORK_FILE_TYPES = ["task", "meeting", "task_file", "meeting_file"] as const;
/** Types the Recycle Bin page filters by. */
export const RECYCLE_FILTERS = [
  "all",
  "event",
  "user",
  "event_request",
  "task",
  "meeting",
] as const;
export type RecycleFilter = (typeof RECYCLE_FILTERS)[number];
export const isRecycleFilter = (value: string): value is RecycleFilter =>
  (RECYCLE_FILTERS as readonly string[]).includes(value);
export type RecycleType = z.infer<typeof recycleType>;
export const recycleItemInput = z.object({ type: recycleType, id: z.string().uuid() });
export const permanentDeleteInput = recycleItemInput.extend({ confirmation: z.literal("DELETE") });
export const recycleRow = z.object({
  id: z.string(),
  type: recycleType,
  title: z.string(),
  role: z.string().nullable(),
  branch: z.string().nullable(),
  region: z.string().nullable(),
  deleted_by_name: z.string().nullable(),
  deleted_at: z.string(),
  days_left: z.number(),
  can_restore: z.boolean(),
  self_requested: z.boolean().default(false),
  event_count: z.number().nullable().default(null),
  total_count: z.number(),
});
export type RecycleRow = z.infer<typeof recycleRow>;
