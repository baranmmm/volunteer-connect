import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireMember } from "@/lib/require-member";
import {
  answersSchema,
  mapQuestionIds,
  questionInputSchema,
  questionsSchema,
  type EventQuestion,
} from "./event-questions";

// Registration questions and a member's own answers. Every call is a user-scoped RPC; the database checks who may
// read or change them (20261231090000_event_registration_forms.sql).
const eventId = z.object({ eventId: z.string().uuid() });
const fail = (error: { message: string } | null) => {
  if (error) throw new Error(error.message);
};

export const getEventQuestions = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_event_questions", { p_event: data.eventId });
    fail(result.error);
    return questionsSchema.parse(result.data ?? []);
  });

/** Events whose questions the caller can copy (events they manage that ask questions), newest first. */
export const listQuestionSources = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .handler(async ({ context }) => {
    const result = await context.supabase.rpc("list_question_source_events", { p_limit: 50 });
    fail(result.error);
    return z
      .array(
        z.object({
          id: z.string().uuid(),
          title: z.string(),
          starts_at: z.string().nullable(),
          count: z.number().int(),
        }),
      )
      .parse(result.data ?? []);
  });

const London = "Europe/London";
const todayLondon = () => new Intl.DateTimeFormat("en-CA", { timeZone: London }).format(new Date());

/**
 * Saves the questions of an event. `scope` "series" (a new recurring event, or an edit of "this and following" / "all")
 * also updates the series' template and its upcoming occurrences ("following": from this one on). Returns how many
 * occurrences could not be updated (for example a question there has answers and its type changed).
 */
export const saveEventQuestions = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(
    eventId.extend({
      questions: z.array(questionInputSchema).max(30),
      scope: z.enum(["event", "following", "all"]),
      /** The event the list was loaded from, when it differs from eventId (an edit of a series can return a new id). */
      loadedFrom: z.string().uuid().nullable().optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase;
    const read = async (id: string): Promise<EventQuestion[]> => {
      const result = await db.rpc("get_event_questions", { p_event: id });
      fail(result.error);
      return questionsSchema.parse(result.data ?? []);
    };
    const write = async (id: string, list: unknown[]) => {
      const result = await db.rpc("set_event_questions", {
        p_event: id,
        p_questions: list as never,
      });
      fail(result.error);
    };
    // The ids in the list belong to the event it was loaded from; on any other event they are matched (mapQuestionIds).
    const loadedFrom = data.loadedFrom ?? data.eventId;
    const source = await read(loadedFrom).catch(() => [] as EventQuestion[]);
    const listFor = async (id: string) =>
      id === loadedFrom ? data.questions : mapQuestionIds(source, await read(id), data.questions);
    await write(data.eventId, await listFor(data.eventId));
    if (data.scope === "event") return { failed: 0 };

    const self = await db
      .from("events")
      .select("id, series_id, start_at, start_date")
      .eq("id", data.eventId)
      .maybeSingle();
    fail(self.error);
    if (!self.data?.series_id) return { failed: 0 };
    const series = await db
      .from("event_series")
      .select("media_event_id")
      .eq("id", self.data.series_id)
      .maybeSingle();
    fail(series.error);
    const occurrences = await db
      .from("events")
      .select("id, start_at, start_date")
      .eq("series_id", self.data.series_id)
      .eq("series_template", false)
      .is("deleted_at", null)
      .neq("id", data.eventId);
    fail(occurrences.error);
    const startKey = (e: { start_at: string | null; start_date: string | null }) =>
      e.start_at ?? e.start_date ?? "";
    const from = startKey(self.data);
    const now = new Date().toISOString(),
      today = todayLondon();
    const targets = [
      ...(series.data?.media_event_id ? [series.data.media_event_id] : []),
      ...(occurrences.data ?? [])
        .filter((e) => (e.start_at ? e.start_at > now : (e.start_date ?? "") > today))
        .filter((e) => data.scope === "all" || startKey(e) >= from)
        .map((e) => e.id),
    ];
    let failed = 0;
    for (const id of targets) {
      try {
        await write(id, await listFor(id));
      } catch {
        failed++;
      }
    }
    return { failed };
  });

const myAnswers = z
  .object({
    registration_id: z.string().uuid(),
    questions: questionsSchema,
    answers: answersSchema,
  })
  .nullable();

/** The caller's registration answers for an event (null when not registered). */
export const getMyRegistrationAnswers = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId)
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("get_my_registration_answers", {
      p_event: data.eventId,
    });
    fail(result.error);
    return myAnswers.parse(result.data ?? null);
  });

export const setMyRegistrationAnswers = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(eventId.extend({ answers: answersSchema }))
  .handler(async ({ data, context }) => {
    const result = await context.supabase.rpc("set_my_registration_answers", {
      p_event: data.eventId,
      p_answers: data.answers as never,
    });
    fail(result.error);
    return myAnswers.parse(result.data ?? null);
  });
