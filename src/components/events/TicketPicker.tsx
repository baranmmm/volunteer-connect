import { useId } from "react";
import { useTranslation } from "react-i18next";
import { formatDate } from "@/lib/i18n";
import {
  formatPrice,
  TICKET_LIMITS,
  ticketCount,
  ticketLinesText,
  type PersonDraft,
  type TicketChoice,
  type TicketLine,
  type TicketOptions,
} from "@/lib/tickets";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RegistrationQuestions } from "./RegistrationQuestions";

const selectClass =
  "block h-11 w-24 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/**
 * The quantity of each ticket type (member booking dialog and guest form). A full type can still be chosen: the
 * booking then joins the waitlist. Test ids: `ticket-picker`, `ticket-picker-type` (data-ticket-type-id,
 * data-on-sale, data-full), its `ticket-picker-quantity`, `ticket-picker-total` and `ticket-picker-error`.
 */
export function TicketPicker({
  options,
  value,
  onChange,
  error,
  disabled,
}: {
  options: TicketOptions;
  value: TicketChoice;
  onChange: (next: TicketChoice) => void;
  error?: string | undefined;
  disabled?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const uid = useId();
  const total = ticketCount(value);
  const free = t("tickets.free");
  return (
    <fieldset
      data-testid="ticket-picker"
      className="space-y-3"
      aria-describedby={error ? `${uid}-error` : undefined}
    >
      <legend className="text-sm font-medium">{t("tickets.choose")}</legend>
      <ul className="space-y-2">
        {options.types.map((type) => {
          const id = `${uid}-${type.id}`;
          const full = type.spots_left !== null && type.spots_left <= 0;
          const max = Math.min(type.max_per_booking, options.max_places);
          const status = !type.on_sale
            ? type.sales_start && Date.parse(type.sales_start) > Date.now()
              ? t("tickets.onSaleFrom", {
                  date: formatDate(type.sales_start, { dateStyle: "medium", timeStyle: "short" }),
                })
              : t("tickets.salesClosed")
            : full
              ? t("tickets.typeFull")
              : type.spots_left !== null
                ? t("tickets.left", { count: type.spots_left })
                : "";
          return (
            <li
              key={type.id}
              data-testid="ticket-picker-type"
              data-ticket-type-id={type.id}
              data-on-sale={type.on_sale}
              data-full={full}
              className="flex items-start justify-between gap-3 rounded-lg border p-3"
            >
              <div className="min-w-0 space-y-0.5">
                <Label htmlFor={id} className="font-medium">
                  {type.name}
                  <span className="ml-2 font-normal text-muted-foreground">
                    {formatPrice(type.price_pence, free, i18n.language)}
                  </span>
                </Label>
                {type.description && (
                  <p className="text-sm text-muted-foreground">{type.description}</p>
                )}
                {status && (
                  <p className="text-xs text-muted-foreground" data-testid="ticket-picker-status">
                    {status}
                  </p>
                )}
              </div>
              <select
                id={id}
                data-testid="ticket-picker-quantity"
                value={value[type.id] ?? 0}
                disabled={disabled || !type.on_sale}
                onChange={(e) => onChange({ ...value, [type.id]: Number(e.target.value) })}
                className={selectClass}
              >
                {Array.from({ length: max + 1 }, (_, n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </li>
          );
        })}
      </ul>
      <p data-testid="ticket-picker-total" className="text-sm text-muted-foreground">
        {t("tickets.total", { count: total, max: options.max_places })}
      </p>
      {error && (
        <p
          id={`${uid}-error`}
          role="alert"
          data-testid="ticket-picker-error"
          className="text-sm text-destructive"
        >
          {t(error, { max: options.max_places })}
        </p>
      )}
    </fieldset>
  );
}

/**
 * A name (and the per-person questions) for every place of a booking, when the event collects names. Test ids:
 * `booking-people`, `booking-person` (data-index, data-ticket-type-id), `booking-person-name`,
 * `booking-person-name-error`; the questions inside use RegistrationQuestions' ids.
 */
export function PeopleFields({
  options,
  value,
  onChange,
  errors,
  disabled,
}: {
  options: TicketOptions;
  value: PersonDraft[];
  onChange: (next: PersonDraft[]) => void;
  errors: Record<string, { name?: string; answers: Record<string, string> }>;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const uid = useId();
  if (!options.collect_names || !value.length) return null;
  const typeName = (id: string | null) => options.types.find((x) => x.id === id)?.name ?? "";
  const update = (key: string, patch: Partial<PersonDraft>) =>
    onChange(value.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  return (
    <div data-testid="booking-people" className="space-y-4">
      <p className="text-sm font-medium">{t("tickets.peopleTitle")}</p>
      {value.map((p, index) => {
        const id = `${uid}-${p.key}`;
        const error = errors[p.key];
        const type = typeName(p.ticket_type_id);
        return (
          <div
            key={p.key}
            data-testid="booking-person"
            data-index={index}
            data-ticket-type-id={p.ticket_type_id ?? ""}
            className="space-y-3 rounded-lg border p-3"
          >
            <div className="space-y-1.5">
              <Label htmlFor={id}>
                {type
                  ? t("tickets.personWithType", { number: index + 1, type })
                  : t("tickets.person", { number: index + 1 })}
              </Label>
              <Input
                id={id}
                data-testid="booking-person-name"
                autoComplete={index === 0 ? "name" : "off"}
                maxLength={TICKET_LIMITS.person}
                value={p.name}
                disabled={disabled}
                aria-invalid={!!error?.name}
                aria-describedby={error?.name ? `${id}-error` : undefined}
                placeholder={t("tickets.personName")}
                onChange={(e) => update(p.key, { name: e.target.value })}
                className="h-11"
              />
              {error?.name && (
                <p
                  id={`${id}-error`}
                  data-testid="booking-person-name-error"
                  className="text-sm text-destructive"
                >
                  {t(error.name)}
                </p>
              )}
            </div>
            <RegistrationQuestions
              questions={options.person_questions}
              value={p.answers}
              onChange={(answers) => update(p.key, { answers })}
              errors={error?.answers ?? {}}
              {...(disabled === undefined ? {} : { disabled })}
            />
          </div>
        );
      })}
    </div>
  );
}

/** "Tickets: 2 × Adult (£10.00), 1 × Child (Free)" (the member's booking, the guest's manage page). */
export function TicketLinesText({ lines, testId }: { lines: TicketLine[]; testId: string }) {
  const { t, i18n } = useTranslation();
  if (!lines.length) return null;
  return (
    <p data-testid={testId} className="text-sm">
      <span className="font-medium">{t("tickets.yourTickets")}</span>{" "}
      {ticketLinesText(lines, t("tickets.free"), i18n.language)}
    </p>
  );
}
