import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Pencil, Plus, Trash2, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  deleteMailingSegment,
  listMailingSegments,
  saveMailingSegment,
} from "@/lib/mailing-list.functions";
import { cleanFilter, filterConditionCount, type MailingFilter } from "@/lib/mailing-list";
import { formatDate, translateError } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { MailingFilterBuilder } from "./MailingFilterBuilder";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type SegmentDraft = { id: string | null; name: string; filter: MailingFilter };

/** Creates or edits a saved segment: a name and its conditions. */
export function SegmentDialog({
  draft,
  onClose,
}: {
  draft: SegmentDraft | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const saveFn = useServerFn(saveMailingSegment);
  const [name, setName] = useState("");
  const [filter, setFilter] = useState<MailingFilter>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setName(draft?.name ?? "");
    setFilter(draft?.filter ?? {});
    setError("");
  }, [draft]);
  async function save() {
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      await saveFn({ data: { id: draft.id, name, filter: cleanFilter(filter) } });
      await qc.invalidateQueries({ queryKey: ["mailing-segments"] });
      toast.success(t("mailing.segments.saved"));
      onClose();
    } catch (e) {
      setError(translateError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={draft !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        data-testid="mailing-segment-dialog"
        className="max-h-[90vh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle>
            {draft?.id ? t("mailing.segments.editTitle") : t("mailing.segments.newTitle")}
          </DialogTitle>
          <DialogDescription>{t("mailing.segments.hint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="mailing-segment-name">{t("mailing.segments.name")}</Label>
          <Input
            id="mailing-segment-name"
            data-testid="mailing-segment-name"
            className="h-11"
            maxLength={80}
            value={name}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <MailingFilterBuilder value={filter} onChange={setFilter} testId="mailing-segment-filter" />
        {error && (
          <p role="alert" data-testid="mailing-segment-error" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            data-testid="mailing-segment-save"
            disabled={busy || !name.trim()}
            onClick={() => void save()}
          >
            {t("mailing.segments.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Saved segments: how many contacts each holds now; edit, delete, or show its contacts. */
export function MailingSegments({ onShow }: { onShow: (filter: MailingFilter) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const listFn = useServerFn(listMailingSegments),
    deleteFn = useServerFn(deleteMailingSegment);
  const segments = useQuery({ queryKey: ["mailing-segments"], queryFn: () => listFn() });
  const [draft, setDraft] = useState<SegmentDraft | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState("");
  async function remove(id: string) {
    setError("");
    try {
      await deleteFn({ data: { id } });
      await qc.invalidateQueries({ queryKey: ["mailing-segments"] });
      toast.success(t("mailing.segments.deleted"));
    } catch (e) {
      setError(translateError(e));
    } finally {
      setDeleting(null);
    }
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t("mailing.segments.intro")}</p>
        <Button
          data-testid="mailing-segment-new"
          onClick={() => setDraft({ id: null, name: "", filter: {} })}
        >
          <Plus className="size-4" />
          {t("mailing.segments.new")}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {segments.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {translateError(segments.error)}
        </p>
      ) : segments.isLoading ? (
        <p className="text-muted-foreground">{t("common.loading")}</p>
      ) : !segments.data?.length ? (
        <p data-testid="mailing-segments-empty" className="text-muted-foreground">
          {t("mailing.segments.empty")}
        </p>
      ) : (
        <ul className="divide-y border-y">
          {segments.data.map((s) => (
            <li
              key={s.id}
              data-testid="mailing-segment-row"
              data-segment-id={s.id}
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center"
            >
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">{s.name}</p>
                <p className="text-xs text-muted-foreground">
                  <span data-testid="mailing-segment-count" data-count={s.contacts}>
                    {t("mailing.contactsCount", { count: s.contacts })}
                  </span>
                  {" · "}
                  {t("mailing.segments.conditions", { count: filterConditionCount(s.filter) })}
                  {s.updated_at &&
                    ` · ${t("mailing.segments.updated", {
                      date: formatDate(s.updated_at),
                      name: s.updated_by ?? t("common.formerMember"),
                    })}`}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  data-testid="mailing-segment-show"
                  onClick={() => onShow(s.filter)}
                >
                  <Users className="size-4" />
                  {t("mailing.segments.show")}
                </Button>
                <Button
                  variant="outline"
                  data-testid="mailing-segment-edit"
                  onClick={() => setDraft({ id: s.id, name: s.name, filter: s.filter })}
                >
                  <Pencil className="size-4" />
                  {t("mailing.edit")}
                </Button>
                {deleting === s.id ? (
                  <Button
                    variant="destructive"
                    data-testid="mailing-segment-delete-confirm"
                    onClick={() => void remove(s.id)}
                  >
                    {t("mailing.confirmDelete")}
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    data-testid="mailing-segment-delete"
                    aria-label={t("mailing.delete")}
                    onClick={() => setDeleting(s.id)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <SegmentDialog draft={draft} onClose={() => setDraft(null)} />
    </div>
  );
}
