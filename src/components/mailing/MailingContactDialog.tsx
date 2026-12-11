import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import {
  getMailingContact,
  listMailingTags,
  removeMailingContact,
  setMailingContactTag,
  updateMailingContact,
} from "@/lib/mailing-list.functions";
import { answerText } from "@/lib/mailing-list";
import { formatDate, translateError } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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

/** One contact: edit the name, tag them, their history with their answers, remove them from the branch's list. */
export function MailingContactDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const getFn = useServerFn(getMailingContact),
    tagsFn = useServerFn(listMailingTags),
    updateFn = useServerFn(updateMailingContact),
    tagFn = useServerFn(setMailingContactTag),
    removeFn = useServerFn(removeMailingContact);
  const contact = useQuery({
    queryKey: ["mailing-contact", id],
    queryFn: () => getFn({ data: { id: id! } }),
    enabled: !!id,
    staleTime: 0,
  });
  const tags = useQuery({ queryKey: ["mailing-tags"], queryFn: () => tagsFn(), enabled: !!id });
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setName(contact.data?.full_name ?? "");
  }, [contact.data?.id, contact.data?.full_name]);
  useEffect(() => {
    setConfirmRemove(false);
    setError("");
  }, [id]);

  async function run(action: () => Promise<unknown>, success?: string) {
    setBusy(true);
    setError("");
    try {
      await action();
      await Promise.all(
        ["mailing-contact", "mailing-contacts", "mailing-tags", "mailing-segments"].map((key) =>
          qc.invalidateQueries({ queryKey: [key] }),
        ),
      );
      if (success) toast.success(success);
      return true;
    } catch (e) {
      setError(translateError(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const c = contact.data;
  const on = new Set((c?.tags ?? []).map((x) => x.id));
  return (
    <Dialog open={id !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        data-testid="mailing-contact-dialog"
        className="max-h-[90vh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle>{c?.full_name || c?.email || t("common.loading")}</DialogTitle>
          <DialogDescription data-testid="mailing-contact-email">{c?.email}</DialogDescription>
        </DialogHeader>
        {contact.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {translateError(contact.error)}
          </p>
        ) : !c ? (
          <p className="text-muted-foreground">{t("common.loading")}</p>
        ) : (
          <div className="space-y-6">
            <form
              className="flex flex-col gap-2 sm:flex-row sm:items-end"
              onSubmit={(e) => {
                e.preventDefault();
                void run(
                  () => updateFn({ data: { id: c.id, fullName: name } }),
                  t("mailing.contact.saved"),
                );
              }}
            >
              <div className="flex-1 space-y-2">
                <Label htmlFor="mailing-contact-name">{t("mailing.contact.name")}</Label>
                <Input
                  id="mailing-contact-name"
                  data-testid="mailing-contact-name"
                  className="h-11"
                  maxLength={120}
                  value={name}
                  disabled={busy}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <Button
                type="submit"
                data-testid="mailing-contact-save"
                className="h-11"
                disabled={busy || name.trim() === (c.full_name ?? "")}
              >
                {t("common.save")}
              </Button>
            </form>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-muted-foreground">{t("mailing.columns.source")}</dt>
                <dd>{t(`mailing.sources.${c.source}`)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("mailing.columns.joined")}</dt>
                <dd>{c.joined_at ? formatDate(c.joined_at) : "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("mailing.columns.registered")}</dt>
                <dd data-testid="mailing-contact-registered">{c.registered}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("mailing.columns.attended")}</dt>
                <dd data-testid="mailing-contact-attended">{c.attended}</dd>
              </div>
            </dl>
            <section className="space-y-2">
              <h3 className="font-semibold">{t("mailing.columns.branches")}</h3>
              <div className="flex flex-wrap gap-2">
                {c.branches.map((b) => (
                  <Badge key={b.id} variant="outline">
                    {b.name}
                  </Badge>
                ))}
              </div>
            </section>
            <section className="space-y-2">
              <h3 className="font-semibold">{t("mailing.tabs.tags")}</h3>
              {(tags.data ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("mailing.tags.none")}</p>
              ) : (
                <div className="flex flex-wrap gap-x-4">
                  {(tags.data ?? []).map((tag) => (
                    <label key={tag.id} className="flex min-h-11 items-center gap-2 text-sm">
                      <Checkbox
                        data-testid="mailing-contact-tag"
                        data-tag-id={tag.id}
                        checked={on.has(tag.id)}
                        disabled={busy}
                        onCheckedChange={(v) =>
                          void run(() =>
                            tagFn({ data: { contactId: c.id, tagId: tag.id, on: v === true } }),
                          )
                        }
                      />
                      {tag.name}
                    </label>
                  ))}
                </div>
              )}
              {c.tag_history.length > 0 && (
                <ul className="space-y-1 text-xs text-muted-foreground">
                  {c.tag_history.map((h) => (
                    <li key={h.tag_id}>
                      {t("mailing.contact.tagAdded", {
                        tag: h.name,
                        name: h.added_by ?? t("common.formerMember"),
                        date: formatDate(h.added_at),
                      })}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="space-y-2">
              <h3 className="font-semibold">{t("mailing.contact.history")}</h3>
              {c.events.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("mailing.contact.noHistory")}</p>
              ) : (
                <ul className="divide-y border-y">
                  {c.events.map((e) => (
                    <li
                      key={e.event_id}
                      data-testid="mailing-contact-event"
                      data-event-id={e.event_id}
                      className="space-y-1 py-3 text-sm"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{e.title}</span>
                        <Badge variant={e.attended ? "default" : "secondary"}>
                          {t(
                            e.attended ? "mailing.contact.attended" : "mailing.contact.registered",
                          )}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {[e.starts_at ? formatDate(e.starts_at) : null, e.branch]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {e.answers.length > 0 && (
                        <dl className="mt-1 space-y-1">
                          {e.answers.map((a) => (
                            <div key={a.question_id} data-testid="mailing-contact-answer">
                              <dt className="text-xs text-muted-foreground">{a.label}</dt>
                              <dd className="break-words">
                                {answerText(a.value, t("mailing.yes"), t("mailing.no"))}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
        {error && (
          <p role="alert" data-testid="mailing-contact-error" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {c && (
          <DialogFooter className="gap-2">
            {confirmRemove ? (
              <div className="flex w-full flex-col gap-2">
                <p className="text-sm">{t("mailing.contact.removeConfirm")}</p>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" disabled={busy} onClick={() => setConfirmRemove(false)}>
                    {t("common.cancel")}
                  </Button>
                  <Button
                    variant="destructive"
                    data-testid="mailing-contact-remove-confirm"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => removeFn({ data: { id: c.id } }),
                        t("mailing.contact.removed"),
                      ).then((ok) => ok && onClose())
                    }
                  >
                    {t("mailing.contact.remove")}
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <Button
                  variant="outline"
                  data-testid="mailing-contact-close"
                  className="sm:mr-auto"
                  disabled={busy}
                  onClick={onClose}
                >
                  {t("mailing.close")}
                </Button>
                <Button
                  variant="outline"
                  data-testid="mailing-contact-remove"
                  className="border-destructive text-destructive hover:bg-destructive/10 hover:text-destructive"
                  disabled={busy}
                  onClick={() => setConfirmRemove(true)}
                >
                  {t("mailing.contact.remove")}
                </Button>
              </>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
