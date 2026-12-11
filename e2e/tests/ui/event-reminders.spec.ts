// Event reminders (2 days before and on the morning; organisers turn them off per event) and the "Can't make it?"
// cancel link for members: opened signed out, it cancels after a click and the waitlist moves up.
import { test, expect } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { registerAs, registrationOf } from "../../api/registrations";
import { capturedEmails, icsFrom, linkFrom, triggerScheduledRun, waitForEmail } from "../../api/outbox";
import { AttendeesPage } from "../../pages/AttendeesPage";
import { GuestLinkPage } from "../../pages/public/GuestLinkPage";

const IN_TWO_DAYS = 2 * 24 * 60 + 1;
const IN_FOUR_DAYS = 4 * 24 * 60;

async function remindersEnabled(eventId: string) {
  const { data, error } = await adminClient().from("events").select("reminders_enabled").eq("id", eventId).single();
  if (error) throw new Error(`read events: ${error.message}`);
  return data.reminders_enabled as boolean;
}

test.describe("Event reminders and the cancel link", () => {
  test("a member cancels from the link in their email (signed out); the waitlisted member moves in and is emailed; the organiser sees who cancelled", async ({ page, freshUser, freshEvent, pageAs }) => {
    test.setTimeout(90_000);
    const manager = await freshUser({ role: "branch_manager" });
    const [first, second] = [await freshUser(), await freshUser()];
    const event = await freshEvent(manager, { label: "member cancel link", status: "published", startInMinutes: IN_FOUR_DAYS, audience: "public", capacity: 1 });
    await registerAs(first!.email, event.id);
    await registerAs(second!.email, event.id);
    await triggerScheduledRun();
    const firstReg = (await registrationOf(event.id, first!.id))!;
    const secondReg = (await registrationOf(event.id, second!.id))!;
    expect(secondReg.status).toBe("waitlisted");
    const confirmed = await waitForEmail({ template: "registration_confirmed", registrationId: firstReg.id });
    expect(confirmed.captured.text).toContain("Can't make it?");
    const waitlisted = await waitForEmail({ template: "registration_confirmed", registrationId: secondReg.id });

    const link = new GuestLinkPage(page);
    await link.open(linkFrom(confirmed, "/e/cancel"));
    await expect(link.cancelButton()).toBeVisible();
    expect((await registrationOf(event.id, first!.id))!.status).toBe("registered"); // never on page load
    await link.cancelButton().click();
    await link.expectState("cancelled");
    await expect.poll(async () => (await registrationOf(event.id, second!.id))!.status).toBe("registered");
    const promoted = await waitForEmail({ template: "registration_confirmed", registrationId: secondReg.id, exclude: [waitlisted.id] });
    expect(promoted.payload["promoted"]).toBe(true);

    const attendees = new AttendeesPage(await pageAs(manager));
    await attendees.goto(event.id);
    await attendees.filterBy("status", ["cancelled"]);
    await expect(attendees.row(firstReg.id)).toHaveAttribute("data-status", "cancelled");
    await attendees.openRow(firstReg.id);
    await expect(attendees.panelHistory("cancelled")).toBeVisible();
  });

  test("two days before, registered people get a reminder with the map, calendar and cancel links; the organiser can turn reminders off", async ({ freshUser, freshEvent, pageAs }) => {
    test.setTimeout(90_000);
    const manager = await freshUser({ role: "branch_manager" });
    const volunteer = await freshUser();
    const event = await freshEvent(manager, { label: "reminders", status: "published", startInMinutes: IN_TWO_DAYS, audience: "public" });
    await registerAs(volunteer.email, event.id);
    const reg = (await registrationOf(event.id, volunteer.id))!;
    await triggerScheduledRun();
    const reminder = await waitForEmail({ template: "event_reminder", registrationId: reg.id });
    expect(reminder.payload["when"]).toBe("two_days");
    expect(reminder.captured.subject).toMatch(/^Reminder: /);
    expect(reminder.captured.text).toContain("https://calendar.google.com/calendar/render?action=TEMPLATE");
    expect(linkFrom(reminder, "/e/cancel")).toContain("/e/cancel?t=");
    expect(icsFrom(reminder)).toContain("METHOD:REQUEST");

    // The organiser turns reminders off: nothing more is queued for this event.
    const attendees = new AttendeesPage(await pageAs(manager));
    await attendees.goto(event.id);
    await expect(attendees.remindersSwitch()).toHaveAttribute("data-state", "checked");
    await attendees.remindersSwitch().click();
    await expect(attendees.page.getByTestId("toast-success")).toBeVisible();
    await expect(attendees.remindersSwitch()).toHaveAttribute("data-state", "unchecked");
    await expect.poll(() => remindersEnabled(event.id)).toBe(false);
    const other = await freshUser();
    await registerAs(other.email, event.id);
    await triggerScheduledRun();
    expect(await capturedEmails({ template: "event_reminder", eventId: event.id })).toHaveLength(1);
  });

  test("a volunteer the list is shared with does not see the email settings", async ({ freshUser, freshEvent, pageAs }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const volunteer = await freshUser();
    const event = await freshEvent(manager, { label: "settings hidden", status: "published", startInMinutes: IN_FOUR_DAYS, audience: "public" });
    const managerPage = new AttendeesPage(await pageAs(manager));
    await managerPage.goto(event.id);
    await expect(managerPage.emailSettings()).toBeVisible();
    await managerPage.shareWith(volunteer);
    const shared = new AttendeesPage(await pageAs(volunteer));
    await shared.goto(event.id);
    await expect(shared.root()).toHaveAttribute("data-access", "shared");
    await expect(shared.emailSettings()).toHaveCount(0);
  });
});
