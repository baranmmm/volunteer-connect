import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, MapPin, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { useNarrowScreen } from "@/hooks/use-narrow-screen";
import { cn } from "@/lib/utils";
import type { EventsStructure } from "@/lib/browse-events";
import {
  pickerRows,
  rowChecked,
  summarise,
  toggleRow,
  type PickerRow,
} from "@/lib/events-branch-filter";

/**
 * The /events branch filter: one button that summarises the choice ("All branches", "Medway", "Medway +2",
 * "London region") and opens a searchable multi-select list, grouped by region with "All of <region>" first. A popover
 * under the button on wider screens, a bottom sheet on phones. The choice is a draft until Apply; Reset goes back to
 * the page's default (signed in: the user's branches; signed out: all). Keyboard: type to filter, arrows to move,
 * Enter to tick, Esc to close.
 */
export function BranchPicker({
  structure,
  selected,
  defaultIds,
  onApply,
}: {
  structure: EventsStructure | undefined;
  /** The applied choice (empty = all branches). */
  selected: string[];
  /** What Reset goes back to. */
  defaultIds: string[];
  onApply: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const narrow = useNarrowScreen();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Set<string>>(() => new Set(selected));
  const [query, setQuery] = useState("");
  const summary = summarise(selected, structure);
  const label =
    summary.kind === "all"
      ? t("eventsFilter.allBranches")
      : summary.kind === "region"
        ? t("eventsFilter.regionSummary", { region: summary.name })
        : summary.more
          ? t("eventsFilter.branchesSummary", { first: summary.first, more: summary.more })
          : summary.first;

  function openChange(next: boolean) {
    if (next) {
      setDraft(new Set(selected));
      setQuery("");
    }
    setOpen(next);
  }
  function apply() {
    onApply([...draft]);
    setOpen(false);
  }

  const trigger = (
    <button
      type="button"
      data-testid="events-branch-filter"
      data-count={selected.length}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={t("eventsFilter.buttonLabel", { summary: label })}
      onClick={narrow ? () => openChange(true) : undefined}
      className="inline-flex h-11 max-w-full min-w-0 items-center gap-2 rounded-xl border border-input bg-background px-3 text-sm font-medium hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <MapPin className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="shrink-0 text-muted-foreground">{t("eventsFilter.branch")}:</span>
      <span data-testid="events-branch-filter-summary" className="min-w-0 truncate">
        {label}
      </span>
      <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
  const body = (
    <PickerBody
      structure={structure}
      draft={draft}
      setDraft={setDraft}
      query={query}
      setQuery={setQuery}
      onReset={() => setDraft(new Set(defaultIds))}
      onApply={apply}
      narrow={narrow}
    />
  );

  if (narrow)
    return (
      <>
        {trigger}
        <Sheet open={open} onOpenChange={openChange}>
          <SheetContent
            side="bottom"
            data-testid="events-branch-filter-panel"
            className="flex max-h-[85dvh] flex-col gap-3 rounded-t-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <SheetHeader className="text-left">
              <SheetTitle>{t("eventsFilter.title")}</SheetTitle>
              <SheetDescription className="sr-only">{t("eventsFilter.hint")}</SheetDescription>
            </SheetHeader>
            {body}
          </SheetContent>
        </Sheet>
      </>
    );
  return (
    <Popover open={open} onOpenChange={openChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={16}
        data-testid="events-branch-filter-panel"
        aria-label={t("eventsFilter.title")}
        className="flex max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-2rem))] flex-col gap-2 p-2"
      >
        {body}
      </PopoverContent>
    </Popover>
  );
}

function PickerBody({
  structure,
  draft,
  setDraft,
  query,
  setQuery,
  onReset,
  onApply,
  narrow,
}: {
  structure: EventsStructure | undefined;
  draft: Set<string>;
  setDraft: (next: Set<string>) => void;
  query: string;
  setQuery: (q: string) => void;
  onReset: () => void;
  onApply: () => void;
  narrow: boolean;
}) {
  const { t } = useTranslation();
  const listId = useId();
  const { rows } = useMemo(() => pickerRows(structure, query), [structure, query]);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => setActive(0), [query]);
  // Keep the active row in view while moving with the arrows.
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const optionId = (i: number) => `${listId}-o${i}`;
  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, rows.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = rows[active];
      if (row) setDraft(toggleRow(draft, row));
    }
  }
  const rowLabel = (row: PickerRow) =>
    row.kind === "all"
      ? t("eventsFilter.allBranches")
      : row.kind === "region"
        ? t("eventsFilter.allOfRegion", { region: row.name })
        : row.name;
  // A region heading before its group's first row.
  let lastRegion: string | null = null;

  return (
    <>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <input
          type="search"
          data-testid="events-branch-filter-search"
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={rows.length ? optionId(active) : undefined}
          aria-label={t("eventsFilter.search")}
          placeholder={t("eventsFilter.search")}
          autoComplete="off"
          maxLength={60}
          value={query}
          autoFocus={!narrow}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKey}
          className="h-11 w-full rounded-xl border border-input bg-background pl-9 pr-3 text-base sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
      <ul
        ref={list}
        id={listId}
        role="listbox"
        aria-multiselectable
        aria-label={t("eventsFilter.title")}
        data-testid="events-branch-filter-list"
        className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", !narrow && "max-h-80")}
      >
        {!rows.length && (
          <li
            data-testid="events-branch-filter-empty"
            className="px-3 py-3 text-sm text-muted-foreground"
          >
            {t("eventsFilter.noMatch")}
          </li>
        )}
        {rows.map((row, i) => {
          const region = row.kind === "all" ? null : row.regionId;
          const heading =
            region && region !== lastRegion
              ? structure?.regions.find((r) => r.id === region)?.name
              : undefined;
          lastRegion = region ?? lastRegion;
          const checked = rowChecked(draft, row);
          return (
            <li
              key={
                row.kind === "branch" ? row.id : row.kind === "region" ? `r:${row.regionId}` : "all"
              }
              role="none"
            >
              {heading && (
                <div
                  role="presentation"
                  className="px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                >
                  {heading}
                </div>
              )}
              <div
                id={optionId(i)}
                role="option"
                aria-selected={checked}
                data-index={i}
                data-testid={
                  row.kind === "all"
                    ? "events-branch-filter-all"
                    : row.kind === "region"
                      ? "events-branch-filter-region"
                      : "events-branch-filter-option"
                }
                data-region-id={row.kind === "all" ? undefined : row.regionId}
                data-branch-id={row.kind === "branch" ? row.id : undefined}
                data-active={i === active}
                onMouseMove={() => setActive(i)}
                onClick={() => setDraft(toggleRow(draft, row))}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm",
                  i === active && "bg-muted",
                  row.kind !== "branch" && "font-medium",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded border",
                    checked ? "border-primary bg-primary text-primary-foreground" : "border-input",
                  )}
                >
                  {checked && <Check className="size-3.5" />}
                </span>
                <span className="min-w-0 truncate">{rowLabel(row)}</span>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center justify-between gap-2 border-t pt-2">
        <Button
          type="button"
          variant="ghost"
          className="h-11"
          data-testid="events-branch-filter-reset"
          onClick={onReset}
        >
          {t("eventsFilter.reset")}
        </Button>
        <Button
          type="button"
          className="h-11 min-w-28"
          data-testid="events-branch-filter-apply"
          onClick={onApply}
        >
          {t("eventsFilter.apply")}
        </Button>
      </div>
    </>
  );
}
