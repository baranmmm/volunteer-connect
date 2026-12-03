import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { Gavel } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { listTaskSources } from "@/lib/tasks.functions";
import { decisionsById, type DecisionSource } from "@/lib/task-grouping";
import { formatDate } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/**
 * The decisions behind tasks (text, meeting, date, the later meetings it was carried into), from the same cached
 * read as the Meeting grouping (list_task_sources; decision texts through RLS). Empty until loaded or when it fails.
 */
export function useTaskDecisions(enabled = true) {
  const { session } = useAuth();
  const uid = session?.user.id;
  const fetchSources = useServerFn(listTaskSources);
  const sources = useQuery({
    queryKey: ["task-sources", uid],
    queryFn: () => fetchSources(),
    enabled: !!uid && enabled,
    staleTime: 60_000,
  });
  return { sources, decisions: sources.data ? decisionsById(sources.data) : EMPTY };
}
const EMPTY = new Map<string, DecisionSource>();

const meetingDate = (iso: string) =>
  formatDate(iso, { weekday: "short", day: "numeric", month: "short", year: "numeric" });

/**
 * The decision a task comes from: its text (the agenda item when the text could not be read), the meeting (title,
 * date) and, when carried, "Also in: …". Used in the row popover and the task panel (`testId` prefixes the parts).
 */
export function DecisionDetails({
  decision,
  testId,
  className,
}: {
  decision: DecisionSource;
  testId: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const also = decision.also_in ?? [];
  return (
    <div className={cn("min-w-0 space-y-1 text-sm", className)}>
      <p data-testid={`${testId}-text`} className="whitespace-pre-line break-words">
        {t("tasks.panel.decision", { text: decision.text?.trim() || decision.agenda_item })}
      </p>
      <p data-testid={`${testId}-meeting`} className="text-xs text-muted-foreground">
        {t("tasks.decisionInfo.meeting", {
          title: decision.meeting,
          date: meetingDate(decision.starts_at),
        })}
      </p>
      {also.length > 0 && (
        <p
          data-testid={`${testId}-also-in`}
          data-count={also.length}
          className="text-xs text-muted-foreground"
        >
          {t("tasks.alsoIn", {
            meetings: also
              .map(
                (m) =>
                  `${m.meeting}, ${formatDate(m.starts_at, { day: "numeric", month: "short" })}`,
              )
              .join("; "),
          })}
        </p>
      )}
    </div>
  );
}

/**
 * A small icon next to a task's title when it comes from a meeting decision: hover (mouse) or tap/click/Enter shows
 * the decision, the meeting and "Also in". Sits above the row's stretched open button (relative z-10).
 */
export function DecisionInfoButton({
  decision,
  taskTitle,
  className,
}: {
  decision: DecisionSource;
  taskTitle: string;
  /** Extra classes for the icon button (the list uses a lighter colour). */
  className?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // Opened by hovering: a click keeps it open (instead of toggling it shut under the pointer).
  // Leaving waits a moment, so the pointer can move from the icon onto the popover.
  const hovering = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hover = (on: boolean) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    hovering.current = on;
    if (on) setOpen(true);
    else timer.current = setTimeout(() => setOpen(false), 150);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="tasks-row-decision-info"
          data-decision-id={decision.id}
          aria-label={t("tasks.decisionInfo.open", { title: taskTitle })}
          onPointerEnter={(e) => e.pointerType === "mouse" && hover(true)}
          onPointerLeave={(e) => e.pointerType === "mouse" && hover(false)}
          onClick={(e) => hovering.current && open && e.preventDefault()}
          className={cn(
            "relative z-10 inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-inherit",
            className,
          )}
        >
          <Gavel aria-hidden className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 max-w-[calc(100vw-2rem)] p-3"
        data-testid="tasks-row-decision-popover"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onPointerEnter={(e) => e.pointerType === "mouse" && hover(true)}
        onPointerLeave={(e) => e.pointerType === "mouse" && hover(false)}
      >
        <DecisionDetails decision={decision} testId="tasks-row-decision" />
      </PopoverContent>
    </Popover>
  );
}
