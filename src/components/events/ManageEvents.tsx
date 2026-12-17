import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { managedGroups, type ManagedGroup } from "@/lib/browse-events";
import type { HubEvent } from "@/lib/event-rules";
import { useEventCovers } from "@/lib/use-event-covers";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { EventListItem } from "@/components/events/EventListItem";

const STEP = 20;

/**
 * /events for those who can create events: the events the page's list leaves out (drafts, cancelled and past ones), as
 * on the Calendar and with its cards. One slim row of buttons; a group opens below it.
 */
export function ManageEvents({
  events,
  cardActions,
}: {
  events: HubEvent[];
  /** useEventPageActions: the attendee list and Duplicate. */
  cardActions: (event: HubEvent) => ReactNode;
}) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const [open, setOpen] = useState<ManagedGroup | null>(null);
  const [limit, setLimit] = useState(STEP);
  const { now, groups } = useMemo(() => {
    const now = new Date();
    return { now, groups: managedGroups(events, now) };
  }, [events]);
  const current = open ? groups[open] : [];
  const shown = current.slice(0, limit);
  const covers = useEventCovers(shown, session?.user.id);
  const keys = (["drafts", "cancelled", "past"] as const).filter((key) => groups[key].length);
  if (!keys.length) return null;
  return (
    <section data-testid="events-manage" aria-label={t("manageEvents.title")} className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {keys.map((key) => (
          <Button
            key={key}
            type="button"
            size="sm"
            variant={open === key ? "secondary" : "outline"}
            data-testid={`events-manage-${key}`}
            data-count={groups[key].length}
            aria-expanded={open === key}
            className="h-11 sm:h-9"
            onClick={() => {
              setLimit(STEP);
              setOpen(open === key ? null : key);
            }}
          >
            {t(`manageEvents.${key}`)} ({groups[key].length})
            <ChevronDown
              aria-hidden
              className={cn("transition-transform", open === key && "rotate-180")}
            />
          </Button>
        ))}
      </div>
      {shown.length > 0 && (
        <div data-testid="events-manage-list" data-group={open} className="space-y-3">
          {shown.map((e) => (
            <EventListItem
              key={e.id}
              event={e}
              now={now}
              coverUrl={covers.get(e.id)}
              actions={cardActions(e)}
            />
          ))}
          {current.length > shown.length && (
            <Button
              variant="outline"
              className="h-11"
              data-testid="events-manage-more"
              onClick={() => setLimit(limit + STEP)}
            >
              {t("manageEvents.showMore")}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
