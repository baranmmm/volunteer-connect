import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import {
  blankTicketType,
  MAX_TICKET_TYPES,
  TICKET_LIMITS,
  type TicketTypeDraft,
} from "@/lib/tickets";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

const selectClass =
  "block h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/**
 * The event's ticket types (prices are shown only: nobody pays online) and "Collect each person's name". Saved with
 * the event (EventForm). A type with bookings is archived when removed, and its capacity cannot go below the places
 * booked on it. Test ids: `ticket-types`, `ticket-types-collect-names`, `ticket-types-item` (data-index) and its fields
 * `ticket-types-<field>`, `ticket-types-add`.
 */
export function TicketTypesEditor({
  value,
  onChange,
  collectNames,
  onCollectNamesChange,
  errors,
  disabled,
  maxPlaces,
  series = false,
}: {
  value: TicketTypeDraft[];
  onChange: (next: TicketTypeDraft[]) => void;
  collectNames: boolean;
  onCollectNamesChange: (next: boolean) => void;
  errors: Record<string, string>;
  disabled: boolean;
  /** The event's max places per booking (the total of one booking's tickets). */
  maxPlaces: number;
  /** A recurring series: the types go to every upcoming date, without sales windows (dates do not repeat). */
  series?: boolean;
}) {
  const { t } = useTranslation();
  const full = value.length >= MAX_TICKET_TYPES;
  const update = (key: string, patch: Partial<TicketTypeDraft>) =>
    onChange(value.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const move = (index: number, delta: number) => {
    const next = [...value];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item!);
    onChange(next);
  };
  return (
    <div data-testid="ticket-types" className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("tickets.editor.intro")}</p>
      {series && (
        <p data-testid="ticket-types-series-note" className="text-xs text-muted-foreground">
          {t("tickets.editor.seriesNote")}
        </p>
      )}
      <div className="space-y-1">
        <div className="flex min-h-11 items-center gap-3">
          <Switch
            id="ticket-types-collect-names"
            data-testid="ticket-types-collect-names"
            checked={collectNames}
            disabled={disabled}
            aria-describedby="ticket-types-collect-names-hint"
            onCheckedChange={onCollectNamesChange}
          />
          <Label htmlFor="ticket-types-collect-names">{t("tickets.editor.collectNames")}</Label>
        </div>
        <p id="ticket-types-collect-names-hint" className="text-xs text-muted-foreground">
          {t("tickets.editor.collectNamesHint")}
        </p>
      </div>
      {value.length === 0 && (
        <p data-testid="ticket-types-empty" className="text-sm text-muted-foreground">
          {t("tickets.editor.none")}
        </p>
      )}
      {value.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t("tickets.editor.maxPlacesNote", { count: maxPlaces })}
        </p>
      )}
      <ol className="space-y-3">
        {value.map((d, index) => {
          const id = `ticket-type-${d.key}`;
          const error = errors[d.key];
          return (
            <li
              key={d.key}
              data-testid="ticket-types-item"
              data-index={index}
              className="space-y-3 rounded-lg border p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">
                  {t("tickets.editor.number", { number: index + 1 })}
                  {d.booked > 0 && (
                    <span
                      data-testid="ticket-types-booked"
                      className="ml-2 font-normal text-muted-foreground"
                    >
                      {t("tickets.editor.booked", { count: d.booked })}
                    </span>
                  )}
                </span>
                <div className="flex items-center">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11"
                    data-testid="ticket-types-up"
                    aria-label={t("tickets.editor.moveUp", { number: index + 1 })}
                    disabled={disabled || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp className="size-4" aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11"
                    data-testid="ticket-types-down"
                    aria-label={t("tickets.editor.moveDown", { number: index + 1 })}
                    disabled={disabled || index === value.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown className="size-4" aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11 text-destructive"
                    data-testid="ticket-types-remove"
                    aria-label={t("tickets.editor.remove", { number: index + 1 })}
                    disabled={disabled}
                    onClick={() => onChange(value.filter((x) => x.key !== d.key))}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-name`}>{t("tickets.editor.name")}</Label>
                  <Input
                    id={`${id}-name`}
                    data-testid="ticket-types-name"
                    value={d.name}
                    maxLength={TICKET_LIMITS.name}
                    disabled={disabled}
                    aria-invalid={!!error}
                    aria-describedby={error ? `${id}-error` : undefined}
                    onChange={(e) => update(d.key, { name: e.target.value })}
                    className="h-11"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-price`}>{t("tickets.editor.price")}</Label>
                  <Input
                    id={`${id}-price`}
                    data-testid="ticket-types-price"
                    inputMode="decimal"
                    value={d.price}
                    placeholder={t("tickets.free")}
                    disabled={disabled}
                    aria-describedby={`${id}-price-hint`}
                    onChange={(e) => update(d.key, { price: e.target.value })}
                    className="h-11"
                  />
                  <p id={`${id}-price-hint`} className="text-xs text-muted-foreground">
                    {t("tickets.editor.priceHint")}
                  </p>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-description`}>{t("tickets.editor.description")}</Label>
                <Input
                  id={`${id}-description`}
                  data-testid="ticket-types-description"
                  value={d.description}
                  maxLength={TICKET_LIMITS.description}
                  disabled={disabled}
                  onChange={(e) => update(d.key, { description: e.target.value })}
                  className="h-11"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-capacity`}>{t("tickets.editor.capacity")}</Label>
                  <Input
                    id={`${id}-capacity`}
                    data-testid="ticket-types-capacity"
                    type="number"
                    min={Math.max(d.booked, 1)}
                    step={1}
                    value={d.capacity}
                    disabled={disabled}
                    aria-describedby={`${id}-capacity-hint`}
                    onChange={(e) => update(d.key, { capacity: e.target.value })}
                    className="h-11"
                  />
                  <p id={`${id}-capacity-hint`} className="text-xs text-muted-foreground">
                    {t("tickets.editor.capacityHint")}
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-max`}>{t("tickets.editor.maxPerBooking")}</Label>
                  <select
                    id={`${id}-max`}
                    data-testid="ticket-types-max"
                    value={d.max_per_booking}
                    disabled={disabled}
                    onChange={(e) => update(d.key, { max_per_booking: Number(e.target.value) })}
                    className={selectClass}
                  >
                    {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {!series && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={`${id}-sales-start`}>{t("tickets.editor.salesStart")}</Label>
                    <Input
                      id={`${id}-sales-start`}
                      data-testid="ticket-types-sales-start"
                      type="datetime-local"
                      value={d.sales_start}
                      disabled={disabled}
                      onChange={(e) => update(d.key, { sales_start: e.target.value })}
                      className="h-11"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`${id}-sales-end`}>{t("tickets.editor.salesEnd")}</Label>
                    <Input
                      id={`${id}-sales-end`}
                      data-testid="ticket-types-sales-end"
                      type="datetime-local"
                      value={d.sales_end}
                      disabled={disabled}
                      onChange={(e) => update(d.key, { sales_end: e.target.value })}
                      className="h-11"
                    />
                  </div>
                </div>
              )}
              <div className="space-y-1">
                <div className="flex min-h-11 items-center gap-3">
                  <Switch
                    id={`${id}-counts`}
                    data-testid="ticket-types-counts"
                    checked={d.counts_toward_capacity}
                    disabled={disabled}
                    aria-describedby={`${id}-counts-hint`}
                    onCheckedChange={(v) => update(d.key, { counts_toward_capacity: v })}
                  />
                  <Label htmlFor={`${id}-counts`}>{t("tickets.editor.counts")}</Label>
                </div>
                <p id={`${id}-counts-hint`} className="text-xs text-muted-foreground">
                  {t("tickets.editor.countsHint")}
                </p>
              </div>
              <div className="flex min-h-11 items-center gap-3">
                <Switch
                  id={`${id}-members`}
                  data-testid="ticket-types-members-only"
                  checked={d.members_only}
                  disabled={disabled}
                  onCheckedChange={(v) => update(d.key, { members_only: v })}
                />
                <Label htmlFor={`${id}-members`}>{t("tickets.editor.membersOnly")}</Label>
              </div>
              {error && (
                <p
                  id={`${id}-error`}
                  role="alert"
                  data-testid="ticket-types-error"
                  className="text-sm text-destructive"
                >
                  {t(error, { count: d.booked })}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {full && (
        <p className="text-sm text-muted-foreground">
          {t("tickets.editor.full", { count: MAX_TICKET_TYPES })}
        </p>
      )}
      <Button
        type="button"
        variant="outline"
        className="h-11"
        data-testid="ticket-types-add"
        disabled={disabled || full}
        onClick={() => onChange([...value, blankTicketType(maxPlaces)])}
      >
        <Plus className="size-4" aria-hidden />
        {t("tickets.editor.add")}
      </Button>
    </div>
  );
}
