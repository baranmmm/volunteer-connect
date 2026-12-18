import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { UsersRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { getMeetingAudienceCount } from "@/lib/meetings.functions";

/**
 * Who an All volunteers / Core team only branch meeting includes (20270118090000): "All 14 volunteers of Medway will
 * be invited" (a new meeting, or an audience change) or "... can see it" (the meeting as saved). The count comes from
 * get_meeting_audience_count (the caller not counted) unless the meeting page already has it.
 */
export function MeetingAudienceReach({
  testId,
  branchId,
  branchName,
  audience,
  verb,
  count: known,
}: {
  testId: string;
  branchId: string | null;
  branchName: string | null;
  audience: "all" | "core";
  verb: "invite" | "see";
  count?: number | null | undefined;
}) {
  const { t } = useTranslation();
  const fetchCount = useServerFn(getMeetingAudienceCount);
  const query = useQuery({
    queryKey: ["meeting-audience-count", branchId, audience],
    queryFn: () => fetchCount({ data: { branchId: branchId!, audience } }),
    enabled: known == null && !!branchId,
    staleTime: 60000,
  });
  const count = known ?? query.data;
  if (typeof count !== "number") return null;
  const branch = branchName ?? "—";
  return (
    <p
      data-testid={testId}
      data-count={count}
      data-audience={audience}
      className="flex min-w-0 items-start gap-1.5 text-sm text-muted-foreground"
    >
      <UsersRound className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {count === 0
          ? t("meetings.reach.none", { branch })
          : t(`meetings.reach.${verb}_${audience}`, { count, branch })}
      </span>
    </p>
  );
}
