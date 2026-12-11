import { z } from "zod";

/**
 * Registration questions (20261231090000_event_registration_forms.sql). Name and email are always asked and are not
 * questions. The rules here mirror the database (set_event_questions, registration_answers_clean), which stays the
 * real check; these give the form its messages before anything is sent.
 */
export const QUESTION_TYPES = [
  "short_text",
  "long_text",
  "single_choice",
  "multiple_choice",
  "checkbox",
  "number",
  "phone",
  "email",
  "date",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
export const CHOICE_TYPES: readonly QuestionType[] = ["single_choice", "multiple_choice"];
export const MAX_QUESTIONS = 30;
export const MAX_OPTIONS = 30;
export const LIMITS = {
  label: 300,
  help: 500,
  option: 100,
  shortText: 300,
  longText: 2000,
  other: 300,
};

export const questionSchema = z.object({
  id: z.string().uuid(),
  position: z.number().int(),
  type: z.enum(QUESTION_TYPES),
  label: z.string(),
  help: z.string().nullable(),
  required: z.boolean(),
  options: z.array(z.string()),
  allow_other: z.boolean(),
  /** Asked for each person of a booking (only when the event collects names). */
  per_person: z.boolean().default(false),
  /** Only in the attendee list: a question removed after people answered it. */
  archived: z.boolean().optional(),
});
export type EventQuestion = z.infer<typeof questionSchema>;
export const questionsSchema = z.array(questionSchema);

/** A question being edited in the form builder (`id` null until saved; `key` is stable for React lists). */
export type DraftQuestion = {
  key: string;
  id: string | null;
  type: QuestionType;
  label: string;
  help: string;
  required: boolean;
  /** One option per line in the builder. */
  options: string;
  allow_other: boolean;
  per_person: boolean;
};

/** What set_event_questions takes. */
export const questionInputSchema = z.object({
  id: z.string().uuid().nullable(),
  type: z.enum(QUESTION_TYPES),
  label: z.string().trim().min(1).max(LIMITS.label),
  help: z.string().trim().max(LIMITS.help),
  required: z.boolean(),
  options: z.array(z.string().trim().min(1).max(LIMITS.option)).max(MAX_OPTIONS),
  allow_other: z.boolean(),
  per_person: z.boolean(),
});
export type QuestionInput = z.infer<typeof questionInputSchema>;

let counter = 0;
export const newKey = () => `q${Date.now().toString(36)}${(counter++).toString(36)}`;

export function draftFromQuestion(q: EventQuestion, keepId = true): DraftQuestion {
  return {
    key: newKey(),
    id: keepId ? q.id : null,
    type: q.type,
    label: q.label,
    help: q.help ?? "",
    required: q.required,
    options: q.options.join("\n"),
    allow_other: q.allow_other,
    per_person: q.per_person,
  };
}

export function blankQuestion(type: QuestionType = "short_text"): DraftQuestion {
  return {
    key: newKey(),
    id: null,
    type,
    label: "",
    help: "",
    required: false,
    options: "",
    allow_other: false,
    per_person: false,
  };
}

export const optionLines = (text: string) =>
  text
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

/** Builder errors by question key (locale keys), or {} when the list can be saved. */
export function draftErrors(drafts: DraftQuestion[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const d of drafts) {
    const options = optionLines(d.options);
    if (!d.label.trim()) errors[d.key] = "eventQuestions.errors.label";
    else if (d.label.trim().length > LIMITS.label)
      errors[d.key] = "eventQuestions.errors.labelLong";
    else if (d.help.trim().length > LIMITS.help) errors[d.key] = "eventQuestions.errors.helpLong";
    else if (CHOICE_TYPES.includes(d.type)) {
      if (!options.length) errors[d.key] = "eventQuestions.errors.options";
      else if (options.length > MAX_OPTIONS) errors[d.key] = "eventQuestions.errors.tooManyOptions";
      else if (options.some((o) => o.length > LIMITS.option))
        errors[d.key] = "eventQuestions.errors.optionLong";
      else if (new Set(options.map((o) => o.toLowerCase())).size !== options.length)
        errors[d.key] = "eventQuestions.errors.duplicateOptions";
    }
  }
  return errors;
}

export function toQuestionInput(d: DraftQuestion): QuestionInput {
  const choice = CHOICE_TYPES.includes(d.type);
  return {
    id: d.id,
    type: d.type,
    label: d.label.trim(),
    help: d.help.trim(),
    required: d.required,
    options: choice ? optionLines(d.options) : [],
    allow_other: choice && d.allow_other,
    per_person: d.per_person,
  };
}

/** Same list (order, content) as what was loaded: nothing to save. */
export function sameQuestions(a: DraftQuestion[], b: DraftQuestion[]) {
  return JSON.stringify(a.map(toQuestionInput)) === JSON.stringify(b.map(toQuestionInput));
}

// ---------------------------------------------------------------------------------------------------------------
// Ready-made questions. Labels and options are written in the language the organiser uses the Hub in; they are stored
// as plain text like any question, so organisers can change them.

export const TEMPLATES = ["dietary", "access", "heardFrom", "organisation"] as const;
export type TemplateName = (typeof TEMPLATES)[number];

export function templateQuestion(name: TemplateName, t: (key: string) => string): DraftQuestion {
  const text = (key: string) => t(`eventQuestions.templates.${name}.${key}`);
  // Options are one per line in the locale files (as in the builder).
  const options = () => text("options");
  switch (name) {
    case "dietary":
      return {
        ...blankQuestion("multiple_choice"),
        label: text("label"),
        help: text("help"),
        options: options(),
        allow_other: true,
      };
    case "access":
      return { ...blankQuestion("long_text"), label: text("label"), help: text("help") };
    case "heardFrom":
      return {
        ...blankQuestion("single_choice"),
        label: text("label"),
        options: options(),
        allow_other: true,
      };
    case "organisation":
      return { ...blankQuestion("short_text"), label: text("label") };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Answers

/** An answer as stored (registration_answers.value). */
export type AnswerValue =
  string | number | boolean | { other: string } | { choices: string[]; other: string | null };
export const answerValueSchema = z.union([
  z.string().max(2000),
  z.number(),
  z.boolean(),
  z.object({ other: z.string().max(300) }),
  z.object({
    choices: z.array(z.string().max(100)).max(30),
    other: z.string().max(300).nullable(),
  }),
]);
/** {question id: answer}; the database checks every answer against the event's questions. */
export const answersSchema = z.record(z.string().uuid(), answerValueSchema);

/** What the registration form holds per question while it is being filled in. */
export type AnswerDraft = {
  text?: string;
  checked?: boolean;
  /** Single choice: the option, or OTHER. */
  choice?: string;
  choices?: string[];
  otherOn?: boolean;
  other?: string;
};
export const OTHER = "__other__";
export type AnswerDrafts = Record<string, AnswerDraft>;

const PHONE = /^\+?[0-9 ()-]{5,40}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A stored answer back into the form (editing one's answers). */
export function draftFromAnswer(q: EventQuestion, value: unknown): AnswerDraft {
  if (value === undefined || value === null) return {};
  switch (q.type) {
    case "checkbox":
      return { checked: value === true };
    case "number":
      return { text: typeof value === "number" ? String(value) : "" };
    case "single_choice":
      if (typeof value === "string") return { choice: value };
      if (value && typeof value === "object" && "other" in value)
        return { choice: OTHER, other: String((value as { other: unknown }).other ?? "") };
      return {};
    case "multiple_choice": {
      const v = value as { choices?: unknown; other?: unknown };
      const other = typeof v.other === "string" ? v.other : "";
      return {
        choices: Array.isArray(v.choices) ? v.choices.map(String) : [],
        otherOn: !!other,
        other,
      };
    }
    default:
      return { text: typeof value === "string" ? value : "" };
  }
}

export const draftsFromAnswers = (questions: EventQuestion[], answers: Record<string, unknown>) =>
  Object.fromEntries(
    questions.map((q) => [q.id, draftFromAnswer(q, answers[q.id])]),
  ) as AnswerDrafts;

/** The answer to send, or undefined when the question is left empty. */
export function answerValue(q: EventQuestion, d: AnswerDraft | undefined): AnswerValue | undefined {
  if (!d) return undefined;
  switch (q.type) {
    case "checkbox":
      return d.checked === undefined ? undefined : d.checked;
    case "number": {
      const s = (d.text ?? "").trim();
      return s === "" ? undefined : Number(s);
    }
    case "single_choice":
      if (!d.choice) return undefined;
      if (d.choice === OTHER) {
        const other = (d.other ?? "").trim();
        return other ? { other } : undefined;
      }
      return d.choice;
    case "multiple_choice": {
      const choices = q.options.filter((o) => (d.choices ?? []).includes(o));
      const other = d.otherOn ? (d.other ?? "").trim() || null : null;
      return choices.length || other ? { choices, other } : undefined;
    }
    default: {
      const s = (d.text ?? "").trim();
      return s === "" ? undefined : s;
    }
  }
}

/** Form errors by question id (locale keys). */
export function answerErrors(
  questions: EventQuestion[],
  drafts: AnswerDrafts,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const q of questions) {
    const d = drafts[q.id];
    const v = answerValue(q, d);
    if (v === undefined || (q.type === "checkbox" && v === false)) {
      if (q.required)
        errors[q.id] =
          q.type === "checkbox"
            ? "eventQuestions.answerErrors.tick"
            : "eventQuestions.answerErrors.required";
      else if (q.type === "single_choice" && d?.choice === OTHER)
        errors[q.id] = "eventQuestions.answerErrors.other";
      continue;
    }
    if (typeof v === "string") {
      if (q.type === "short_text" && v.length > LIMITS.shortText)
        errors[q.id] = "eventQuestions.answerErrors.tooLong";
      if (q.type === "long_text" && v.length > LIMITS.longText)
        errors[q.id] = "eventQuestions.answerErrors.tooLong";
      if (q.type === "phone" && !PHONE.test(v)) errors[q.id] = "eventQuestions.answerErrors.phone";
      if (q.type === "email" && (v.length > 254 || !EMAIL.test(v)))
        errors[q.id] = "eventQuestions.answerErrors.email";
      if (q.type === "date" && (!DATE.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))))
        errors[q.id] = "eventQuestions.answerErrors.date";
    }
    if (typeof v === "number" && (!Number.isFinite(v) || Math.abs(v) > 1e9))
      errors[q.id] = "eventQuestions.answerErrors.number";
    if (typeof v === "object" && "other" in v && v.other && v.other.length > LIMITS.other)
      errors[q.id] = "eventQuestions.answerErrors.tooLong";
    if (q.type === "multiple_choice" && d?.otherOn && !(d.other ?? "").trim() && !errors[q.id])
      errors[q.id] = "eventQuestions.answerErrors.other";
  }
  return errors;
}

/** The answers object for register_for_event / guest_register / set_my_registration_answers. */
export function answersPayload(questions: EventQuestion[], drafts: AnswerDrafts) {
  const out: Record<string, AnswerValue> = {};
  for (const q of questions) {
    const v = answerValue(q, drafts[q.id]);
    if (v !== undefined) out[q.id] = v;
  }
  return out;
}

/** An answer as text (attendee list, CSV, "your answers"). `yes`/`no` are the translated words for a checkbox. */
export function answerText(value: unknown, words: { yes: string; no: string }): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "boolean") return value ? words.yes : words.no;
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (typeof value === "object") {
    const v = value as { choices?: unknown; other?: unknown };
    const parts = Array.isArray(v.choices) ? v.choices.map(String) : [];
    if (typeof v.other === "string" && v.other) parts.push(v.other);
    return parts.join(", ");
  }
  return "";
}

// ---------------------------------------------------------------------------------------------------------------
// Recurring events: the same list goes to the series' template (new occurrences copy it) and to each upcoming
// occurrence. Every event has its own question ids, so an edited question is found on another occurrence by the label
// and type it had on the event that was edited; a new question is new everywhere, and questions left out are removed
// (archived where people already answered them).

type Matchable = { id: string; type: string; label: string };
export function mapQuestionIds<T extends { id: string | null }>(
  source: Matchable[],
  target: Matchable[],
  next: T[],
): T[] {
  const used = new Set<string>();
  return next.map((item) => {
    if (!item.id) return item;
    const was = source.find((s) => s.id === item.id);
    const match =
      was &&
      target.find(
        (q) =>
          !used.has(q.id) &&
          q.type === was.type &&
          q.label.trim().toLowerCase() === was.label.trim().toLowerCase(),
      );
    if (match) used.add(match.id);
    return { ...item, id: match ? match.id : null };
  });
}
