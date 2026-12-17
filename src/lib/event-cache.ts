import type { QueryClient } from "@tanstack/react-query";

/** The lists on the Calendar and /events, read again even while their page is closed, so it opens up to date. */
const LISTS = ["events", "public-events", "public-past-events"];
/** Single events: the public page and its cover. */
const SINGLE = ["public-event", "public-event-cover"];

/**
 * After an event is created, edited, published, cancelled, deleted or restored: every list of events (the Calendar's,
 * and the public ones /events shows) is read again, so no page needs a reload.
 */
export async function refreshEventLists(qc: QueryClient) {
  await Promise.all([
    ...LISTS.map((key) => qc.invalidateQueries({ queryKey: [key], refetchType: "all" })),
    ...SINGLE.map((key) => qc.invalidateQueries({ queryKey: [key] })),
  ]);
}
