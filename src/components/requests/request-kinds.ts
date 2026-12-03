import {
  CalendarDays,
  HandHeart,
  Images,
  ListChecks,
  MessageSquare,
  Users2,
  type LucideIcon,
} from "lucide-react";
import { isOpenRequest, type RequestStatus } from "@/lib/event-requests";

/**
 * What a member can request from /requests: events, and tasks or meetings from someone higher in their chain
 * (the database decides who; the cards are offered only when listRequestTargets returns someone).
 */
/** volunteer: a follower's application to become a volunteer (the only kind available to followers). */
export type RequestKind = {
  id: "event" | "task" | "meeting" | "volunteer" | "media" | "message";
  icon: LucideIcon;
  enabled: boolean;
};
export const REQUEST_KINDS: RequestKind[] = [
  { id: "event", icon: CalendarDays, enabled: true },
  { id: "task", icon: ListChecks, enabled: true },
  { id: "meeting", icon: Users2, enabled: true },
  { id: "volunteer", icon: HandHeart, enabled: true },
  /** Photos for the branch's Media area (volunteers only; trustees and managers do not request uploads). */
  { id: "media", icon: Images, enabled: true },
  /** Contact us: a message to a followed branch's team (followers; opens the Contact us page). */
  { id: "message", icon: MessageSquare, enabled: true },
];

export const REQUEST_LIST_FILTERS = ["all", "open", "decided"] as const;
export type RequestListFilter = (typeof REQUEST_LIST_FILTERS)[number];
/** Open = submitted or under review; decided = approved, declined or withdrawn. */
export function matchesFilter(status: RequestStatus, filter: RequestListFilter) {
  return filter === "all" || (filter === "open") === isOpenRequest(status);
}
