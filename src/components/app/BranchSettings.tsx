import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  BRANCH_PUBLIC_FIELDS,
  listBranchSettings,
  setBranchDonateUrl,
  setBranchPublicInfo,
  type BranchPublicField,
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
        <div key={branch.branch_id} className="space-y-6">
          <DonateUrlForm branch={branch} />
          <PublicInfoForm branch={branch} />
        </div>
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

const LABEL: Record<BranchPublicField, string> = {
  charity_number: "branchSettings.charityLabel",
  contact_email: "branchSettings.emailLabel",
  facebook_url: "branchSettings.facebookLabel",
  instagram_url: "branchSettings.instagramLabel",
  x_url: "branchSettings.xLabel",
  youtube_url: "branchSettings.youtubeLabel",
  linkedin_url: "branchSettings.linkedinLabel",
};
const HOSTS: Partial<Record<BranchPublicField, RegExp>> = {
  facebook_url: /^https:\/\/([a-z0-9-]+\.)*facebook\.com(\/\S*)?$/i,
  instagram_url: /^https:\/\/([a-z0-9-]+\.)*instagram\.com(\/\S*)?$/i,
  x_url: /^https:\/\/([a-z0-9-]+\.)*(x|twitter)\.com(\/\S*)?$/i,
  youtube_url: /^https:\/\/(([a-z0-9-]+\.)*youtube\.com|youtu\.be)(\/\S*)?$/i,
  linkedin_url: /^https:\/\/([a-z0-9-]+\.)*linkedin\.com(\/\S*)?$/i,
};

/** The form's own check (the database checks again): the error key of a field, or null. */
function fieldError(field: BranchPublicField, value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (field === "charity_number")
    return /^[A-Za-z0-9][A-Za-z0-9 /-]{0,29}$/.test(v) ? null : "branchSettings.invalidCharity";
  if (field === "contact_email")
    return /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v) ? null : "branchSettings.invalidEmail";
  return HOSTS[field]!.test(v) ? null : "branchSettings.invalidSocial";
}

/** The home page details of one branch: charity number, contact email and social links (empty: not shown). */
function PublicInfoForm({ branch }: { branch: Settings }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const save = useServerFn(setBranchPublicInfo);
  const initial = () =>
    Object.fromEntries(BRANCH_PUBLIC_FIELDS.map((f) => [f, branch[f] ?? ""])) as Record<
      BranchPublicField,
      string
    >;
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<BranchPublicField, string>>>({});
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const found: Partial<Record<BranchPublicField, string>> = {};
    for (const f of BRANCH_PUBLIC_FIELDS) {
      const key = fieldError(f, values[f]);
      if (key) found[f] = key;
    }
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const info = Object.fromEntries(
        BRANCH_PUBLIC_FIELDS.map((f) => [f, values[f].trim()]),
      ) as Record<BranchPublicField, string>;
      const next = await save({ data: { branchId: branch.branch_id, info } });
      qc.setQueryData<Settings[]>(KEY, (old) =>
        old?.map((b) => (b.branch_id === next.branch_id ? next : b)),
      );
      setValues(
        Object.fromEntries(BRANCH_PUBLIC_FIELDS.map((f) => [f, next[f] ?? ""])) as Record<
          BranchPublicField,
          string
        >,
      );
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
      data-testid="branch-settings-public"
      data-branch-id={branch.branch_id}
      className="space-y-3 border-t pt-4"
      onSubmit={(e) => void submit(e)}
    >
      <div className="space-y-1">
        <h3 className="font-semibold">
          {t("branchSettings.publicTitle", { branch: branch.name })}
        </h3>
        <p className="text-sm text-muted-foreground">{t("branchSettings.publicHelp")}</p>
      </div>
      {BRANCH_PUBLIC_FIELDS.map((f) => {
        const id = `branch-${f}-${branch.branch_id}`;
        const error = errors[f];
        return (
          <div key={f} className="space-y-1.5">
            <Label htmlFor={id}>{t(LABEL[f])}</Label>
            <Input
              id={id}
              data-testid={`branch-settings-${f.replace(/_/g, "-")}`}
              type={f === "contact_email" ? "email" : f === "charity_number" ? "text" : "url"}
              inputMode={f === "contact_email" ? "email" : f === "charity_number" ? "text" : "url"}
              maxLength={f === "charity_number" ? 30 : f === "contact_email" ? 254 : 500}
              placeholder={f === "charity_number" || f === "contact_email" ? undefined : "https://"}
              className="h-11"
              value={values[f]}
              aria-invalid={!!error}
              aria-describedby={error ? `${id}-error` : undefined}
              onChange={(e) => setValues((v) => ({ ...v, [f]: e.target.value }))}
            />
            {error && (
              <p
                id={`${id}-error`}
                role="alert"
                data-testid="branch-settings-public-error"
                className="text-sm text-destructive"
              >
                {t(error)}
              </p>
            )}
          </div>
        );
      })}
      <Button
        type="submit"
        data-testid="branch-settings-public-save"
        className="h-11"
        disabled={busy}
      >
        {busy ? t("common.saving") : t("common.save")}
      </Button>
    </form>
  );
}
