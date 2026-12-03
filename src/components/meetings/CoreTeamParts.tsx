import type { ReactNode } from "react";
import { UsersRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { EventDialog } from "@/components/events/EventDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import type { MeetingAudience } from "@/lib/meetings";
import { cn } from "@/lib/utils";

/**
 * Core team (20261226090100): a branch-level group of volunteers and trustees set by their managers. Neutral wording
 * only. "Core team only" meetings, with their decisions and tasks, are seen only by invited Core team members, the
 * meeting's managers and the branch's trustees; the database enforces it.
 */

/** "Core team" on a meeting (lists, the meeting page) or a person (Users page). Text and icon, never colour alone. */
export function CoreTeamBadge({
  testId,
  className,
}: {
  testId: string;
  className?: string | undefined;
}) {
  const { t } = useTranslation();
  return (
    <Badge
      variant="outline"
      data-testid={testId}
      className={cn(
        "shrink-0 gap-1 border-primary/40 bg-primary/5 font-medium text-foreground",
        className,
      )}
    >
      <UsersRound className="size-3.5" aria-hidden />
      {t("coreTeam.badge")}
    </Badge>
  );
}

/**
 * May the signed-in person hold a Core team only meeting? Branch Managers and Regional Directors, and volunteers in
 * their branch's Core team (the database checks it again: core_eligible).
 */
export function useCoreTeamAllowed() {
  const { profile, roles } = useAuth();
  return (
    roles.includes("branch_manager") ||
    roles.includes("regional_director") ||
    (roles.includes("volunteer") && !!profile?.core_team)
  );
}

/**
 * "Who is it for?" on a branch meeting: All volunteers or Core team only, required, nothing chosen by default.
 * Test ids: `${testId}-audience` (fieldset), `${testId}-audience-all`, `${testId}-audience-core` (radios),
 * `${testId}-audience-error`.
 */
export function MeetingAudienceField({
  testId,
  value,
  onChange,
  coreAllowed,
  disabled,
  error,
}: {
  testId: string;
  value: MeetingAudience | null;
  onChange: (value: MeetingAudience) => void;
  coreAllowed: boolean;
  disabled?: boolean | undefined;
  error?: string | undefined;
}) {
  const { t } = useTranslation();
  const errorId = error ? `${testId}-audience-error` : undefined;
  const options: { value: MeetingAudience; label: string; hint: string; off: boolean }[] = [
    {
      value: "all",
      label: t("coreTeam.audience.all"),
      hint: t("coreTeam.audience.allHint"),
      off: false,
    },
    {
      value: "core",
      label: t("coreTeam.audience.core"),
      hint: coreAllowed ? t("coreTeam.audience.coreHint") : t("coreTeam.audience.coreNotAllowed"),
      off: !coreAllowed,
    },
  ];
  return (
    <fieldset
      className="min-w-0 space-y-2"
      disabled={disabled}
      data-testid={`${testId}-audience`}
      data-value={value ?? ""}
      aria-describedby={errorId}
      aria-invalid={!!error}
    >
      <legend className="mb-1.5 text-sm font-medium">{t("coreTeam.audience.label")} *</legend>
      <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "flex min-h-11 min-w-0 cursor-pointer items-start gap-2 rounded-md border p-3 text-sm",
              value === o.value && "border-primary bg-primary/5",
              o.off && "cursor-not-allowed opacity-70",
            )}
          >
            <input
              type="radio"
              name={`${testId}-audience`}
              className="mt-0.5 size-4 shrink-0"
              data-testid={`${testId}-audience-${o.value}`}
              checked={value === o.value}
              disabled={o.off}
              aria-required
              onChange={() => onChange(o.value)}
            />
            <span className="min-w-0">
              <span className="block font-medium">{o.label}</span>
              <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {o.hint}
              </span>
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p
          id={errorId}
          data-testid={`${testId}-audience-error`}
          role="alert"
          className="text-sm text-destructive"
        >
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** A yes/no step before a change that cannot be taken back quietly (remove invitees, open decisions to everyone). */
export function ConfirmStep({
  open,
  title,
  children,
  confirmLabel,
  busy,
  onConfirm,
  onClose,
  testId,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  busy?: boolean | undefined;
  onConfirm: () => void;
  onClose: () => void;
  testId: string;
}) {
  const { t } = useTranslation();
  return (
    <EventDialog
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={title}
      testId={testId}
    >
      <div className="space-y-3 text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {children}
      </div>
      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="outline"
          className="h-11"
          data-testid={`${testId}-cancel`}
          disabled={busy}
          onClick={onClose}
        >
          {t("common.cancel")}
        </Button>
        <Button
          type="button"
          className="h-11"
          data-testid={`${testId}-confirm`}
          disabled={busy}
          onClick={onConfirm}
        >
          {busy ? t("common.saving") : confirmLabel}
        </Button>
      </div>
    </EventDialog>
  );
}
