import { useRef, useState, type ReactNode } from "react";
import { Info, UsersRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { EventDialog } from "@/components/events/EventDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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
 * The audiences as one compact row: branch meetings "All volunteers" | "Core team only" | "Only me"; region and
 * national meetings "Invitees and managers" | "Only me". Native radios (one tab stop, arrow keys move between them),
 * each covering its whole segment, at least 44 px high like the other inputs. Test ids: `${testId}-all`,
 * `${testId}-core`, `${testId}-private`, `${testId}-none` (the radios).
 */
export function AudienceSegments({
  name,
  testId,
  value,
  onChange,
  coreAllowed,
  branch = true,
  privateAllowed = true,
  disabled,
  labelledBy,
  describedBy,
  invalid,
}: {
  name: string;
  testId: string;
  value: MeetingAudience | null;
  onChange: (value: MeetingAudience | null) => void;
  coreAllowed: boolean;
  /** A branch meeting (the Core team choices); otherwise "Invitees and managers" or "Only me". */
  branch?: boolean | undefined;
  /** Only me can be chosen only by the meeting's creator. */
  privateAllowed?: boolean | undefined;
  disabled?: boolean | undefined;
  labelledBy?: string | undefined;
  describedBy?: string | undefined;
  invalid?: boolean | undefined;
}) {
  const { t } = useTranslation();
  const options: { value: MeetingAudience | null; key: string; label: string; off: boolean }[] =
    branch
      ? [
          { value: "all", key: "all", label: t("coreTeam.audience.all"), off: false },
          { value: "core", key: "core", label: t("coreTeam.audience.core"), off: !coreAllowed },
          {
            value: "private",
            key: "private",
            label: t("meetings.audience.private"),
            off: !privateAllowed,
          },
        ]
      : [
          { value: null, key: "none", label: t("meetings.audience.scope"), off: false },
          {
            value: "private",
            key: "private",
            label: t("meetings.audience.private"),
            off: !privateAllowed,
          },
        ];
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
      className={cn(
        "inline-flex min-h-11 w-full min-w-0 flex-wrap rounded-xl border border-input bg-card p-1 sm:w-auto",
        invalid && "border-destructive",
      )}
    >
      {options.map((o) => {
        const on = value === o.value;
        return (
          <label
            key={o.key}
            className={cn(
              "relative flex min-h-[34px] min-w-0 flex-1 items-center justify-center rounded-lg px-3 text-sm font-medium transition-colors sm:flex-none",
              "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
              on ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted",
              (o.off || disabled) && "cursor-not-allowed opacity-60 hover:bg-transparent",
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.key}
              data-testid={`${testId}-${o.key}`}
              checked={on}
              disabled={o.off || disabled}
              onChange={() => onChange(o.value)}
              className="absolute inset-0 size-full cursor-pointer appearance-none rounded-lg opacity-0 disabled:cursor-not-allowed"
            />
            <span className="truncate">{o.label}</span>
          </label>
        );
      })}
    </div>
  );
}

/**
 * A small (i) next to a label: the explanations in a tooltip on hover or keyboard focus (desktop), a popover on tap
 * (phones). Test ids: `${testId}` (button), `${testId}-content`.
 */
export function InfoTip({
  testId,
  label,
  children,
}: {
  testId: string;
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const mouse = useRef(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid={testId}
          aria-label={label}
          className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onPointerEnter={(e) => e.pointerType === "mouse" && setOpen(true)}
          onPointerLeave={(e) => e.pointerType === "mouse" && setOpen(false)}
          onPointerDown={(e) => {
            mouse.current = e.pointerType === "mouse";
          }}
          onClick={(e) => {
            // A mouse click after hovering keeps the tip open (taps and Enter toggle it).
            if (!mouse.current) return;
            e.preventDefault();
            setOpen(true);
          }}
          onFocus={(e) => e.currentTarget.matches(":focus-visible") && setOpen(true)}
          onBlur={() => setOpen(false)}
        >
          <Info className="size-4" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        data-testid={`${testId}-content`}
        side="top"
        align="start"
        className="w-72 max-w-[calc(100vw-2rem)] space-y-2 text-sm"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

/**
 * "Who is it for?": a simple choice with a default, never required (20270115090000). Branch meetings start on All
 * volunteers (an older blank meeting on Core team only, its meaning); region and national meetings on "Invitees and
 * managers". Only me (private) is offered in every scope. Test ids: `${testId}-audience` (fieldset, data-value),
 * `${testId}-audience-all|core|private|none` (radios), `${testId}-audience-info` (+ `-content`), `${testId}-audience-error`.
 */
export function MeetingAudienceField({
  testId,
  value,
  onChange,
  coreAllowed,
  branch = true,
  privateAllowed = true,
  disabled,
  error,
}: {
  testId: string;
  value: MeetingAudience | null;
  onChange: (value: MeetingAudience | null) => void;
  coreAllowed: boolean;
  branch?: boolean | undefined;
  privateAllowed?: boolean | undefined;
  disabled?: boolean | undefined;
  error?: string | undefined;
}) {
  const { t } = useTranslation();
  const errorId = error ? `${testId}-audience-error` : undefined;
  const labelId = `${testId}-audience-label`;
  return (
    <fieldset
      className="min-w-0 space-y-1.5"
      disabled={disabled}
      data-testid={`${testId}-audience`}
      data-value={value ?? ""}
    >
      <legend className="flex items-center gap-1 text-sm font-medium">
        <span id={labelId}>{t("coreTeam.audience.label")}</span>
        <InfoTip testId={`${testId}-audience-info`} label={t("coreTeam.audience.info")}>
          {branch ? (
            <>
              <p>
                <span className="font-medium">{t("coreTeam.audience.all")}:</span>{" "}
                {t("coreTeam.audience.allHint")}
              </p>
              <p>
                <span className="font-medium">{t("coreTeam.audience.core")}:</span>{" "}
                {t("coreTeam.audience.coreHint")}
              </p>
            </>
          ) : (
            <p>
              <span className="font-medium">{t("meetings.audience.scope")}:</span>{" "}
              {t("meetings.audience.scopeHint")}
            </p>
          )}
          <p>
            <span className="font-medium">{t("meetings.audience.private")}:</span>{" "}
            {t("meetings.audience.privateHint")}
          </p>
          {branch && !coreAllowed && (
            <p className="text-muted-foreground">{t("coreTeam.audience.coreNotAllowed")}</p>
          )}
        </InfoTip>
      </legend>
      <AudienceSegments
        name={`${testId}-audience`}
        testId={`${testId}-audience`}
        value={value}
        onChange={onChange}
        coreAllowed={coreAllowed}
        branch={branch}
        privateAllowed={privateAllowed}
        disabled={disabled}
        labelledBy={labelId}
        describedBy={errorId}
        invalid={!!error}
      />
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
