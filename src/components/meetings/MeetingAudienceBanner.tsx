import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { ChevronDown, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { formatDate, translateError } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import type { MeetingAudience, MeetingNeedingAudience } from "@/lib/meetings";
import { listMeetingsNeedingAudience, setMeetingAudience } from "@/lib/meetings.functions";
import { ConfirmStep } from "./CoreTeamParts";

/**
 * Managers (Branch Managers, Regional Directors): branch meetings made before "Who is it for?" existed. Until someone
 * chooses, they count as Core team only. A quick list sets each one; Core team only with invitees who are not in the
 * Core team asks before removing them (set_meeting_audience lists them and changes nothing until confirmed).
 *
 * Test ids: `meetings-audience-banner` (data-count), `meetings-audience-toggle` (aria-expanded),
 * `meetings-audience-row` (data-meeting-id), `meetings-audience-row-all`, `meetings-audience-row-core`,
 * `meetings-audience-remove` (+ `-names`, `-confirm`, `-cancel`).
 */
export function MeetingAudienceBanner() {
  const { t } = useTranslation();
  const { session, isManager } = useAuth();
  const uid = session?.user.id;
  const qc = useQueryClient();
  const fetchList = useServerFn(listMeetingsNeedingAudience);
  const setAudience = useServerFn(setMeetingAudience);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ meeting: MeetingNeedingAudience; names: string[] } | null>(null);
  const query = useQuery({
    queryKey: ["meetings-needing-audience", uid],
    queryFn: () => fetchList(),
    enabled: !!uid && isManager,
    staleTime: 30000,
  });
  const list = query.data ?? [];
  if (!isManager || list.length === 0) return null;

  async function choose(
    m: MeetingNeedingAudience,
    audience: MeetingAudience,
    removeOthers = false,
  ) {
    setBusy(m.id);
    try {
      const result = await setAudience({ data: { id: m.id, audience, removeOthers } });
      if (!result.ok) {
        setAsk({
          meeting: m,
          names: (result.not_core ?? []).map((p) => p.full_name ?? t("common.formerMember")),
        });
        return;
      }
      setAsk(null);
      toast.success(t("coreTeam.banner.saved", { title: m.title }));
      await Promise.all(
        ["meetings-needing-audience", "meetings", "meeting", "events", "tasks", "task-sources"].map(
          (key) => qc.invalidateQueries({ queryKey: [key] }),
        ),
      );
    } catch (e) {
      toast.error(translateError(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section
      data-testid="meetings-audience-banner"
      data-count={list.length}
      aria-labelledby="meetings-audience-heading"
      className="min-w-0 rounded-lg border border-status-draft-border bg-status-draft-bg p-3 sm:p-4"
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="meetings-audience-heading" className="flex items-center gap-2 font-semibold">
            <UsersRound className="size-4 shrink-0" aria-hidden />
            {t("coreTeam.banner.title", { count: list.length })}
          </h2>
          <p className="text-sm text-muted-foreground">{t("coreTeam.banner.text")}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="h-11 shrink-0"
          data-testid="meetings-audience-toggle"
          aria-expanded={open}
          aria-controls="meetings-audience-list"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? t("coreTeam.banner.hide") : t("coreTeam.banner.open")}
          <ChevronDown
            className={cn("size-4 transition-transform", open && "rotate-180")}
            aria-hidden
          />
        </Button>
      </div>
      {open && (
        <ul id="meetings-audience-list" className="mt-3 grid min-w-0 grid-cols-1 gap-2">
          {list.map((m) => (
            <li
              key={m.id}
              data-testid="meetings-audience-row"
              data-meeting-id={m.id}
              className="flex min-w-0 flex-col gap-2 rounded-md border bg-background p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <Link
                  to="/meetings/$id"
                  params={{ id: m.id }}
                  className="font-medium hover:text-primary [overflow-wrap:anywhere]"
                >
                  {m.title}
                </Link>
                <p className="text-xs text-muted-foreground">
                  {formatDate(m.starts_at, { dateStyle: "medium", timeZone: "Europe/London" })}
                  {m.branch ? ` · ${m.branch}` : ""} ·{" "}
                  {t("coreTeam.banner.counts", { invitees: m.invitee_count, tasks: m.task_count })}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="h-11"
                  data-testid="meetings-audience-row-all"
                  disabled={busy !== null}
                  onClick={() => void choose(m, "all")}
                >
                  {t("coreTeam.audience.all")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11"
                  data-testid="meetings-audience-row-core"
                  disabled={busy !== null}
                  onClick={() => void choose(m, "core")}
                >
                  {t("coreTeam.audience.core")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmStep
        open={!!ask}
        testId="meetings-audience-remove"
        title={t("coreTeam.removeInvitees.title")}
        confirmLabel={t("coreTeam.removeInvitees.confirm")}
        busy={busy !== null}
        onClose={() => setAsk(null)}
        onConfirm={() => {
          if (ask) void choose(ask.meeting, "core", true);
        }}
      >
        <p>{t("coreTeam.removeInvitees.text")}</p>
        <ul className="list-disc pl-5 text-foreground" data-testid="meetings-audience-remove-names">
          {(ask?.names ?? []).map((name, i) => (
            <li key={`${i}-${name}`}>{name}</li>
          ))}
        </ul>
      </ConfirmStep>
    </section>
  );
}
