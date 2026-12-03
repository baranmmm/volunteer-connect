import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { MessageSquare, Send } from "lucide-react";
import { pageHead } from "@/components/app/head";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth";
import { useFollowedBranches } from "@/lib/followed-branches";
import {
  CONTACT_LIMITS,
  submitContactMessage,
  useContactRefresh,
  validateContact,
  type ContactErrors,
  type ContactInput,
} from "@/lib/contact-messages";
import { translateError } from "@/lib/i18n";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_app/contact")({
  ssr: false,
  head: () => pageHead("Contact us", "Send a message to a Dialogue Society branch team."),
  component: ContactPage,
});

/**
 * Contact us: a message to one of the branches the person follows (their own branch included). Their name and email
 * go with it from the account; the thread continues in Messages.
 */
function ContactPage() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const navigate = useNavigate();
  const refresh = useContactRefresh();
  const followed = useFollowedBranches(session?.user.id);
  const branches = followed.data ?? [];
  const [input, setInput] = useState<ContactInput>({ branch_id: "", subject: "", body: "" });
  const [errors, setErrors] = useState<ContactErrors>({});
  const [busy, setBusy] = useState(false);
  // One branch: chosen already. Several: the person picks one.
  const branchId = input.branch_id || (branches.length === 1 ? branches[0]!.branch_id : "");
  const set = (key: keyof ContactInput) => (value: string) =>
    setInput((v) => ({ ...v, [key]: value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const data = { ...input, branch_id: branchId };
    const found = validateContact(data);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const id = await submitContactMessage(data);
      toast.success(t("contact.sent"));
      await refresh();
      // The thread continues in Messages (with the branch team as the other side).
      if (id) void navigate({ to: "/messages/$id", params: { id } });
      else void navigate({ to: "/messages" });
    } catch (err) {
      toast.error(translateError(err));
    } finally {
      setBusy(false);
    }
  }

  const error = (key: keyof ContactInput) =>
    errors[key] && (
      <p
        role="alert"
        data-testid={`contact-form-${key}-error`}
        className="text-sm text-destructive"
      >
        {t(errors[key]!)}
      </p>
    );

  return (
    <div data-testid="contact-page" className="max-w-2xl space-y-6">
      <header className="space-y-2">
        <h1 className="flex items-center gap-3 text-3xl font-bold">
          <MessageSquare className="size-7 text-primary" aria-hidden />
          {t("contact.title")}
        </h1>
        <p className="text-muted-foreground">{t("contact.intro")}</p>
      </header>
      {followed.isLoading ? (
        <p className="text-muted-foreground">{t("common.loading")}</p>
      ) : !branches.length ? (
        <p data-testid="contact-no-branch" className="text-muted-foreground">
          {t("contact.noBranch")}
        </p>
      ) : (
        <form
          data-testid="contact-form"
          onSubmit={(e) => void submit(e)}
          noValidate
          className="space-y-4 rounded-2xl border bg-card p-4 sm:p-6"
        >
          <div className="space-y-1.5">
            <Label htmlFor="contact-form-branch">{t("contact.fields.branch")} *</Label>
            <select
              id="contact-form-branch"
              data-testid="contact-form-branch"
              value={branchId}
              aria-required
              aria-invalid={!!errors.branch_id}
              onChange={(e) => set("branch_id")(e.target.value)}
              className="h-11 w-full rounded-xl border border-input bg-card px-3 text-base"
            >
              {branches.length > 1 && (
                <option value="" disabled>
                  {t("contact.chooseBranch")}
                </option>
              )}
              {branches.map((b) => (
                <option key={b.branch_id} value={b.branch_id}>
                  {b.name}
                </option>
              ))}
            </select>
            {error("branch_id")}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="contact-form-subject">{t("contact.fields.subject")} *</Label>
            <Input
              id="contact-form-subject"
              data-testid="contact-form-subject"
              value={input.subject}
              maxLength={CONTACT_LIMITS.subject}
              aria-required
              aria-invalid={!!errors.subject}
              aria-describedby="contact-form-subject-count"
              onChange={(e) => set("subject")(e.target.value)}
              className="h-11"
            />
            <p id="contact-form-subject-count" className="text-xs text-muted-foreground">
              {t("contact.counter", {
                count: input.subject.length,
                max: CONTACT_LIMITS.subject,
              })}
            </p>
            {error("subject")}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="contact-form-body">{t("contact.fields.body")} *</Label>
            <Textarea
              id="contact-form-body"
              data-testid="contact-form-body"
              value={input.body}
              maxLength={CONTACT_LIMITS.body}
              rows={8}
              aria-required
              aria-invalid={!!errors.body}
              aria-describedby="contact-form-body-count"
              onChange={(e) => set("body")(e.target.value)}
            />
            <p id="contact-form-body-count" className="text-xs text-muted-foreground">
              {t("contact.counter", { count: input.body.length, max: CONTACT_LIMITS.body })}
            </p>
            {error("body")}
          </div>
          <p data-testid="contact-form-privacy" className="text-sm text-muted-foreground">
            {t("contact.privacy")}
          </p>
          <Button
            type="submit"
            data-testid="contact-form-submit"
            disabled={busy}
            className="h-11 w-full sm:w-auto"
          >
            <Send />
            {t("contact.send")}
          </Button>
        </form>
      )}
    </div>
  );
}
