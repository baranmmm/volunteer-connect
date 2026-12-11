import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { deleteMailingTag, listMailingTags, saveMailingTag } from "@/lib/mailing-list.functions";
import { translateError } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** The branch's tags (any name): create, rename, delete (also removed from contacts and segments). */
export function MailingTags() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const listFn = useServerFn(listMailingTags),
    saveFn = useServerFn(saveMailingTag),
    deleteFn = useServerFn(deleteMailingTag);
  const tags = useQuery({ queryKey: ["mailing-tags"], queryFn: () => listFn() });
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError("");
    try {
      await action();
      await Promise.all(
        ["mailing-tags", "mailing-contacts", "mailing-contact", "mailing-segments"].map((key) =>
          qc.invalidateQueries({ queryKey: [key] }),
        ),
      );
      toast.success(success);
      return true;
    } catch (e) {
      setError(translateError(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => saveFn({ data: { id: null, name } }), t("mailing.tags.created")).then(
            (ok) => ok && setName(""),
          );
        }}
      >
        <Input
          data-testid="mailing-tag-name"
          aria-label={t("mailing.tags.name")}
          placeholder={t("mailing.tags.name")}
          className="h-11 sm:max-w-xs"
          maxLength={40}
          value={name}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          type="submit"
          data-testid="mailing-tag-create"
          className="h-11"
          disabled={busy || !name.trim()}
        >
          <Plus className="size-4" />
          {t("mailing.tags.create")}
        </Button>
      </form>
      {error && (
        <p role="alert" data-testid="mailing-tag-error" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {tags.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {translateError(tags.error)}
        </p>
      ) : tags.isLoading ? (
        <p className="text-muted-foreground">{t("common.loading")}</p>
      ) : !tags.data?.length ? (
        <p className="text-muted-foreground">{t("mailing.tags.none")}</p>
      ) : (
        <ul className="divide-y border-y">
          {tags.data.map((tag) => (
            <li
              key={tag.id}
              data-testid="mailing-tag-row"
              data-tag-id={tag.id}
              className="flex flex-wrap items-center gap-2 py-2"
            >
              {editing?.id === tag.id ? (
                <form
                  className="flex flex-1 gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(
                      () => saveFn({ data: { id: tag.id, name: editing.name } }),
                      t("mailing.tags.renamed"),
                    ).then((ok) => ok && setEditing(null));
                  }}
                >
                  <Input
                    data-testid="mailing-tag-rename-input"
                    aria-label={t("mailing.tags.name")}
                    className="h-11"
                    maxLength={40}
                    value={editing.name}
                    disabled={busy}
                    onChange={(e) => setEditing({ id: tag.id, name: e.target.value })}
                  />
                  <Button
                    type="submit"
                    data-testid="mailing-tag-rename-save"
                    className="h-11"
                    aria-label={t("common.save")}
                    disabled={busy || !editing.name.trim()}
                  >
                    <Check className="size-4" />
                  </Button>
                </form>
              ) : (
                <>
                  <span className="min-w-0 flex-1 break-words font-medium">{tag.name}</span>
                  <span
                    data-testid="mailing-tag-count"
                    data-count={tag.contacts ?? 0}
                    className="text-sm text-muted-foreground"
                  >
                    {t("mailing.contactsCount", { count: tag.contacts ?? 0 })}
                  </span>
                  <Button
                    variant="outline"
                    data-testid="mailing-tag-rename"
                    aria-label={t("mailing.tags.rename")}
                    disabled={busy}
                    onClick={() => setEditing({ id: tag.id, name: tag.name })}
                  >
                    <Pencil className="size-4" />
                  </Button>
                  {deleting === tag.id ? (
                    <Button
                      variant="destructive"
                      data-testid="mailing-tag-delete-confirm"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          () => deleteFn({ data: { id: tag.id } }),
                          t("mailing.tags.deleted"),
                        ).then(() => setDeleting(null))
                      }
                    >
                      {t("mailing.confirmDelete")}
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      data-testid="mailing-tag-delete"
                      aria-label={t("mailing.delete")}
                      disabled={busy}
                      onClick={() => setDeleting(tag.id)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
