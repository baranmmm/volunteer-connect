/**
 * The events page a member last had open in this tab: the Calendar or /events. An event opened from either goes back
 * there (its back link, and after deleting it). The Calendar unless /events was open.
 */
export type EventsHome = "/calendar" | "/events";
const KEY = "events.home";

export function rememberEventsHome(page: EventsHome) {
  try {
    window.sessionStorage.setItem(KEY, page);
  } catch {
    /* convenience only */
  }
}

export function eventsHome(): EventsHome {
  try {
    return window.sessionStorage.getItem(KEY) === "/events" ? "/events" : "/calendar";
  } catch {
    return "/calendar";
  }
}
