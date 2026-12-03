import type { AppRole, Profile } from "@/lib/auth";
import { primaryRole } from "@/lib/roles";

type ListedMember = Pick<Profile, "id" | "full_name" | "email" | "status" | "branch_id"> & {
  roles: AppRole[];
  core_team?: boolean | undefined;
};
/** core: "all", "core" (in their branch's Core team) or "not-core" (everyone else). */
export type MemberFilters = {
  search: string;
  status: string;
  role: string;
  branch: string;
  core?: string | undefined;
};

/** Only volunteers and trustees can be in a branch's Core team (set_core_team). */
export function canBeCoreTeam(member: { roles: AppRole[]; branch_id: string | null }) {
  return (
    member.branch_id !== null &&
    (member.roles.includes("volunteer") || member.roles.includes("trustee")) &&
    !member.roles.some((r) =>
      ["follower", "branch_manager", "regional_director", "national_coordinator"].includes(r),
    )
  );
}

export function filterMembers<T extends ListedMember>(members: T[], filters: MemberFilters): T[] {
  const search = filters.search.trim().toLocaleLowerCase();
  return members.filter(
    (m) =>
      (filters.status === "all" || m.status === filters.status) &&
      (filters.role === "all" ||
        // A follower may have no role row at all: the follower filter reads the primary role.
        (filters.role === "follower"
          ? primaryRole(m.roles) === "follower"
          : m.roles.includes(filters.role as AppRole))) &&
      (filters.branch === "all" || m.branch_id === filters.branch) &&
      (!filters.core || filters.core === "all" || (filters.core === "core") === !!m.core_team) &&
      (!search || `${m.full_name} ${m.email ?? ""}`.toLocaleLowerCase().includes(search)),
  );
}

export function canEditRoleOrBranch(status: Profile["status"] | undefined, roles: AppRole[]) {
  return status === "active" && roles.includes("regional_director");
}

export function isLastBranchManager(target: ListedMember, members: ListedMember[]) {
  return (
    target.branch_id !== null &&
    target.roles.includes("branch_manager") &&
    !members.some(
      (m) =>
        m.id !== target.id &&
        m.branch_id === target.branch_id &&
        m.roles.includes("branch_manager"),
    )
  );
}
/** Returns why a manager may not delete this user yet, or null. Deletion requests skip the inactive rule. */
export function deleteBlockReason(status: Profile["status"], fromRequest = false) {
  return fromRequest || status === "inactive" ? null : "Deactivate the user first";
}

/** Days left of the 30-day UK GDPR window for a deletion request (never below 0). */
export function deletionDaysRemaining(requestedAt: string, now = new Date()) {
  const elapsed = Math.floor((now.getTime() - new Date(requestedAt).getTime()) / 86_400_000);
  return Math.max(0, 30 - elapsed);
}
