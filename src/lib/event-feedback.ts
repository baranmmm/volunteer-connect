import { z } from "zod";
import {
  answersSchema,
  answerText,
  questionInputSchema,
  questionsSchema,
  type EventQuestion,
} from "./event-questions";
import { csvCell } from "./attendees";

/**
 * Event feedback (20270111090000_event_feedback.sql). Every event's form has three fixed questions (a 1–5 rating,
 * required; "What did you enjoy most?" and "What could we do better?", optional), labelled here in the person's
 * language, plus the organisers' own questions (the registration form's types, at most 20). People who were checked
 * in answer from the end of the event until 14 days after it; the database checks the window and every answer.
 */
export const MAX_FEEDBACK_QUESTIONS = 20;
export const FEEDBACK_TEXT_LIMIT = 2000;
export const RATINGS = [1, 2, 3, 4, 5] as const;

export const feedbackStateSchema = z.enum(["open", "not_yet", "closed", "not_eligible"]);
export type FeedbackState = z.infer<typeof feedbackStateSchema>;

const responseSchema = z.object({
  rating: z.number().int().min(1).max(5),
  enjoyed: z.string().nullable(),
  improve: z.string().nullable(),
  answers: answersSchema,
  share_name: z.boolean(),
  updated_at: z.string(),
});

/** One person's form: whether it can be answered now, the event, the organisers' questions and their response. */
export const feedbackFormSchema = z.object({
  state: feedbackStateSchema,
  closes_at: z.string().nullable().optional(),
  event: z
    .object({
      id: z.string().uuid(),
      title: z.string(),
      all_day: z.boolean().nullable().optional(),
      start_at: z.string().nullable().optional(),
      end_at: z.string().nullable().optional(),
      start_date: z.string().nullable().optional(),
      end_date: z.string().nullable().optional(),
    })
    .optional(),
  questions: questionsSchema.optional(),
  response: responseSchema.nullable().optional(),
});
export type FeedbackForm = z.infer<typeof feedbackFormSchema>;

/** What submit_my_event_feedback / guest_feedback_submit take. */
export const feedbackInputSchema = z.object({
  rating: z.number().int().min(1).max(5),
  enjoyed: z.string().max(FEEDBACK_TEXT_LIMIT),
  improve: z.string().max(FEEDBACK_TEXT_LIMIT),
  answers: answersSchema,
  share_name: z.boolean(),
});
export type FeedbackInput = z.infer<typeof feedbackInputSchema>;

/** The organisers' questions as set_event_feedback_questions takes them (no per-person questions on feedback). */
export const feedbackQuestionInputSchema = questionInputSchema.omit({ per_person: true });

/** The results for the organisers: names only when the person chose to share them, never ids. */
export const feedbackResultsSchema = z.object({
  count: z.number().int(),
  average: z.coerce.number().nullable(),
  ratings: z.record(z.string(), z.number().int()),
  questions: z.array(
    z.object({
      id: z.string().uuid(),
      type: z.string(),
      label: z.string(),
      options: z.array(z.string()),
      archived: z.boolean(),
    }),
  ),
  responses: z.array(
    z.object({
      rating: z.number().int(),
      enjoyed: z.string().nullable(),
      improve: z.string().nullable(),
      answers: answersSchema,
      name: z.string().nullable(),
      date: z.string(),
    }),
  ),
});
export type FeedbackResults = z.infer<typeof feedbackResultsSchema>;

/** The organisers' questions for the answer fields (they are never per person). */
export const formQuestions = (form: FeedbackForm): EventQuestion[] =>
  (form.questions ?? []).map((q) => ({ ...q, per_person: false }));

/** The responses as CSV: date, name, rating, the two fixed questions, then the organisers' questions. */
export function feedbackCsv(
  results: FeedbackResults,
  words: {
    date: string;
    name: string;
    rating: string;
    enjoyed: string;
    improve: string;
    notShared: string;
    yes: string;
    no: string;
  },
): string {
  const header = [
    words.date,
    words.name,
    words.rating,
    words.enjoyed,
    words.improve,
    ...results.questions.map((q) => q.label),
  ];
  const rows = results.responses.map((r) => [
    r.date,
    r.name ?? words.notShared,
    String(r.rating),
    r.enjoyed ?? "",
    r.improve ?? "",
    ...results.questions.map((q) => answerText(r.answers[q.id], words)),
  ]);
  return `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
