import {
  LayoutDashboard,
  CalendarDays,
  ListChecks,
  Users2,
  Image,
  GraduationCap,
  Users,
  UserCircle,
  Trash2,
  Inbox,
  Ticket,
  Network,
  HeartHandshake,
  MessageSquare,
  Mail,
  type LucideIcon,
} from "lucide-react";
import type { AppRole } from "@/lib/auth";

export type NavBadge = "requests" | "tasks" | "meetings";
export type NavItem = {
  to: string;
  testId: string;
  labelKey: string;
  icon: LucideIcon;
  /** Roles that see the item (and may open the page); every role when absent. */
  roles?: AppRole[];
  /** A count next to the item (unread notices; pending event requests for managers). */
  badge?: NavBadge;
  /** An external link (opens in a new tab). */
  href?: string;
};

const MEMBERS: AppRole[] = [
  "volunteer",
  "trustee",
  "branch_manager",
  "regional_director",
  "national_coordinator",
];
const MANAGERS: AppRole[] = ["branch_manager", "regional_director"];

export const NAV_ITEMS: NavItem[] = [
  {
    to: "/dashboard",
    testId: "nav-dashboard",
    labelKey: "navigation.dashboard",
    icon: LayoutDashboard,
  },
  // Followers have one "Events" item instead (the /events page with its List/Month switch).
  {
    to: "/calendar",
    testId: "nav-calendar",
    labelKey: "navigation.calendar",
    icon: CalendarDays,
    roles: MEMBERS,
  },
  {
    to: "/tasks",
    testId: "nav-tasks",
    labelKey: "navigation.tasks",
    icon: ListChecks,
    badge: "tasks",
    roles: MEMBERS,
  },
  {
    to: "/meetings",
    testId: "nav-meetings",
    labelKey: "navigation.meetings",
    icon: Users2,
    badge: "meetings",
    roles: MEMBERS,
  },
  // Followers: the Media of the branches they follow, read-only (20261219090000_media_followers.sql).
  {
    to: "/media",
    testId: "nav-media",
    labelKey: "navigation.media",
    icon: Image,
    roles: ["follower", ...MEMBERS],
  },
  // Every role: the events browsing page (public and members-only events the user can see); Calendar is for planning.
  // Between Media and Training (phones: under More, in the same order).
  { to: "/events", testId: "nav-events", labelKey: "navigation.events", icon: Ticket },
  {
    to: "/training",
    testId: "nav-training",
    labelKey: "navigation.training",
    icon: GraduationCap,
    roles: MEMBERS,
  },
  {
    to: "/requests",
    testId: "nav-requests",
    labelKey: "navigation.requests",
    icon: Inbox,
    badge: "requests",
    // Followers: their volunteer application. National Coordinators: task and meeting requests sent to them.
    roles: ["follower", ...MEMBERS],
  },
  // Contact us (20261227090100): followers write to a branch team they follow; the thread continues in Requests.
  // Sidebar: right after Requests. Phones: first under More (followers' bar ends with Requests).
  {
    to: "/contact",
    testId: "nav-contact",
    labelKey: "navigation.contact",
    icon: MessageSquare,
    roles: ["follower"],
  },
  {
    to: "/users",
    testId: "nav-users",
    labelKey: "navigation.users",
    icon: Users,
    roles: [...MANAGERS, "national_coordinator"],
  },
  // Mailing list (docs/mailing-list.md): Branch Managers their branch's list; RDs and NCs the counts per branch.
  {
    to: "/mailing-list",
    testId: "nav-mailing-list",
    labelKey: "navigation.mailingList",
    icon: Mail,
    roles: [...MANAGERS, "national_coordinator"],
  },
  {
    to: "/regions",
    testId: "nav-regions",
    labelKey: "navigation.regions",
    icon: Network,
    // Regional Directors see their own region's branches (map and list) and set branch postcodes.
    roles: ["regional_director", "national_coordinator"],
  },
  {
    to: "/recycle-bin",
    testId: "nav-recycle-bin",
    labelKey: "navigation.recycleBin",
    icon: Trash2,
    roles: [...MANAGERS, "national_coordinator"],
  },
  { to: "/profile", testId: "nav-profile", labelKey: "navigation.profile", icon: UserCircle },
  {
    to: "/donate",
    testId: "nav-donate",
    labelKey: "navigation.donate",
    icon: HeartHandshake,
  },
];

/**
 * The menu for a role (its highest one). Followers: Dashboard, Events, Media, Requests, Contact us, Profile, Donate (Events right
 * after the Dashboard: it is their calendar too).
 */
export function navItemsFor(role: AppRole) {
  const items = NAV_ITEMS.filter((i) => !i.roles || i.roles.includes(role));
  if (role !== "follower") return items;
  const events = items.find((i) => i.to === "/events")!;
  const rest = items.filter((i) => i !== events);
  return [rest[0]!, events, ...rest.slice(1)];
}

/** Where a page the role may not open sends it: followers' Calendar is the Events page; everything else the Dashboard. */
export const forbiddenRedirect = (role: AppRole, pathname: string) => {
  const item = forbiddenItem(role, pathname);
  if (!item) return null;
  return role === "follower" && item.to === "/calendar" ? "/events" : "/dashboard";
};

/** The in-app page an item guards, if the role may not open it (the database refuses its data as well). */
export const forbiddenItem = (role: AppRole, pathname: string) =>
  NAV_ITEMS.find(
    (i) =>
      !i.href &&
      i.roles &&
      !i.roles.includes(role) &&
      (pathname === i.to || pathname.startsWith(`${i.to}/`)),
  );

/**
 * The phone bottom bar (< 1024 px): the first four of these the role has, then "More" with the rest (in menu order:
 * members get Meetings, then Events, then Training). Members who see Media: Dashboard · Calendar · Tasks · Media.
 * Followers: Dashboard · Events · Media · Requests (Contact us, Profile and Donate under More). National Coordinators (no branch
 * gallery): Dashboard · Calendar · Tasks · Meetings.
 */
export const MOBILE_PRIMARY = [
  "/dashboard",
  "/calendar",
  "/tasks",
  "/media",
  "/meetings",
  "/requests",
  "/regions",
];
const MOBILE_PRIMARY_NO_MEDIA = MOBILE_PRIMARY.filter((to) => to !== "/media");
const MOBILE_PRIMARY_FOLLOWER = ["/dashboard", "/events", "/media", "/requests"];

/** The bottom bar's items for a role and the items under "More" (in menu order: Meetings first for members). */
export function mobileNavFor(role: AppRole, items: NavItem[] = navItemsFor(role)) {
  const order =
    role === "national_coordinator"
      ? MOBILE_PRIMARY_NO_MEDIA
      : role === "follower"
        ? MOBILE_PRIMARY_FOLLOWER
        : MOBILE_PRIMARY;
  // In the bar's own order (Media before Meetings), not the sidebar's.
  const primary = order
    .map((to) => items.find((i) => i.to === to))
    .filter((i): i is NavItem => !!i)
    .slice(0, 4);
  return { primary, more: items.filter((i) => !primary.includes(i)) };
}

/** The mobile "More" tab's count: the sum of the badges of the items it holds (hidden at zero). */
export const moreBadgeCount = (items: NavItem[], counts: Record<NavBadge, number>) =>
  items.reduce((sum, item) => sum + (item.badge ? counts[item.badge] || 0 : 0), 0);
