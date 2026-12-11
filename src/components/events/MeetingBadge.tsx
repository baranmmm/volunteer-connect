import { ItemTypeChip } from "@/components/app/ItemType";
import { eventItemType, meetingItemType } from "@/lib/item-types";

/**
 * Marks a meeting's calendar entry (category "meeting"): invite-only, no registration. Its type chip (Meeting, or
 * Core team for a Core team only meeting) inside the `event-meeting-badge` wrapper.
 */
export function MeetingBadge({
  compact = false,
  coreOnly = false,
}: {
  compact?: boolean;
  coreOnly?: boolean;
}) {
  return (
    <span data-testid="event-meeting-badge" className="inline-flex shrink-0">
      <ItemTypeChip type={meetingItemType(coreOnly)} compact={compact} />
    </span>
  );
}

/** An event row's type chip (src/lib/item-types.ts); meetings' calendar entries keep their MeetingBadge wrapper. */
export function EventTypeChip({
  event,
  compact = false,
}: {
  event: Parameters<typeof eventItemType>[0];
  compact?: boolean;
}) {
  const type = eventItemType(event);
  if (type === "meeting" || type === "core-team-meeting")
    return <MeetingBadge compact={compact} coreOnly={type === "core-team-meeting"} />;
  return <ItemTypeChip type={type} compact={compact} />;
}
