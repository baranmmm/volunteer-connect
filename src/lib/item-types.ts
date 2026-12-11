// One visual type per listed item (events, meetings, tasks), used everywhere they appear: a 4px left stripe and a
// light tint in the type colour (`item-accent` / `item-pill` in styles.css, keyed by `data-item-type`), the type icon
// and a written label chip (ItemTypeChip). Colours are the --type-* tokens in styles.css (light and dark), checked for
// WCAG contrast by src/test/item-types.test.ts. Colour is never the only cue: the icon and the label always go with it.

export const ITEM_TYPES = [
  "public-event",
  "members-event",
  "meeting",
  "core-team-meeting",
  "training",
  "past-record",
  "task",
] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

/** Locale key of each type's label chip. */
export const ITEM_TYPE_LABEL: Record<ItemType, string> = {
  "public-event": "itemTypes.publicEvent",
  "members-event": "itemTypes.membersEvent",
  meeting: "itemTypes.meeting",
  "core-team-meeting": "itemTypes.coreTeamMeeting",
  training: "itemTypes.training",
  "past-record": "itemTypes.pastRecord",
  task: "itemTypes.task",
};

/** The event category whose events show as Training. */
export const TRAINING_CATEGORY = "education";

/**
 * The type of an event row (Calendar, dashboard, Events page). A meeting's calendar entry is a Meeting (Core team
 * when its meeting is Core team only); then a past-event record; then Training (category "education"); otherwise
 * the audience decides: public, or members only. Public-page rows carry `members_only` instead of `audience`.
 */
export function eventItemType(e: {
  category: string;
  audience?: string | null | undefined;
  members_only?: boolean | undefined;
  past_record?: boolean | null | undefined;
  meeting_core_only?: boolean | null | undefined;
}): ItemType {
  if (e.category === "meeting") return e.meeting_core_only ? "core-team-meeting" : "meeting";
  if (e.past_record) return "past-record";
  if (e.category === TRAINING_CATEGORY) return "training";
  const members = e.audience != null ? e.audience !== "public" : !!e.members_only;
  return members ? "members-event" : "public-event";
}

/** The type of a meeting: Core team when only the Core team is invited (meetingCoreOnly), else Meeting. */
export function meetingItemType(coreOnly: boolean): ItemType {
  return coreOnly ? "core-team-meeting" : "meeting";
}

/** The types the Calendar can show (its legend); followers only see public events. */
export function calendarLegendTypes(follower: boolean): ItemType[] {
  return follower
    ? ["public-event", "training", "past-record"]
    : ["public-event", "members-event", "meeting", "core-team-meeting", "training", "past-record"];
}
