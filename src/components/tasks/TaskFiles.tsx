import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { Download, FileText, Image as ImageIcon, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { translateError } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { MEETING_FILE_ACCEPT } from "@/lib/meetings";
import { TASK_FILE_BUCKET, type TaskFile } from "@/lib/tasks";
import { deleteTaskFile, listTaskFiles, reserveTaskFile } from "@/lib/tasks.functions";
import { uploadWorkFiles } from "@/components/meetings/meeting-upload";

/**
 * Files of a task in the side panel (20261224090000): everyone who can see the task reads them; volunteers and up
 * attach (canUpload, not trustees); the uploader and the task's editors delete (each file's can_delete). A deleted file
 * goes to the Recycle Bin. Same types and limits as meeting files.
 */
export function TaskFiles({ taskId, canUpload }: { taskId: string; canUpload: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const list = useServerFn(listTaskFiles),
    reserve = useServerFn(reserveTaskFile),
    removeRow = useServerFn(deleteTaskFile);
  const query = useQuery({
    queryKey: ["task-files", taskId],
    queryFn: () => list({ data: { id: taskId } }),
    // Signed links last five minutes.
    staleTime: 60_000,
  });
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const files = query.data ?? [];

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["task-files", taskId] });
    // The paperclip count on the rows comes from the task list.
    await qc.invalidateQueries({ queryKey: ["tasks"] });
  };

  async function upload(chosen: FileList | null) {
    if (!chosen?.length) return;
    setBusy(true);
    setErrors([]);
    const { uploaded, failed } = await uploadWorkFiles({
      bucket: TASK_FILE_BUCKET,
      tooManyKey: "tasks.files.tooMany",
      files: Array.from(chosen),
      existing: files.length,
      reserve: (extension, originalName) => reserve({ data: { taskId, extension, originalName } }),
      removeRow,
      t,
    });
    setErrors(failed);
    if (inputRef.current) inputRef.current.value = "";
    await refresh();
    if (uploaded) toast.success(t("tasks.files.uploaded", { count: uploaded }));
    setBusy(false);
  }

  async function remove(file: TaskFile) {
    setBusy(true);
    try {
      await removeRow({ data: { id: file.id } });
      toast.success(t("tasks.files.deleted"));
    } catch (e) {
      toast.error(translateError(e));
    } finally {
      await refresh();
      setBusy(false);
    }
  }

  return (
    <section
      data-testid="task-files"
      data-count={files.length}
      aria-labelledby="task-files-title"
      className="min-w-0 space-y-2"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 id="task-files-title" className="text-sm font-semibold">
          {t("tasks.files.title")}
        </h3>
        {canUpload && (
          <>
            <input
              ref={inputRef}
              data-testid="task-file-input"
              type="file"
              multiple
              accept={MEETING_FILE_ACCEPT}
              aria-label={t("tasks.files.upload")}
              tabIndex={-1}
              className="sr-only"
              disabled={busy}
              onChange={(e) => void upload(e.target.files)}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-10"
              data-testid="task-file-upload"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              <Upload />
              {busy ? t("tasks.files.working") : t("tasks.files.upload")}
            </Button>
          </>
        )}
      </div>
      {canUpload && <p className="text-xs text-muted-foreground">{t("tasks.files.hint")}</p>}
      {errors.length > 0 && (
        <ul
          role="alert"
          data-testid="task-file-errors"
          className="space-y-1 text-sm text-destructive"
        >
          {errors.map((message, i) => (
            <li key={i} className="[overflow-wrap:anywhere]">
              {message}
            </li>
          ))}
        </ul>
      )}
      {query.isError ? (
        <p role="alert" className="text-sm text-destructive" data-testid="task-files-error">
          {t("tasks.files.loadError")}
        </p>
      ) : files.length === 0 ? (
        <p data-testid="task-files-empty" className="text-sm text-muted-foreground">
          {query.isLoading ? "…" : t("tasks.files.empty")}
        </p>
      ) : (
        <ul className="grid min-w-0 grid-cols-1 gap-2">
          {files.map((f) => {
            const Icon = f.kind === "image" ? ImageIcon : FileText;
            return (
              <li
                key={f.id}
                data-testid="task-file"
                data-file-id={f.id}
                className="flex min-w-0 items-center gap-3 rounded-lg border p-2"
              >
                <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span
                    className="block truncate text-sm"
                    title={f.original_name}
                    data-testid="task-file-name"
                  >
                    {f.original_name}
                  </span>
                  {f.created_by_name && (
                    <span
                      className="block truncate text-xs text-muted-foreground"
                      data-testid="task-file-by"
                    >
                      {t("tasks.files.by", { name: f.created_by_name })}
                    </span>
                  )}
                </span>
                {f.url && (
                  <Button asChild variant="outline" size="sm" className="h-10 shrink-0">
                    <a
                      data-testid="task-file-download"
                      href={f.url}
                      download={f.original_name}
                      rel="noopener noreferrer"
                    >
                      <Download />
                      <span className="sr-only sm:not-sr-only">{t("tasks.files.download")}</span>
                    </a>
                  </Button>
                )}
                {f.can_delete && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="shrink-0 text-destructive hover:text-destructive"
                    data-testid="task-file-delete"
                    aria-label={t("tasks.files.delete", { name: f.original_name })}
                    disabled={busy}
                    onClick={() => void remove(f)}
                  >
                    <Trash2 />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
