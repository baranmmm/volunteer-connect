import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { useHydrated } from "@/lib/use-hydrated";
import { toast } from "@/lib/toast";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { PasswordInput, MIN_PASSWORD_LENGTH } from "@/components/app/PasswordInput";
import { Label } from "@/components/ui/label";
import { PublicTopBar } from "@/components/public/PublicTopBar";
import { PublicFooter } from "@/components/public/PublicFooter";
import { useTranslation } from "react-i18next";
import { translateError } from "@/lib/i18n";

export const Route = createFileRoute("/reset-password")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Set a new password · Dialogue Society Platform" },
      { name: "description", content: "Choose a new password for your volunteer account." },
      { property: "og:title", content: "Set a new password · Dialogue Society Platform" },
      { property: "og:description", content: "Choose a new password for your volunteer account." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ResetPassword,
});

function ResetPassword() {
  const hydrated = useHydrated();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const mismatch = confirm.length > 0 && password !== confirm;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (password !== confirm) return;
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) {
      toast.error(translateError(error));
      return;
    }
    toast.success(t("auth.passwordUpdated"));
    navigate({ to: "/dashboard", replace: true });
  }
  return (
    <div className="min-h-screen bg-background">
      <PublicTopBar />
      <div className="flex justify-center px-5 py-12 sm:py-16">
        <form method="post" onSubmit={submit} className="w-full max-w-md space-y-5">
          <h1 className="text-3xl font-bold">{t("auth.setNewTitle")}</h1>
          <div className="space-y-2">
            <Label htmlFor="password">{t("auth.newPassword")}</Label>
            <PasswordInput
              data-testid="auth-password-input"
              id="password"
              name="password"
              autoComplete="new-password"
              minLength={MIN_PASSWORD_LENGTH}
              required
              aria-describedby="password-help"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-12 rounded-xl"
            />
            <p id="password-help" className="text-sm text-muted-foreground">
              {t("auth.passwordHelp", { count: MIN_PASSWORD_LENGTH })}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirm">{t("auth.confirmPassword")}</Label>
            <PasswordInput
              data-testid="auth-confirm-password-input"
              id="confirm"
              name="confirm"
              autoComplete="new-password"
              required
              aria-invalid={mismatch}
              aria-describedby={mismatch ? "confirm-error" : undefined}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="h-12 rounded-xl"
            />
            {mismatch && (
              <p
                data-testid="auth-error-message"
                id="confirm-error"
                role="alert"
                className="text-sm font-medium text-destructive"
              >
                {t("auth.passwordsDontMatch")}
              </p>
            )}
          </div>
          <Button
            data-testid="auth-submit-button"
            type="submit"
            size="lg"
            className="h-12 w-full rounded-xl"
            disabled={busy || !hydrated || password !== confirm}
          >
            {t("auth.updatePassword")}
          </Button>
        </form>
      </div>
      <PublicFooter />
    </div>
  );
}
