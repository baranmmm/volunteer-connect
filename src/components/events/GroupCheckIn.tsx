import { useId, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { UserCheck } from "lucide-react";
import { checkInPlaces, type ScanPerson } from "@/lib/event-managers.functions";
import { translateError } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

const selectClass =
  "block h-11 w-24 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/**
 * Group check-in of one booking (QR scan result and the attendee panel): how many of its places arrived (default
 * all), or, when the event collected names, which people. The rest can arrive later with the same QR code; in the
 * panel 0 undoes the check-in. Test ids: `group-check-in` (data-arrived, data-places), `group-check-in-status`,
 * `group-check-in-count`, `group-check-in-person` (data-person-id), `group-check-in-submit`, `group-check-in-error`.
 */
export function GroupCheckIn({
  registrationId,
  places,
  arrived,
  people,
  allowUndo = false,
  onDone,
}: {
  registrationId: string;
  places: number;
  arrived: number;
  people: ScanPerson[];
  /** The panel offers 0 (undo); the scanner checks at least one place in. */
  allowUndo?: boolean;
  onDone: (arrivedNow: number) => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const save = useServerFn(checkInPlaces);
  const named = people.length > 0;
  // Default all: every place, or every person (those already in stay ticked).
  const [count, setCount] = useState(places);
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(people.map((p) => p.id)));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const chosen = named ? ticked.size : count;
  async function submit() {
    setBusy(true);
    setError("");
    try {
      const result = await save({
        data: named ? { registrationId, people: [...ticked] } : { registrationId, places: count },
      });
      onDone(result.arrived_places ?? 0);
    } catch (e) {
      setError(translateError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      data-testid="group-check-in"
      data-arrived={arrived}
      data-places={places}
      className="space-y-3"
    >
      <p data-testid="group-check-in-status" className="text-sm font-medium">
        {arrived > 0
          ? t("groupCheckIn.status", { arrived, places })
          : t("groupCheckIn.none", { count: places })}
      </p>
      {named ? (
        <fieldset className="space-y-1">
          <legend className="text-sm">{t("groupCheckIn.whoArrived")}</legend>
          {people.map((p) => (
            <label
              key={p.id}
              data-testid="group-check-in-person"
              data-person-id={p.id}
              data-arrived={p.arrived}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded px-2 hover:bg-muted"
            >
              <Checkbox
                checked={ticked.has(p.id)}
                disabled={busy}
                onCheckedChange={(on) =>
                  setTicked((prev) => {
                    const next = new Set(prev);
                    if (on === true) next.add(p.id);
                    else next.delete(p.id);
                    return next;
                  })
                }
              />
              <span className="min-w-0 break-words">
                {p.name}
                {p.ticket && <span className="text-muted-foreground"> · {p.ticket}</span>}
              </span>
            </label>
          ))}
        </fieldset>
      ) : (
        <div className="flex items-center gap-3">
          <Label htmlFor={`${uid}-count`}>{t("groupCheckIn.howMany")}</Label>
          <select
            id={`${uid}-count`}
            data-testid="group-check-in-count"
            value={count}
            disabled={busy}
            onChange={(e) => setCount(Number(e.target.value))}
            className={selectClass}
          >
            {Array.from({ length: places + (allowUndo ? 1 : 0) }, (_, i) =>
              allowUndo ? i : i + 1,
            ).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
      )}
      <Button
        type="button"
        className="h-11"
        data-testid="group-check-in-submit"
        disabled={busy || (!allowUndo && chosen === 0)}
        onClick={() => void submit()}
      >
        <UserCheck aria-hidden />
        {chosen === 0
          ? t("groupCheckIn.undo")
          : t("groupCheckIn.submit", { count: chosen, places })}
      </Button>
      {error && (
        <p data-testid="group-check-in-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
