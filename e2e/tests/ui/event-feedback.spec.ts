// Event feedback: the organiser's own questions (after the three fixed ones) and the results on the attendees page
// (names only when shared, CSV); people the list is shared with see no feedback; the public /e/feedback page refuses
// a missing token and another link's token. Answering needs an event that has ended, which a published event cannot
// be moved to through the API: the form, the window and the answers are covered by event-feedback-db.test.ts,
// event-feedback-ui.test.tsx and feedback-links.test.ts; here the responses are written with the service role.
import { randomUUID } from "node:crypto";
import { test, expect, runId } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { linkFrom, waitForEmail } from "../../api/outbox";
import { registerAs } from "../../api/registrations";
import { emailDomain } from "../../setup/env";
import { AttendeesPage } from "../../pages/AttendeesPage";
import { EventPage } from "../../pages/EventPage";
import { FeedbackLinkPage } from "../../pages/public/FeedbackLinkPage";
import { GuestLinkPage } from "../../pages/public/GuestLinkPage";
import { GuestRegistrationForm } from "../../pages/public/GuestRegistrationForm";
import { useOwnClientIp } from "../../pages/public/clientIp";

const IN_THREE_DAYS = 3 * 24 * 60;

async function feedbackQuestions(eventId: string) {
  const { data, error } = await adminClient().from("event_feedback_questions").select("id, label, type").eq("event_id", eventId).is("archived_at", null);
  if (error) throw new Error(`read event_feedback_questions: ${error.message}`);
  return data;
}

test.describe("Event feedback", () => {
  test("an organiser adds a feedback question and sees the responses, with a name only when it was shared; a shared volunteer sees no feedback", async ({ freshUser, freshEvent, pageAs }) => {
    test.setTimeout(90_000);
    const manager = await freshUser({ role: "branch_manager" });
    const named = await freshUser({ role: "volunteer" });
    const anonymous = await freshUser({ role: "volunteer" });
    const helper = await freshUser({ role: "volunteer" });
    const event = await freshEvent(manager, { label: "feedback", status: "published", startInMinutes: IN_THREE_DAYS, audience: "public" });

    // No responses yet; the fixed questions are listed and the organiser adds one of their own.
    const page = await pageAs(manager);
    const list = new AttendeesPage(page);
    await list.goto(event.id);
    await expect(list.feedback()).toBeVisible();
    await expect(list.feedbackEmpty()).toBeVisible();
    await list.feedbackQuestionsToggle().click();
    await expect(list.feedbackFixedQuestions().locator("li")).toHaveCount(3);
    const builder = list.feedbackQuestions();
    await expect(builder.getByTestId("event-questions-per-person")).toHaveCount(0);
    await expect(builder.getByTestId("event-questions-template")).toHaveCount(0);
    await expect(list.feedbackQuestionsSave()).toBeDisabled();
    await builder.getByTestId("event-questions-add").click();
    await builder.getByTestId("event-questions-label").fill("Would you come again?");
    await builder.getByTestId("event-questions-type").selectOption("checkbox");
    await list.feedbackQuestionsSave().click();
    await expect(page.getByTestId("toast-success")).toBeVisible();
    await expect.poll(() => feedbackQuestions(event.id)).toEqual([expect.objectContaining({ label: "Would you come again?", type: "checkbox" })]);
    const [question] = await feedbackQuestions(event.id);

    // Two responses (written with the service role: the event has not ended): one shares the name, one does not.
    const regNamed = await registerAs(named.email, event.id);
    const regAnonymous = await registerAs(anonymous.email, event.id);
    const { error } = await adminClient().from("event_feedback").insert([
      { registration_id: regNamed.registration_id, event_id: event.id, rating: 5, enjoyed: "The speakers", improve: null, answers: { [question!.id]: true }, share_name: true },
      { registration_id: regAnonymous.registration_id, event_id: event.id, rating: 3, enjoyed: null, improve: "More chairs", answers: {}, share_name: false },
    ]);
    if (error) throw new Error(`insert event_feedback: ${error.message}`);

    await page.reload();
    await expect(list.feedbackCount()).toHaveAttribute("data-count", "2", { timeout: 15_000 });
    await expect(list.feedbackAverage()).toBeVisible();
    await expect(list.feedbackRating(5)).toHaveAttribute("data-count", "1");
    await expect(list.feedbackRating(3)).toHaveAttribute("data-count", "1");
    await expect(list.feedbackRating(1)).toHaveAttribute("data-count", "0");
    await list.feedbackResponsesToggle().click();
    await expect(list.feedbackResponses()).toHaveCount(2);
    const section = list.feedback();
    await expect(section).toContainText(named.fullName);
    await expect(section).not.toContainText(anonymous.fullName);
    await expect(section).toContainText("More chairs");

    const csv = await list.downloadCsv(list.feedbackExportCsv());
    expect(csv.name).toBe(`feedback-${event.id}.csv`);
    expect(csv.text).toContain(named.fullName);
    expect(csv.text).not.toContain(anonymous.fullName);
    expect(csv.text).toContain("Would you come again?");
    expect(csv.text).not.toContain(anonymous.email);

    // A volunteer the list is shared with: the list, but no feedback.
    await list.shareWith(helper);
    const helperList = new AttendeesPage(await pageAs(helper));
    await helperList.goto(event.id);
    await expect(helperList.root()).toHaveAttribute("data-access", "shared");
    await expect(helperList.feedback()).toHaveCount(0);

    // Before the event ends there is no "Give feedback" on the event page.
    const detail = new EventPage(await pageAs(named));
    await detail.goto(event.id);
    await expect(detail.registrationStatus()).toBeVisible({ timeout: 15_000 });
    await expect(detail.page.getByTestId("event-feedback-card")).toHaveCount(0);
  });

  test("the feedback page refuses a missing token and a guest's cancel link", async ({ page, freshUser, freshEvent }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "feedback link", status: "published", startInMinutes: IN_THREE_DAYS, audience: "public" });
    const feedback = new FeedbackLinkPage(page);
    await feedback.open("/e/feedback");
    await feedback.expectState("invalid");
    await feedback.open("/e/feedback?t=not-a-token");
    await feedback.expectState("invalid");

    // A real cancel token (signed for "guest-cancel") does not open the feedback form.
    await useOwnClientIp(page);
    const email = `e2e-guest-${runId}-feedback-${randomUUID().slice(0, 8)}@${emailDomain()}`;
    const form = new GuestRegistrationForm(page);
    await form.goto(event.id);
    await form.register({ name: "E2E Guest Feedback", email });
    const link = new GuestLinkPage(page);
    await link.open(linkFrom(await waitForEmail({ template: "guest_confirm", to: email }), "/e/confirm"));
    await link.confirmButton().click();
    await link.expectState("registered");
    const cancel = new URL(linkFrom(await waitForEmail({ template: "registration_confirmed", to: email }), "/e/cancel"));
    const token = cancel.searchParams.get("t");
    expect(token).toBeTruthy();
    await feedback.open(`/e/feedback?t=${encodeURIComponent(token!)}`);
    await feedback.expectState("invalid");
    await expect(feedback.form()).toHaveCount(0);
  });
});
