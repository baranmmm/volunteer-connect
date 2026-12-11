import { describe, expect, it } from "vitest";
import {
  answerErrors,
  answersPayload,
  answerText,
  blankQuestion,
  draftErrors,
  draftFromAnswer,
  mapQuestionIds,
  OTHER,
  sameQuestions,
  templateQuestion,
  toQuestionInput,
  type EventQuestion,
} from "@/lib/event-questions";
import en from "@/locales/en.json";

const q = (
  id: string,
  type: EventQuestion["type"],
  extra: Partial<EventQuestion> = {},
): EventQuestion => ({
  id: `00000000-0000-4000-8000-00000000000${id}`,
  per_person: false,
  position: 0,
  type,
  label: `Q${id}`,
  help: null,
  required: false,
  options: [],
  allow_other: false,
  ...extra,
});

describe("question builder rules", () => {
  it("needs a label, and options (distinct) for choice questions", () => {
    const empty = blankQuestion();
    const choice = {
      ...blankQuestion("single_choice"),
      label: "Diet",
      options: "Vegan\n vegan \n",
    };
    const ok = { ...blankQuestion("multiple_choice"), label: "Diet", options: "Vegan\n\nHalal" };
    expect(draftErrors([empty, choice, ok])).toEqual({
      [empty.key]: "eventQuestions.errors.label",
      [choice.key]: "eventQuestions.errors.duplicateOptions",
    });
    expect(toQuestionInput(ok).options).toEqual(["Vegan", "Halal"]);
    // Options and "Other" are dropped when the type is not a choice.
    expect(toQuestionInput({ ...ok, type: "short_text", allow_other: true })).toMatchObject({
      options: [],
      allow_other: false,
    });
  });

  it("sees an unchanged list as nothing to save", () => {
    const a = { ...blankQuestion(), label: "A" };
    expect(sameQuestions([a], [{ ...a, key: "other", label: "A " }])).toBe(true);
    expect(sameQuestions([a], [{ ...a, required: true }])).toBe(false);
  });

  it("builds ready-made questions from the locale (options one per line)", () => {
    const t = (key: string) =>
      key
        .split(".")
        .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], en) as string;
    const dietary = templateQuestion("dietary", t);
    expect(dietary).toMatchObject({
      type: "multiple_choice",
      label: "Dietary requirements",
      allow_other: true,
    });
    expect(dietary.options.split("\n")).toContain("Vegetarian");
    expect(
      draftErrors([dietary, templateQuestion("access", t), templateQuestion("heardFrom", t)]),
    ).toEqual({});
  });
});

describe("answers", () => {
  const text = q("1", "short_text", { required: true });
  const tick = q("2", "checkbox", { required: true });
  const single = q("3", "single_choice", { options: ["A", "B"], allow_other: true });
  const multi = q("4", "multiple_choice", { options: ["X", "Y", "Z"], allow_other: true });
  const num = q("5", "number");
  const phone = q("6", "phone");
  const all = [text, tick, single, multi, num, phone];

  it("reports required, unticked, other-without-text and invalid answers", () => {
    expect(
      answerErrors(all, {
        [single.id]: { choice: OTHER, other: " " },
        [multi.id]: { choices: ["X"], otherOn: true, other: "" },
        [phone.id]: { text: "call me" },
      }),
    ).toEqual({
      [text.id]: "eventQuestions.answerErrors.required",
      [tick.id]: "eventQuestions.answerErrors.tick",
      [single.id]: "eventQuestions.answerErrors.other",
      [multi.id]: "eventQuestions.answerErrors.other",
      [phone.id]: "eventQuestions.answerErrors.phone",
    });
  });

  it("sends the database's formats and leaves empty optional answers out", () => {
    const drafts = {
      [text.id]: { text: "  Hello " },
      [tick.id]: { checked: true },
      [single.id]: { choice: OTHER, other: "Mine" },
      [multi.id]: { choices: ["Z", "X"], otherOn: false, other: "ignored" },
      [num.id]: { text: "" },
    };
    expect(answerErrors(all, drafts)).toEqual({});
    expect(answersPayload(all, drafts)).toEqual({
      [text.id]: "Hello",
      [tick.id]: true,
      [single.id]: { other: "Mine" },
      [multi.id]: { choices: ["X", "Z"], other: null },
    });
  });

  it("reads stored answers back into the form and as text", () => {
    expect(draftFromAnswer(single, { other: "Mine" })).toEqual({ choice: OTHER, other: "Mine" });
    expect(draftFromAnswer(multi, { choices: ["Y"], other: "Q" })).toEqual({
      choices: ["Y"],
      otherOn: true,
      other: "Q",
    });
    expect(draftFromAnswer(num, 12)).toEqual({ text: "12" });
    const words = { yes: "Yes", no: "No" };
    expect(answerText({ choices: ["X", "Y"], other: "Q" }, words)).toBe("X, Y, Q");
    expect(answerText(false, words)).toBe("No");
    expect(answerText(undefined, words)).toBe("");
  });
});

describe("series: matching questions on other occurrences", () => {
  it("finds an edited question by its old label and type; new ones and unmatched ones are new", () => {
    const source = [
      { id: "s1", type: "short_text", label: "Diet" },
      { id: "s2", type: "checkbox", label: "Photos OK" },
    ];
    const target = [
      { id: "t2", type: "checkbox", label: "photos ok" },
      { id: "t1", type: "short_text", label: "Diet" },
    ];
    const next = [
      { id: "s1", label: "Dietary needs" },
      { id: null, label: "New" },
      { id: "s2", label: "Photos OK" },
    ];
    expect(mapQuestionIds(source, target, next).map((x) => x.id)).toEqual(["t1", null, "t2"]);
    expect(
      mapQuestionIds(source, [{ id: "t9", type: "number", label: "Diet" }], next).map((x) => x.id),
    ).toEqual([null, null, null]);
  });
});
