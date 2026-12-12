import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeedbackFormFields } from "@/components/feedback/FeedbackFormFields";
import { feedbackCsv, type FeedbackForm, type FeedbackResults } from "@/lib/event-feedback";
import { setLanguage } from "@/lib/i18n";

const Q1 = "11111111-1111-4111-8111-111111111111";
const Q2 = "22222222-2222-4222-8222-222222222222";
const form = (patch: Partial<FeedbackForm> = {}): FeedbackForm => ({
  state: "open",
  closes_at: "2027-01-20T21:00:00Z",
  event: { id: "33333333-3333-4333-8333-333333333333", title: "Iftar" },
  questions: [
    {
      id: Q1,
      position: 0,
      type: "single_choice",
      label: "How did you hear about it?",
      help: null,
      required: true,
      options: ["Friends", "Website"],
      allow_other: false,
      per_person: false,
    },
  ],
  response: null,
  ...patch,
});

beforeEach(() => setLanguage("en"));
afterEach(() => {
  cleanup();
  setLanguage("en");
});

describe("the feedback form", () => {
  it("needs a rating and the organisers' required questions, then sends everything (name not shared by default)", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<FeedbackFormFields form={form()} onSubmit={onSubmit} />);
    expect(screen.getByTestId("feedback-share-name")).not.toBeChecked();

    fireEvent.click(screen.getByTestId("feedback-submit"));
    expect(await screen.findByTestId("feedback-error")).toBeVisible();
    expect(onSubmit).not.toHaveBeenCalled();

    const four = screen
      .getAllByTestId("feedback-rating-option")
      .find((b) => b.dataset["rating"] === "4")!;
    fireEvent.click(four);
    expect(four).toHaveAttribute("aria-checked", "true");
    fireEvent.change(screen.getByTestId("feedback-enjoyed"), { target: { value: " The talk " } });
    const question = screen
      .getAllByTestId("registration-question")
      .find((q) => q.dataset["questionId"] === Q1)!;
    fireEvent.click(
      within(question)
        .getAllByTestId("registration-question-option")
        .find((o) => o.dataset["option"] === "Website")!,
    );
    fireEvent.click(screen.getByTestId("feedback-submit"));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        rating: 4,
        enjoyed: "The talk",
        improve: "",
        answers: { [Q1]: "Website" },
        share_name: false,
      }),
    );
  });

  it("starts from the earlier response when changing it", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <FeedbackFormFields
        form={form({
          questions: [],
          response: {
            rating: 2,
            enjoyed: null,
            improve: "More chairs",
            answers: {},
            share_name: true,
            updated_at: "2027-01-07T10:00:00Z",
          },
        })}
        onSubmit={onSubmit}
      />,
    );
    expect(screen.getByTestId("feedback-improve")).toHaveValue("More chairs");
    expect(screen.getByTestId("feedback-share-name")).toBeChecked();
    fireEvent.click(screen.getByTestId("feedback-share-name"));
    fireEvent.click(screen.getByTestId("feedback-submit"));
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        rating: 2,
        enjoyed: "",
        improve: "More chairs",
        answers: {},
        share_name: false,
      }),
    );
  });

  it("shows the database's error (for example a closed form)", async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error("Feedback is closed"));
    render(<FeedbackFormFields form={form({ questions: [] })} onSubmit={onSubmit} />);
    fireEvent.click(screen.getAllByTestId("feedback-rating-option")[4]!);
    fireEvent.click(screen.getByTestId("feedback-submit"));
    expect(await screen.findByTestId("feedback-error")).toHaveTextContent(
      "Feedback for this event is closed.",
    );
  });
});

describe("feedback CSV", () => {
  it("lists every response, the name only when shared, the organisers' questions as columns", () => {
    const results: FeedbackResults = {
      count: 2,
      average: 4,
      ratings: { "1": 0, "2": 0, "3": 1, "4": 0, "5": 1 },
      questions: [
        { id: Q1, type: "single_choice", label: "Heard from", options: ["A"], archived: false },
        { id: Q2, type: "checkbox", label: "Come again?", options: [], archived: true },
      ],
      responses: [
        {
          rating: 5,
          enjoyed: "=HYPERLINK(1)",
          improve: null,
          answers: { [Q1]: "A", [Q2]: true },
          name: "Ayşe",
          date: "2027-01-07",
        },
        {
          rating: 3,
          enjoyed: null,
          improve: 'Say "hi"',
          answers: {},
          name: null,
          date: "2027-01-08",
        },
      ],
    };
    const csv = feedbackCsv(results, {
      date: "Date",
      name: "Name",
      rating: "Rating",
      enjoyed: "Enjoyed",
      improve: "Improve",
      notShared: "Not shared",
      yes: "Yes",
      no: "No",
    });
    const lines = csv
      .replace(/^\uFEFF/, "")
      .trim()
      .split("\r\n");
    expect(lines[0]).toBe('"Date","Name","Rating","Enjoyed","Improve","Heard from","Come again?"');
    expect(lines[1]).toBe('"2027-01-07","Ayşe","5","\'=HYPERLINK(1)","","A","Yes"');
    expect(lines[2]).toBe('"2027-01-08","Not shared","3","","Say ""hi""","",""');
  });
});
