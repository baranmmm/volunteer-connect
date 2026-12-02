import type { TFunction } from "i18next";
import { supabase } from "@/integrations/supabase/client";
import { translateError } from "@/lib/i18n";
import {
  MEETING_FILE_BUCKET,
  meetingFileContentType,
  meetingFileExtension,
  validateMeetingFile,
} from "@/lib/meetings";
import { prepareMeetingFile } from "./meeting-ui";

type Slot = { id: string; storage_path: string };

/**
 * Uploads files to a meeting: each reserves a slot (row + path) first, then the browser uploads to that path; a failed
 * upload removes the row (a slot whose upload never arrived is removed at once). Used by the files section and the
 * create form. Returns how many were uploaded and one translated message per rejected file.
 */
export async function uploadMeetingFiles({
  meetingId,
  reserve,
  ...rest
}: {
  meetingId: string;
  files: File[];
  existing: number;
  reserve: (args: {
    data: { meetingId: string; extension: string; originalName: string };
  }) => Promise<Slot>;
  removeRow: (args: { data: { id: string } }) => Promise<unknown>;
  t: TFunction;
}): Promise<{ uploaded: number; failed: string[] }> {
  return uploadWorkFiles({
    ...rest,
    bucket: MEETING_FILE_BUCKET,
    tooManyKey: "meetings.files.tooMany",
    reserve: (extension, originalName) => reserve({ data: { meetingId, extension, originalName } }),
  });
}

/**
 * The same reserve-then-upload flow for any work-file bucket (meeting-files, task-files): same types and limits.
 */
export async function uploadWorkFiles({
  bucket,
  tooManyKey,
  files,
  existing,
  reserve,
  removeRow,
  t,
}: {
  bucket: string;
  tooManyKey: string;
  files: File[];
  existing: number;
  reserve: (extension: string, originalName: string) => Promise<Slot>;
  removeRow: (args: { data: { id: string } }) => Promise<unknown>;
  t: TFunction;
}): Promise<{ uploaded: number; failed: string[] }> {
  const failed: string[] = [];
  let count = existing,
    uploaded = 0;
  for (const original of files) {
    const found = validateMeetingFile(original, count);
    const reason = found === "meetings.files.tooMany" ? tooManyKey : found;
    if (reason) {
      failed.push(t("meetings.files.rejected", { name: original.name, reason: t(reason) }));
      continue;
    }
    const ext = meetingFileExtension(original.type, original.name)!;
    const contentType = meetingFileContentType(ext);
    let slot: Slot | null = null;
    let stored = false;
    try {
      const file = await prepareMeetingFile(original, ext, contentType);
      slot = await reserve(ext, original.name.slice(0, 255));
      const { error } = await supabase.storage
        .from(bucket)
        .upload(slot.storage_path, file, { contentType, upsert: false });
      if (error) throw error;
      stored = true;
      count += 1;
      uploaded += 1;
    } catch (e) {
      failed.push(t("meetings.files.rejected", { name: original.name, reason: translateError(e) }));
      // Nothing was stored: the delete RPC removes the empty slot at once (no Recycle Bin entry).
      if (slot && !stored) await removeRow({ data: { id: slot.id } }).catch(() => undefined);
    }
  }
  return { uploaded, failed };
}
