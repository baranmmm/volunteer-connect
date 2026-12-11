import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { getEventQuestions } from "@/lib/event-questions.functions";
import { CHOICE_TYPES, type EventQuestion } from "@/lib/event-questions";
import { getTicketOptions, getTicketTypeLabels } from "@/lib/tickets.functions";
import { listMailingFilterOptions, listMailingTags } from "@/lib/mailing-list.functions";
import {
  MAILING_SOURCES,
  type AnswerCondition,
  type MailingFilter,
  type MailingSource,
} from "@/lib/mailing-list";
import { selectClass } from "@/components/tasks/task-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  value: MailingFilter;
  onChange: (next: MailingFilter) => void;
  /** Prefix of the test ids (two builders can be on screen: the contacts filter and a segment being edited). */
  testId: string;
};

/** Every condition a segment can use; all must match. Empty fields are left out of the saved filter. */
export function MailingFilterBuilder({ value, onChange, testId }: Props) {
  const { t } = useTranslation();
  const tagsFn = useServerFn(listMailingTags),
    optionsFn = useServerFn(listMailingFilterOptions);
  const tags = useQuery({ queryKey: ["mailing-tags"], queryFn: () => tagsFn() });
  const options = useQuery({
    queryKey: ["mailing-filter-options"],
    queryFn: () => optionsFn(),
    staleTime: 60_000,
  });
  const set = (patch: Partial<MailingFilter>) => onChange({ ...value, ...patch });
  const toggle = <T extends string>(list: T[] | undefined, id: T, on: boolean) =>
    on ? [...(list ?? []).filter((x) => x !== id), id] : (list ?? []).filter((x) => x !== id);
  const events = options.data?.events ?? [];
  const eventTitle = (id: string) => events.find((e) => e.id === id)?.title ?? id;

  return (
    <div data-testid={testId} className="space-y-5">
      <TagChecks
        label={t("mailing.filter.tagsAny")}
        tags={tags.data ?? []}
        selected={value.tags_any ?? []}
        testId={`${testId}-tags-any`}
        onToggle={(id, on) => set({ tags_any: toggle(value.tags_any, id, on) })}
      />
      <TagChecks
        label={t("mailing.filter.tagsNone")}
        tags={tags.data ?? []}
        selected={value.tags_none ?? []}
        testId={`${testId}-tags-none`}
        onToggle={(id, on) => set({ tags_none: toggle(value.tags_none, id, on) })}
      />
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("mailing.filter.sources")}</legend>
        <div className="flex flex-wrap gap-4">
          {MAILING_SOURCES.map((s) => (
            <label key={s} className="flex min-h-11 items-center gap-2 text-sm">
              <Checkbox
                data-testid={`${testId}-source-${s}`}
                checked={(value.sources ?? []).includes(s)}
                onCheckedChange={(c) =>
                  set({ sources: toggle<MailingSource>(value.sources, s, c === true) })
                }
              />
              {t(`mailing.sources.${s}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-3">
        <DateField
          id={`${testId}-joined-after`}
          label={t("mailing.filter.joinedAfter")}
          value={value.joined_after}
          onChange={(v) => set({ joined_after: v })}
        />
        <DateField
          id={`${testId}-joined-before`}
          label={t("mailing.filter.joinedBefore")}
          value={value.joined_before}
          onChange={(v) => set({ joined_before: v })}
        />
        <DateField
          id={`${testId}-attended-since`}
          label={t("mailing.filter.attendedSince")}
          value={value.attended_since}
          onChange={(v) => set({ attended_since: v })}
        />
      </div>
      <div className="space-y-2 sm:w-1/3">
        <Label htmlFor={`${testId}-min-attended`}>{t("mailing.filter.minAttended")}</Label>
        <Input
          id={`${testId}-min-attended`}
          data-testid={`${testId}-min-attended`}
          type="number"
          min={1}
          max={1000}
          className="h-11"
          value={value.min_attended ?? ""}
          onChange={(e) => {
            const n = Number.parseInt(e.target.value, 10);
            set({ min_attended: Number.isFinite(n) && n >= 1 ? Math.min(n, 1000) : undefined });
          }}
        />
      </div>
      {(["registered_events", "attended_events"] as const).map((key) => (
        <div key={key} className="space-y-2">
          <Label htmlFor={`${testId}-${key}`}>{t(`mailing.filter.${key}`)}</Label>
          <select
            id={`${testId}-${key}`}
            data-testid={`${testId}-${key}`}
            className={selectClass}
            value=""
            onChange={(e) => {
              if (e.target.value) set({ [key]: toggle(value[key], e.target.value, true) });
            }}
          >
            <option value="">{t("mailing.filter.addEvent")}</option>
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap gap-2">
            {(value[key] ?? []).map((id) => (
              <Chip
                key={id}
                label={eventTitle(id)}
                testId={`${testId}-${key}-chip`}
                onRemove={() => set({ [key]: toggle(value[key], id, false) })}
              />
            ))}
          </div>
        </div>
      ))}
      <div className="space-y-2">
        <Label htmlFor={`${testId}-branches`}>{t("mailing.filter.branchesAny")}</Label>
        <select
          id={`${testId}-branches`}
          data-testid={`${testId}-branches`}
          className={selectClass}
          value=""
          onChange={(e) => {
            if (e.target.value)
              set({ branches_any: toggle(value.branches_any, e.target.value, true) });
          }}
        >
          <option value="">{t("mailing.filter.addBranch")}</option>
          {(options.data?.branches ?? []).map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        <div className="flex flex-wrap gap-2">
          {(value.branches_any ?? []).map((id) => (
            <Chip
              key={id}
              label={options.data?.branches.find((b) => b.id === id)?.name ?? id}
              testId={`${testId}-branches-chip`}
              onRemove={() => set({ branches_any: toggle(value.branches_any, id, false) })}
            />
          ))}
        </div>
      </div>
      <TicketTypeConditions
        testId={`${testId}-ticket-types`}
        events={events}
        value={value.ticket_types ?? []}
        onChange={(ticket_types) => set({ ticket_types })}
      />
      <AnswerConditions
        testId={`${testId}-answers`}
        events={events}
        value={value.answers ?? []}
        onChange={(answers) => set({ answers })}
      />
    </div>
  );
}

function TagChecks(props: {
  label: string;
  tags: { id: string; name: string }[];
  selected: string[];
  testId: string;
  onToggle: (id: string, on: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{props.label}</legend>
      {props.tags.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("mailing.tags.none")}</p>
      ) : (
        <div className="flex flex-wrap gap-x-4">
          {props.tags.map((tag) => (
            <label key={tag.id} className="flex min-h-11 items-center gap-2 text-sm">
              <Checkbox
                data-testid={`${props.testId}-option`}
                data-tag-id={tag.id}
                checked={props.selected.includes(tag.id)}
                onCheckedChange={(c) => props.onToggle(tag.id, c === true)}
              />
              {tag.name}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

function DateField(props: {
  id: string;
  label: string;
  value: string | undefined;
  onChange: (v: string | undefined) => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={props.id}>{props.label}</Label>
      <Input
        id={props.id}
        data-testid={props.id}
        type="date"
        className="h-11"
        value={props.value ?? ""}
        onChange={(e) => props.onChange(e.target.value || undefined)}
      />
    </div>
  );
}

function Chip({
  label,
  testId,
  onRemove,
}: {
  label: string;
  testId: string;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Badge variant="secondary" data-testid={testId} className="gap-1 py-1 pl-2 pr-1">
      <span className="max-w-60 truncate">{label}</span>
      <button
        type="button"
        className="rounded p-0.5 hover:bg-muted"
        aria-label={t("mailing.filter.remove", { name: label })}
        onClick={onRemove}
      >
        <X className="size-3" />
      </button>
    </Badge>
  );
}

/** Booked a ticket type: pick an event, then one of its ticket types (any of the chosen types matches). */
function TicketTypeConditions(props: {
  testId: string;
  events: { id: string; title: string }[];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const { t } = useTranslation();
  const optionsFn = useServerFn(getTicketOptions);
  const [eventId, setEventId] = useState("");
  const [labels, setLabels] = useState<Record<string, string>>({});
  const types = useQuery({
    queryKey: ["event-ticket-options", eventId],
    queryFn: () => optionsFn({ data: { eventId } }),
    enabled: !!eventId,
  });
  const list = types.data?.types ?? [];
  const title = props.events.find((e) => e.id === eventId)?.title ?? "";
  // A saved segment's types: their event and type names come from the database (not picked in this session).
  const labelsFn = useServerFn(getTicketTypeLabels);
  const unknown = props.value.filter((id) => !labels[id]).sort();
  const saved = useQuery({
    queryKey: ["ticket-type-labels", unknown],
    queryFn: () => labelsFn({ data: { ids: unknown } }),
    enabled: unknown.length > 0,
    staleTime: Infinity,
  });
  const labelOf = (id: string) => {
    const found = saved.data?.find((x) => x.id === id);
    return (
      labels[id] ?? (found ? `${found.event_title}: ${found.name}` : t("mailing.filter.ticketType"))
    );
  };
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{t("mailing.filter.ticketTypes")}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        <select
          aria-label={t("mailing.filter.ticketEvent")}
          data-testid={`${props.testId}-event`}
          className={selectClass}
          value={eventId}
          onChange={(e) => setEventId(e.target.value)}
        >
          <option value="">{t("mailing.filter.ticketEvent")}</option>
          {props.events.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title}
            </option>
          ))}
        </select>
        <select
          aria-label={t("mailing.filter.ticketType")}
          data-testid={`${props.testId}-type`}
          className={selectClass}
          disabled={!eventId || !list.length || props.value.length >= 20}
          value=""
          onChange={(e) => {
            const type = list.find((x) => x.id === e.target.value);
            if (!type) return;
            setLabels({ ...labels, [type.id]: `${title}: ${type.name}` });
            props.onChange([...props.value.filter((x) => x !== type.id), type.id]);
          }}
        >
          <option value="">
            {eventId && types.data && !list.length
              ? t("mailing.filter.noTicketTypes")
              : t("mailing.filter.ticketType")}
          </option>
          {list.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap gap-2">
        {props.value.map((id) => (
          <Chip
            key={id}
            label={labelOf(id)}
            testId={`${props.testId}-chip`}
            onRemove={() => props.onChange(props.value.filter((x) => x !== id))}
          />
        ))}
      </div>
    </fieldset>
  );
}

/** Answer conditions: pick an event, one of its questions, then an option (choices), yes/no (tick) or text. */
function AnswerConditions(props: {
  testId: string;
  events: { id: string; title: string }[];
  value: AnswerCondition[];
  onChange: (next: AnswerCondition[]) => void;
}) {
  const { t } = useTranslation();
  const questionsFn = useServerFn(getEventQuestions);
  const [eventId, setEventId] = useState("");
  const [labels, setLabels] = useState<Record<string, string>>({});
  const questions = useQuery({
    // Per-person questions are answered per named person, not stored as the booking's answers: not offered here.
    queryKey: ["mailing-event-questions", eventId],
    queryFn: async () => (await questionsFn({ data: { eventId } })).filter((q) => !q.per_person),
    enabled: !!eventId,
  });
  const [question, setQuestion] = useState<EventQuestion | null>(null);
  const [answer, setAnswer] = useState("");
  const choice = question && CHOICE_TYPES.includes(question.type);
  const tick = question?.type === "checkbox";
  function add() {
    if (!question || !answer.trim()) return;
    const condition: AnswerCondition = choice
      ? { question_id: question.id, value: answer }
      : tick
        ? { question_id: question.id, value: answer === "yes" }
        : { question_id: question.id, contains: answer.trim() };
    setLabels({ ...labels, [question.id]: question.label });
    props.onChange([...props.value, condition].slice(0, 10));
    setAnswer("");
  }
  const describe = (c: AnswerCondition) => {
    const label = labels[c.question_id] ?? t("mailing.filter.question");
    if ("contains" in c) return t("mailing.filter.answerContains", { label, text: c.contains });
    const v =
      c.value === "__other__"
        ? t("eventQuestions.other")
        : typeof c.value === "boolean"
          ? t(c.value ? "mailing.yes" : "mailing.no")
          : String(c.value);
    return t("mailing.filter.answerIs", { label, value: v });
  };
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{t("mailing.filter.answers")}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        <select
          aria-label={t("mailing.filter.answerEvent")}
          data-testid={`${props.testId}-event`}
          className={selectClass}
          value={eventId}
          onChange={(e) => {
            setEventId(e.target.value);
            setQuestion(null);
            setAnswer("");
          }}
        >
          <option value="">{t("mailing.filter.answerEvent")}</option>
          {props.events.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title}
            </option>
          ))}
        </select>
        <select
          aria-label={t("mailing.filter.question")}
          data-testid={`${props.testId}-question`}
          className={selectClass}
          disabled={!eventId || !questions.data?.length}
          value={question?.id ?? ""}
          onChange={(e) => {
            setQuestion(questions.data?.find((q) => q.id === e.target.value) ?? null);
            setAnswer("");
          }}
        >
          <option value="">
            {eventId && questions.data && !questions.data.length
              ? t("mailing.filter.noQuestions")
              : t("mailing.filter.question")}
          </option>
          {(questions.data ?? []).map((q) => (
            <option key={q.id} value={q.id}>
              {q.label}
            </option>
          ))}
        </select>
      </div>
      {question && (
        <div className="flex flex-col gap-2 sm:flex-row">
          {choice || tick ? (
            <select
              aria-label={t("mailing.filter.answerValue")}
              data-testid={`${props.testId}-value`}
              className={selectClass}
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
            >
              <option value="">{t("mailing.filter.answerValue")}</option>
              {tick ? (
                <>
                  <option value="yes">{t("mailing.yes")}</option>
                  <option value="no">{t("mailing.no")}</option>
                </>
              ) : (
                <>
                  {question.options.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                  {question.allow_other && (
                    <option value="__other__">{t("eventQuestions.other")}</option>
                  )}
                </>
              )}
            </select>
          ) : (
            <Input
              aria-label={t("mailing.filter.answerContainsInput")}
              placeholder={t("mailing.filter.answerContainsInput")}
              data-testid={`${props.testId}-contains`}
              className="h-11"
              maxLength={200}
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
            />
          )}
          <Button
            type="button"
            variant="outline"
            className="h-11"
            data-testid={`${props.testId}-add`}
            disabled={!answer.trim() || props.value.length >= 10}
            onClick={add}
          >
            {t("mailing.filter.addCondition")}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {props.value.map((c, i) => (
          <Chip
            key={`${c.question_id}-${i}`}
            label={describe(c)}
            testId={`${props.testId}-chip`}
            onRemove={() => props.onChange(props.value.filter((_, j) => j !== i))}
          />
        ))}
      </div>
    </fieldset>
  );
}
