import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle2, Flag, RotateCcw } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { formatDate, translateError } from "@/lib/i18n";
import {
  personName,
  setMessageReportStatus,
  useMessageReports,
  useMessagesRefresh,
  useMyMessageReports,
  type MessageReport,
} from "@/lib/messages";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

// Reported messages (20261228090000_messages.sql): the reviewers (the reporter's branch BMs; if the reported person is
// one of them or there is none, the region's RDs; then the NCs) see only the reported message, who sent it and the
// note; never the conversation. Reporters see their own reports under My requests.

function ReportRow({ report, highlight }: { report: MessageReport; highlight: boolean }) {
  const { t } = useTranslation();
  const refresh = useMessagesRefresh();
  const [busy, setBusy] = useState(false);
  const deleted = t("messages.deletedUser");
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (highlight) ref.current?.scrollIntoView({ block: "center" });
  }, [highlight]);
  async function set(status: "open" | "resolved") {
    setBusy(true);
    try {
      await setMessageReportStatus(report.id, status);
      toast.success(
        t(
          status === "resolved"
            ? "messages.reports.resolvedToast"
            : "messages.reports.reopenedToast",
        ),
      );
      await refresh();
    } catch (e) {
      toast.error(translateError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <li
      ref={ref}
      data-testid="message-report-row"
      data-report-id={report.id}
      data-status={report.status}
      className={cn("space-y-2 rounded-2xl border bg-card p-4", highlight && "ring-2 ring-primary")}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Flag className="size-5 shrink-0 text-primary" aria-hidden />
        <Badge variant="secondary">{t("messages.reports.kind")}</Badge>
        <Badge variant={report.status === "open" ? "default" : "outline"}>
          {t(`messages.reports.status.${report.status}`)}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {t("messages.reports.from", {
          name: personName(report.reported_name, deleted),
          date: formatDate(report.sent_at, { dateStyle: "medium", timeStyle: "short" }),
        })}
        {report.branch ? ` · ${report.branch}` : ""}
      </p>
      <blockquote
        data-testid="message-report-body"
        className="whitespace-pre-wrap break-words rounded-xl border-l-4 bg-muted p-3 text-sm"
      >
        {report.body}
      </blockquote>
      <p className="text-sm [overflow-wrap:anywhere]">
        <span className="font-medium">
          {report.mine
            ? t("messages.reports.myNote")
            : t("messages.reports.note", { name: personName(report.reporter_name, deleted) })}
        </span>{" "}
        <span data-testid="message-report-note" className="whitespace-pre-wrap">
          {report.note}
        </span>
      </p>
      {report.can_resolve && (
        <div className="flex flex-wrap gap-2">
          {report.status === "open" ? (
            <Button
              size="sm"
              variant="outline"
              data-testid="message-report-resolve"
              disabled={busy}
              onClick={() => void set("resolved")}
            >
              <CheckCircle2 />
              {t("messages.reports.resolve")}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              data-testid="message-report-reopen"
              disabled={busy}
              onClick={() => void set("open")}
            >
              <RotateCcw />
              {t("messages.reports.reopen")}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/** Reports the caller reviews: open (To review) or resolved (Decided). Nothing when there are none. */
export function ReviewMessageReports({
  filter,
  highlight,
}: {
  filter: "open" | "resolved";
  highlight?: string | undefined;
}) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const list = useMessageReports(session?.user.id, filter, true);
  if (list.isLoading || !list.data?.length) return null;
  return (
    <section aria-labelledby={`message-reports-${filter}-h`} className="space-y-3">
      <h2 id={`message-reports-${filter}-h`} className="text-xl font-semibold">
        {t(filter === "open" ? "messages.reports.reviewOpen" : "messages.reports.reviewResolved")}
      </h2>
      <ul className="space-y-3">
        {list.data.map((r) => (
          <ReportRow key={r.id} report={r} highlight={r.id === highlight} />
        ))}
      </ul>
    </section>
  );
}

/** The caller's own reports (My requests). Nothing when there are none. */
export function MyMessageReports() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const list = useMyMessageReports(session?.user.id);
  if (list.isLoading || !list.data?.length) return null;
  return (
    <section aria-labelledby="my-message-reports-h" className="space-y-3">
      <h2 id="my-message-reports-h" className="text-xl font-semibold">
        {t("messages.reports.mine")}
      </h2>
      <ul className="space-y-3">
        {list.data.map((r) => (
          <ReportRow key={r.id} report={r} highlight={false} />
        ))}
      </ul>
    </section>
  );
}
