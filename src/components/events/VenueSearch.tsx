import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useServerFn } from "@tanstack/react-start";
import { Search, MapPin } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { searchPlaces } from "@/lib/event-location.functions";
import type { PlaceSuggestion } from "@/lib/place-search";
import { cn } from "@/lib/utils";

export const SEARCH_MIN_CHARS = 3;
export const SEARCH_DELAY_MS = 300;

/**
 * "Search for the venue or address": suggestions as the organiser types (from 3 characters, 300 ms after the last
 * key), through our server function (cached, UK only, biased towards the branch). Picking one hands it to `onPick`;
 * a failed or empty search shows a short hint and the fields below stay for typing by hand.
 */
export function VenueSearch({
  branchId,
  disabled,
  onPick,
}: {
  branchId: string | null;
  disabled?: boolean;
  onPick: (place: PlaceSuggestion) => void;
}) {
  const { t } = useTranslation();
  const search = useServerFn(searchPlaces);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PlaceSuggestion[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const listId = useId();
  const latest = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (q.length < SEARCH_MIN_CHARS) {
      setResults(null);
      return;
    }
    const call = ++latest.current;
    const timer = window.setTimeout(() => {
      search({ data: { query: q, branchId: branchId || null } })
        .then((found) => {
          if (call !== latest.current) return;
          setResults(found.places);
          setUnavailable(found.unavailable);
          setActive(-1);
          setOpen(true);
        })
        .catch(() => {
          if (call !== latest.current) return;
          setResults([]);
          setUnavailable(true);
          setOpen(true);
        });
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [query, branchId, search]);

  function pick(place: PlaceSuggestion) {
    onPick(place);
    latest.current++;
    setQuery("");
    setResults(null);
    setOpen(false);
  }
  const shown = open && results !== null;
  return (
    <div className="relative space-y-1.5">
      <Label htmlFor="event-form-venue-search">{t("events.venueSearch.label")}</Label>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          id="event-form-venue-search"
          data-testid="event-form-venue-search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={shown && !!results?.length}
          aria-controls={listId}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          value={query}
          disabled={disabled}
          placeholder={t("events.venueSearch.placeholder")}
          className="h-11 min-w-0 pl-9"
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (!results?.length) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((i) => (i + 1) % results.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => (i <= 0 ? results.length - 1 : i - 1));
            } else if (e.key === "Enter" && shown && active >= 0) {
              e.preventDefault();
              pick(results[active]!);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
        />
      </div>
      {shown && results.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          data-testid="event-form-venue-suggestions"
          className="absolute inset-x-0 top-full z-50 mt-1 max-h-72 overflow-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          {results.map((place, i) => (
            <li
              key={place.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              data-testid="event-form-venue-suggestion"
              data-index={i}
              className={cn(
                "flex min-h-11 cursor-pointer items-start gap-2 rounded-md px-2 py-2 text-sm",
                i === active ? "bg-accent text-accent-foreground" : "hover:bg-muted",
              )}
              // Before the input's blur closes the list.
              onMouseDown={(e) => {
                e.preventDefault();
                pick(place);
              }}
            >
              <MapPin className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <span className="min-w-0">
                {place.venue && <span className="block font-medium">{place.venue}</span>}
                <span className={place.venue ? "block text-muted-foreground" : "block font-medium"}>
                  {place.address}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {shown && results.length === 0 && (
        <p
          data-testid="event-form-venue-search-none"
          data-reason={unavailable ? "unavailable" : "none"}
          role="status"
          className="text-sm text-muted-foreground"
        >
          {t(unavailable ? "events.venueSearch.unavailable" : "events.venueSearch.none")}
        </p>
      )}
    </div>
  );
}
