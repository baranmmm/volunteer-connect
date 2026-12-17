import { useSyncExternalStore } from "react";
import type { ShareableEvent } from "@/lib/event-share";

/**
 * The public event that has just gone live: EventForm announces it after saving, and the app shell shows the "Your
 * event is live" dialog (EventLiveDialog). Kept outside the pages, because the Calendar moves on to the event's page as
 * soon as the form closes.
 */
let current: ShareableEvent | null = null;
const listeners = new Set<() => void>();

export function setLiveEvent(event: ShareableEvent | null) {
  current = event;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLiveEvent() {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}
