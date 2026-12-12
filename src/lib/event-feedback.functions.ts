import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireMember } from "@/lib/require-member";
import { questionsSchema } from "./event-questions";
import {
  feedbackFormSchema,
  feedbackInputSchema,
  feedbackQuestionInputSchema,
  feedbackResultsSchema,
  MAX_FEEDBACK_QUESTIONS,
  type FeedbackForm,
} from "./event-feedback";

// Event feedback (20270111090000_event_feedback.sql). Members and organisers use user-scoped RPCs, which check who may
// answer, edit the questions or read the results. The thank-you email's link (/e/feedback?t=) reaches the
// service-role-only guest_feedback_* functions after its signature is checked (link purpose "feedback").

const eventId = z.object({ eventId: z.string().uuid() });
const fail = (error: { message: string } | null) => {
  if (error) throw new Error(error.message);
};
const parseForm = (data: unknown): FeedbackForm => feedbackFormSchema.parse(data);

/** The caller's feedback form for an event (state "not_eligible" when they were not checked in). */
export const getMyEventFeedback = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_my_event_feedback", { p_event: data.eventId });
    fail(result.error);
    return parseForm(result.data);
  });

export const submitMyEventFeedback = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId.extend({ feedback: feedbackInputSchema }))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("submit_my_event_feedback", {
      p_event: data.eventId,
      p_feedback: data.feedback as never,
    });
    fail(result.error);
    return parseForm(result.data);
  });

/** The organisers' own questions (to edit them). */
export const getEventFeedbackQuestions = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_event_feedback_questions", {
      p_event: data.eventId,
    });
    fail(result.error);
    return questionsSchema.parse(result.data ?? []);
  });

export const setEventFeedbackQuestions = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(
    eventId.extend({
      questions: z.array(feedbackQuestionInputSchema).max(MAX_FEEDBACK_QUESTIONS),
    }),
  )
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("set_event_feedback_questions", {
      p_event: data.eventId,
      p_questions: data.questions as never,
    });
    fail(result.error);
    return questionsSchema.parse(result.data ?? []);
  });

/** The responses and the rating summary, for the event's organisers. */
export const getEventFeedbackResults = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_event_feedback", { p_event: data.eventId });
    fail(result.error);
    return feedbackResultsSchema.parse(result.data);
  });

// ─── The signed link (no sign-in) ──────────────────────────────────────────────────────────────────────────────

const token = z.object({ token: z.string().min(1).max(100) });
/** A link that is not valid (or whose registration is gone): the page says so. */
export const INVALID_FEEDBACK_LINK = { state: "invalid" } as const;
export type FeedbackLinkView = FeedbackForm | typeof INVALID_FEEDBACK_LINK;

async function linkRegistration(value: string): Promise<string | null> {
  const { verifyLinkToken } = await import("@/lib/email/links.server");
  return verifyLinkToken("feedback", value);
}

async function admin() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

/** The form behind a feedback link. Read only. */
export const getFeedbackByLink = createServerFn({ method: "POST" })
  .inputValidator(token)
  .handler(async ({ data }): Promise<FeedbackLinkView> => {
    const id = await linkRegistration(data.token);
    if (!id) return INVALID_FEEDBACK_LINK;
    const result = await (await admin()).rpc("guest_feedback_form", { p_registration: id });
    fail(result.error);
    return result.data ? parseForm(result.data) : INVALID_FEEDBACK_LINK;
  });

/** Sends (or changes) the response behind a feedback link. */
export const submitFeedbackByLink = createServerFn({ method: "POST" })
  .inputValidator(token.extend({ feedback: feedbackInputSchema }))
  .handler(async ({ data }): Promise<FeedbackLinkView> => {
    const id = await linkRegistration(data.token);
    if (!id) return INVALID_FEEDBACK_LINK;
    const result = await (
      await admin()
    ).rpc("guest_feedback_submit", {
      p_registration: id,
      p_feedback: data.feedback as never,
    });
    fail(result.error);
    return parseForm(result.data);
  });
