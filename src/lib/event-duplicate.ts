import { draftFromQuestion, type DraftQuestion, type EventQuestion } from "@/lib/event-questions";
import { isMeetingEvent, type HubEvent } from "@/lib/event-rules";
import { draftFromTicketType, type TicketSettings, type TicketTypeDraft } from "@/lib/tickets";
import type { WorkScopeOption } from "@/lib/work-scopes";

/** What "Duplicate" puts in the create form: a new, unsaved event. Nothing in it points back at the original. */
export type EventCopy = {
  /** Fills the form's fields; its dates, status and files are never read. */
  event: HubEvent;
  questions: DraftQuestion[];
  collectNames: boolean;
  ticketTypes: TicketTypeDraft[];
  /** The original's cover as a new file (the copy has its own), or null. */
  cover: File | null;
  /** The original has a cover, but it could not be read. */
  coverFailed: boolean;
};

/** Questions and ticket types without their ids (saved as new ones); sales windows and bookings stay behind. */
export function eventCopy(
  event: HubEvent,
  questions: EventQuestion[],
  tickets: TicketSettings,
  cover: { file: File | null; failed: boolean },
): EventCopy {
  return {
    event,
    questions: questions.map((q) => draftFromQuestion(q, false)),
    collectNames: tickets.collect_names,
    ticketTypes: tickets.types
      .filter((x) => !x.archived)
      .map((x) => ({
        ...draftFromTicketType(x),
        id: null,
        sales_start: "",
        sales_end: "",
        booked: 0,
      })),
    cover: cover.file,
    coverFailed: cover.failed,
  };
}

/** Meetings are planned on their own page, and a past-event record is only its photos and videos. */
export const isDuplicable = (event: Pick<HubEvent, "category" | "past_record">) =>
  !isMeetingEvent(event) && !event.past_record;

/**
 * Whether a card offers "Duplicate": the events this manager runs (can_manage_event_scope in the database, which
 * decides again when the copy is loaded and saved). `scopes`: where they may work (list_my_work_scopes).
 */
export function offersDuplicate(
  event: Pick<HubEvent, "category" | "past_record" | "scope" | "branch_id" | "region_id">,
  canCreate: boolean,
  scopes: Pick<WorkScopeOption, "scope" | "branch_id" | "region_id">[],
) {
  if (!canCreate || !isDuplicable(event)) return false;
  return scopes.some(
    (s) =>
      s.scope === event.scope &&
      (s.scope !== "branch" || s.branch_id === event.branch_id) &&
      (s.scope !== "region" || s.region_id === event.region_id),
  );
}
