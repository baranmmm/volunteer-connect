import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  listBranchSettings,
  setBranchDonateUrl,
  type BranchSettings as Settings,
} from "@/lib/branch-settings.functions";
import { translateError } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const KEY = ["branch-settings"];

/**
 * Profile, for Branch Managers and Regional Directors: each managed branch's donate link, used by the thank-you and
 * "Sorry we missed you" emails (empty: the app's public donate page).
 */
export function BranchSettings() {
  const { t } = useTranslation();
  const fetchSettings = useServerFn(listBranchSettings);
  const settings = useQuery({ queryKey: KEY, queryFn: () => fetchSettings(), staleTime: 60000 });
  if (!settings.data?.length) return null;
  return (
    <section
      data-testid="profile-branch-settings"
      aria-labelledby="branch-settings-h"
      className="max-w-xl space-y-4 rounded-2xl border bg-card p-6 shadow-soft"
    >
      <div className="space-y-1">
        <h2 id="branch-settings-h" className="text-xl font-semibold">
          {t("branchSettings.title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("branchSettings.donateHelp")}</p>
      </div>
      {settings.data.map((branch) => (
        <DonateUrlForm key={branch.branch_id} branch={branch} />
      ))}
    </section>
  );
}

function DonateUrlForm({ branch }: { branch: Settings }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const save = useServerFn(setBranchDonateUrl);
  const [value, setValue] = useState(branch.donate_url ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = `branch-donate-url-${branch.branch_id}`;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const url = value.trim();
    if (url && !/^https:\/\/\S+$/.test(url)) {
      setError(t("branchSettings.invalidUrl"));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const next = await save({ data: { branchId: branch.branch_id, url } });
      qc.setQueryData<Settings[]>(KEY, (old) =>
        old?.map((b) => (b.branch_id === next.branch_id ? next : b)),
      );
      setValue(next.donate_url ?? "");
      toast.success(t("branchSettings.saved"));
    } catch (err) {
      toast.error(translateError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      noValidate
      data-testid="branch-settings-row"
      data-branch-id={branch.branch_id}
      className="space-y-2"
      onSubmit={(e) => void submit(e)}
    >
      <Label htmlFor={id}>{t("branchSettings.donateLabel", { branch: branch.name })}</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={id}
          data-testid="branch-settings-donate-url"
          type="url"
          inputMode="url"
          maxLength={500}
          placeholder="https://"
          className="h-11 min-w-0 flex-1"
          value={value}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button type="submit" data-testid="branch-settings-save" className="h-11" disabled={busy}>
          {busy ? t("common.saving") : t("common.save")}
        </Button>
      </div>
      {error && (
        <p
          id={`${id}-error`}
          role="alert"
          data-testid="branch-settings-error"
          className="text-sm text-destructive"
        >
          {error}
        </p>
      )}
    </form>
  );
}
