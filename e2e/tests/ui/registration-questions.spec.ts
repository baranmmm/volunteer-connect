// Registration questions (PR B of the registration forms): the organiser builds them in the event form (own question,
// ready-made one, reorder), guests answer them on the public page and members when they register, and members change
// their answers until the event starts. The database checks every answer (event-registration-forms-db.test.ts).
import { randomUUID } from "node:crypto";
import { test, expect, runId } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { rpcAs } from "../../api/eventRequests";
import { emailDomain } from "../../setup/env";
import { EventPage } from "../../pages/EventPage";
import { GuestRegistrationForm } from "../../pages/public/GuestRegistrationForm";
import { useOwnClientIp } from "../../pages/public/clientIp";

const IN_FOUR_DAYS = 4 * 24 * 60;
type Question = { id: string; label: string; type: string; required: boolean; options: string[] };

async function questionsOf(eventId: string): Promise<Question[]> {
  const { data, error } = await adminClient()
    .from("event_questions")
    .select("id, label, type, required, options")
    .eq("event_id", eventId)
    .is("archived_at", null)
    .order("position");
  if (error) throw new Error(`read event_questions: ${error.message}`);
  return data as Question[];
}
async function answersOf(registrationId: string) {
  const { data, error } = await adminClient().from("registration_answers").select("question_id, value").eq("registration_id", registrationId);
  if (error) throw new Error(`read registration_answers: ${error.message}`);
  return Object.fromEntries(data.map((a) => [a.question_id, a.value]));
}
async function setQuestions(email: string, eventId: string, questions: Record<string, unknown>[]) {
  const { data, error } = await rpcAs<Question[]>(email, "set_event_questions", { p_event: eventId, p_questions: questions });
  expect(error).toBeNull();
  return data;
}

test.describe("Registration questions", () => {
  test("a branch manager adds, reorders and saves questions in the event form", async ({ freshUser, freshEvent, pageAs }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "questions form", status: "published", startInMinutes: IN_FOUR_DAYS });
    const detail = new EventPage(await pageAs(manager));
    await detail.goto(event.id);
    await detail.editButton().click();
    const form = detail.form();
    await expect(form.root).toBeVisible();
    await form.openSection("questions");
    await expect(form.questions()).toHaveCount(0);

    // A choice question without options is not saved; the section shows the problem.
    await form.addQuestionOf({ label: "T-shirt size", type: "single_choice", required: true });
    await form.publishButton().click();
    await expect(form.questionsError()).toBeVisible();
    await expect(form.question(0).getByTestId("event-questions-error")).toBeVisible();
    await form.question(0).getByTestId("event-questions-options").fill("S\nM\nL");
    // A ready-made question, then moved to the top.
    await form.questionTemplate().selectOption("dietary");
    await expect(form.questions()).toHaveCount(2);
    await expect(form.question(1)).toHaveAttribute("data-type", "multiple_choice");
    await form.question(1).getByTestId("event-questions-up").click();
    await expect(form.question(0)).toHaveAttribute("data-type", "multiple_choice");
    await form.publish();

    const saved = await questionsOf(event.id);
    expect(saved.map((q) => [q.type, q.label, q.required])).toEqual([
      ["multiple_choice", "Dietary requirements", false],
      ["single_choice", "T-shirt size", true],
    ]);
    expect(saved[1]!.options).toEqual(["S", "M", "L"]);

    // Editing again shows them; removing one saves the shorter list.
    await detail.editButton().click();
    await form.openSection("questions");
    await expect(form.questions()).toHaveCount(2);
    await expect(form.question(1).getByTestId("event-questions-label")).toHaveValue("T-shirt size");
    await form.question(0).getByTestId("event-questions-remove").click();
    await form.publish();
    expect((await questionsOf(event.id)).map((q) => q.label)).toEqual(["T-shirt size"]);
  });

  test("a guest answers the questions on the public page; a required one must be answered", async ({ page, freshUser, freshEvent }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "questions guest", status: "published", startInMinutes: IN_FOUR_DAYS, audience: "public" });
    const [diet, org] = await setQuestions(manager.email, event.id, [
      { type: "single_choice", label: "Meal", required: true, options: ["Vegetarian", "Any"], allow_other: true },
      { type: "short_text", label: "Organisation", required: false },
    ]);
    await useOwnClientIp(page);
    const email = `e2e-guest-${runId}-q-${randomUUID().slice(0, 8)}@${emailDomain()}`;
    const form = new GuestRegistrationForm(page);
    await form.goto(event.id);
    await expect(form.question(diet!.id)).toBeVisible();
    await form.fill({ name: "E2E Guest Questions", email });
    await form.submit().click();
    await expect(form.questionError(diet!.id)).toBeVisible();
    await expect(form.error()).toBeVisible();
    await expect(form.sent()).toHaveCount(0);

    await form.question(diet!.id).getByTestId("registration-question-other-toggle").check();
    await form.question(diet!.id).getByTestId("registration-question-other").fill("No onions");
    await form.question(org!.id).getByTestId("registration-question-input").fill("E2E Org");
    await form.submit().click();
    await expect(form.sent()).toBeVisible();

    const guest = await adminClient().from("event_guests").select("registration_id").eq("event_id", event.id).eq("email", email).single();
    expect(await answersOf(guest.data!.registration_id)).toEqual({ [diet!.id]: { other: "No onions" }, [org!.id]: "E2E Org" });
  });

  test("a member answers when registering, sees the answers and changes them before the event", async ({ freshUser, freshEvent, pageAs }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const member = await freshUser({ role: "volunteer" });
    const event = await freshEvent(manager, { label: "questions member", status: "published", startInMinutes: IN_FOUR_DAYS });
    const [tick, choices] = await setQuestions(manager.email, event.id, [
      { type: "checkbox", label: "I can help set up", required: true },
      { type: "multiple_choice", label: "Sessions", required: false, options: ["Morning", "Afternoon"] },
    ]);
    const detail = new EventPage(await pageAs(member));
    await detail.goto(event.id);
    await detail.registerButton().click();
    await expect(detail.answersDialog()).toBeVisible();
    await detail.answersSubmit().click();
    await expect(detail.answersError()).toBeVisible();
    await expect(detail.dialogQuestion(tick!.id).getByTestId("registration-question-error")).toBeVisible();
    await detail.dialogQuestion(tick!.id).getByTestId("registration-question-input").click();
    await detail.dialogQuestion(choices!.id).locator('[data-testid="registration-question-option"][data-option="Afternoon"]').check();
    await detail.answersSubmit().click();
    await expect(detail.answersDialog()).toBeHidden();
    await expect(detail.registrationStatus()).toHaveAttribute("data-status", "registered");
    await expect(detail.myAnswer(choices!.id)).toContainText("Afternoon");

    const reg = await adminClient().from("event_registrations").select("id").eq("event_id", event.id).eq("user_id", member.id).single();
    expect(await answersOf(reg.data!.id)).toEqual({ [tick!.id]: true, [choices!.id]: { choices: ["Afternoon"], other: null } });

    await detail.changeAnswers().click();
    await detail.dialogQuestion(choices!.id).locator('[data-testid="registration-question-option"][data-option="Morning"]').check();
    await detail.answersSubmit().click();
    await expect(detail.answersDialog()).toBeHidden();
    await expect(detail.myAnswer(choices!.id)).toContainText("Morning, Afternoon");
    expect((await answersOf(reg.data!.id))[choices!.id]).toEqual({ choices: ["Morning", "Afternoon"], other: null });
  });
});
