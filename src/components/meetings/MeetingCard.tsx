import { Link } from "@tanstack/react-router";
import { CalendarDays, Lock, MailOpen, MapPin, Repeat, UsersRound, Video } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BranchName } from "@/components/app/BranchName";
import { Badge } from "@/components/ui/badge";
import { cancelledTitle } from "@/components/events/event-status-styles";
import { useWorkScopes } from "@/components/work/use-work-scopes";
import { cn } from "@/lib/utils";
import { meetingCoreOnly, meetingPlacePending, meetingPrivate, type Meeting } from "@/lib/meetings";
import { MeetingStatusBadge } from "./MeetingStatusBadge";
import { ItemTypeChip } from "@/components/app/ItemType";
import { meetingItemType } from "@/lib/item-types";
import { meetingWhen } from "./meeting-ui";

/** Scope text of a meeting: "National", or the region/branch name (one line, cut with a tooltip). */
export function MeetingScope({ meeting, className }: { meeting: Meeting; className?: string }) {
  const { t } = useTranslation();
  if (meeting.scope === "national")
    return <span className={className}>{t("work.scope.national")}</span>;
  const name = (meeting.scope === "branch" ? meeting.branch : meeting.region) ?? "—";
  return <BranchName name={name} {...(className ? { className } : {})} />;
}

/**
 * One meeting in a list. Online meetings only say "Online": the link is shown on the detail page only. The scope is
 * shown only to users with more than one possible scope (useWorkScopes().single hides it).
 */
export function MeetingCard({
  meeting,
  testId = "meeting-card",
  compact = false,
}: {
  meeting: Meeting;
  testId?: string;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const { single } = useWorkScopes();
  const coreOnly = meetingCoreOnly(meeting);
  const type = meetingItemType(coreOnly);
  return (
    <Link
      to="/meetings/$id"
      params={{ id: meeting.id }}
      data-testid={testId}
      data-meeting-id={meeting.id}
      data-status={meeting.status}
      data-item-type={type}
      className="item-accent block min-w-0 rounded-lg border p-3 transition-colors hover:border-primary focus-visible:ring-2 focus-visible:ring-ring sm:p-4"
    >
      <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
        <CalendarDays className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 [overflow-wrap:anywhere]">{meetingWhen(meeting)}</span>
      </p>
      <p
        className={cn("mt-0.5 truncate font-semibold", cancelledTitle(meeting.status))}
        title={meeting.title}
        data-testid={`${testId}-title`}
      >
        {meeting.title}
      </p>
      <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
        {/* The type chip; Core team only meetings keep the `-core` test id on it. */}
        {coreOnly ? (
          <span data-testid={`${testId}-core`} className="inline-flex shrink-0">
            <ItemTypeChip type={type} />
          </span>
        ) : (
          <ItemTypeChip type={type} />
        )}
        {meetingPrivate(meeting) && (
          <span data-testid={`${testId}-private`} className="inline-flex items-center gap-1">
            <Lock className="size-3.5" aria-hidden />
            {t("meetings.audience.private")}
          </span>
        )}
        {meetingPlacePending(meeting) ? (
          // No place yet: "Location to be confirmed" / "Link will be shared before the meeting".
          <span
            data-testid={`${testId}-place-pending`}
            data-pending={meetingPlacePending(meeting)}
            className="inline-flex min-w-0 max-w-full items-center gap-1"
          >
            {meeting.location_type === "online" ? (
              <Video className="size-4 shrink-0" aria-hidden />
            ) : (
              <MapPin className="size-4 shrink-0" aria-hidden />
            )}
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {t(`meetings.place.pending.${meetingPlacePending(meeting)}`)}
            </span>
          </span>
        ) : meeting.location_type === "online" ? (
          <span className="inline-flex shrink-0 items-center gap-1">
            <Video className="size-4" aria-hidden />
            {t("meetings.place.online")}
          </span>
        ) : (
          meeting.location && (
            <span className="inline-flex min-w-0 max-w-full items-center gap-1">
              <MapPin className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 truncate" title={meeting.location}>
                {meeting.location}
              </span>
            </span>
          )
        )}
        <MeetingStatusBadge status={meeting.status} testId={`${testId}-status`} />
        {meeting.series_id && (
          <span
            data-testid="meeting-card-recurring"
            className="inline-flex shrink-0 items-center gap-1"
            title={t("meetings.series.recurring")}
          >
            <Repeat className="size-4" aria-hidden />
            <span className={compact ? "sr-only" : undefined}>
              {meeting.series_position && meeting.series_count
                ? t("meetings.series.position", {
                    n: meeting.series_position,
                    total: meeting.series_count,
                  })
                : t("meetings.series.recurring")}
            </span>
          </span>
        )}
        {/* Included by the audience rule, not invited by name: the audience instead of "Invited". */}
        {meeting.included && !meeting.invited && (
          <Badge
            variant="secondary"
            data-testid={`${testId}-included`}
            data-audience={meeting.audience ?? ""}
            className="shrink-0 gap-1"
          >
            <UsersRound className="size-3.5" aria-hidden />
            {t(meeting.audience === "core" ? "meetings.included.core" : "meetings.included.all")}
          </Badge>
        )}
        {meeting.invited && (
          <Badge variant="secondary" data-testid={`${testId}-invited`} className="shrink-0 gap-1">
            <MailOpen className="size-3.5" aria-hidden />
            {t("meetings.invited")}
          </Badge>
        )}
        {!compact && !single && (
          <span className="flex min-w-0 max-w-full" data-testid={`${testId}-scope`}>
            <MeetingScope meeting={meeting} />
          </span>
        )}
      </div>
    </Link>
  );
}
