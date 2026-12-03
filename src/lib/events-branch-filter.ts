import { branchSlug } from "@/lib/public-events";
import type { EventsStructure } from "@/lib/browse-events";

/**
 * The /events branch filter (public and signed-in pages): a set of branch ids, empty = all branches. In the URL it is
 * `?branches=medway,brighton` (shareable links); `branches=all` is an explicit "All branches" (signed in, where no
 * parameter means "my branches"). Signed out, the visitor's choice is remembered on the device; signed in, per user.
 */
export const ALL_BRANCHES = "all";

/** The URL value as a server/list filter (undefined = all branches). */
export const branchFilterParam = (search: { branches?: string | undefined }) =>
  search.branches && search.branches !== ALL_BRANCHES ? search.branches : undefined;

type Branch = EventsStructure["branches"][number];

/** URL value → branch ids (unknown slugs are ignored); null = all branches (or no usable value). */
export function idsFromParam(param: string | undefined, branches: Branch[]): string[] | null {
  if (!param || param === ALL_BRANCHES) return null;
  const wanted = new Set(
    param
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  const ids = branches.filter((b) => wanted.has(branchSlug(b.name))).map((b) => b.id);
  return ids.length ? ids : null;
}

/** Branch ids → URL value (slugs in name order); empty = all. */
export function paramFromIds(ids: Iterable<string>, branches: Branch[]): string | undefined {
  const set = new Set(ids);
  const slugs = branches
    .filter((b) => set.has(b.id))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((b) => branchSlug(b.name));
  return slugs.length ? slugs.join(",") : undefined;
}

/** The branches of a region (by name). */
export function regionBranches(structure: EventsStructure, regionId: string): Branch[] {
  return structure.branches
    .filter((b) => b.region_id === regionId)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type BranchSummary =
  | { kind: "all" }
  | { kind: "region"; name: string }
  | { kind: "branches"; first: string; more: number };

/** What the filter button says: All branches, one region (every branch of it), or "Medway" / "Medway +2". */
export function summarise(
  ids: Iterable<string>,
  structure: EventsStructure | undefined,
): BranchSummary {
  const set = new Set(ids);
  const chosen = (structure?.branches ?? [])
    .filter((b) => set.has(b.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!chosen.length || !structure) return { kind: "all" };
  if (chosen.length === structure.branches.length) return { kind: "all" };
  const region = structure.regions.find((r) => {
    const own = regionBranches(structure, r.id);
    return own.length > 1 && own.length === chosen.length && own.every((b) => set.has(b.id));
  });
  if (region) return { kind: "region", name: region.name };
  return { kind: "branches", first: chosen[0]!.name, more: chosen.length - 1 };
}

export type PickerRow =
  | { kind: "all" }
  | { kind: "region"; regionId: string; name: string; branchIds: string[] }
  | { kind: "branch"; id: string; name: string; regionId: string };

/** The rows of the list: grouped by region ("All of <region>" first), branch names filtered by the search. */
export function pickerRows(
  structure: EventsStructure | undefined,
  query: string,
): {
  rows: PickerRow[];
  groups: { regionId: string; name: string }[];
} {
  const q = query.trim().toLowerCase();
  const rows: PickerRow[] = q ? [] : [{ kind: "all" }];
  const groups: { regionId: string; name: string }[] = [];
  for (const r of [...(structure?.regions ?? [])].sort((a, b) => a.name.localeCompare(b.name))) {
    const own = structure ? regionBranches(structure, r.id) : [];
    const regionHit = !!q && r.name.toLowerCase().includes(q);
    const shown = q && !regionHit ? own.filter((b) => b.name.toLowerCase().includes(q)) : own;
    if (!shown.length) continue;
    groups.push({ regionId: r.id, name: r.name });
    if (!q || regionHit)
      rows.push({ kind: "region", regionId: r.id, name: r.name, branchIds: own.map((b) => b.id) });
    for (const b of shown) rows.push({ kind: "branch", id: b.id, name: b.name, regionId: r.id });
  }
  return { rows, groups };
}

/** Ticks or unticks one row in a selection (empty = all branches). */
export function toggleRow(selected: ReadonlySet<string>, row: PickerRow): Set<string> {
  if (row.kind === "all") return new Set();
  const next = new Set(selected);
  if (row.kind === "branch") {
    if (next.has(row.id)) next.delete(row.id);
    else next.add(row.id);
    return next;
  }
  const allOn = row.branchIds.every((id) => next.has(id));
  for (const id of row.branchIds) {
    if (allOn) next.delete(id);
    else next.add(id);
  }
  return next;
}

/** Whether a row shows its checkmark. */
export function rowChecked(selected: ReadonlySet<string>, row: PickerRow) {
  if (row.kind === "all") return selected.size === 0;
  if (row.kind === "branch") return selected.has(row.id);
  return row.branchIds.length > 0 && row.branchIds.every((id) => selected.has(id));
}

/** The remembered choice (a URL value, "all" included); storage may be blocked. */
export function readStoredBranches(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function storeBranches(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* per-device convenience only */
  }
}
export const branchesStorageKey = (userId: string | undefined) =>
  userId ? `dsvh-events-branches:${userId}` : "dsvh-events-branches";
