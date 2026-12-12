// After the event: the thank-you email (checked in) and "Sorry we missed you" (no-shows), with the branch's donate
// link from Profile → Branch settings (else the public /e/donate page), and the organiser's per-event switches.
// The post_event_emails flag (app_flags) is turned on here: it stays off in production until the code is live.
import { test, expect } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { registerAs, registrationOf } from "../../api/registrations";
import { capturedEmails, triggerScheduledRun, waitForEmail } from "../../api/outbox";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { AttendeesPage } from "../../pages/AttendeesPage";

const DONATE = "https://donate.example.org/e2e-branch";

async function enableFlag() {
  const { error } = await adminClient().from("app_flags").upsert({ key: "post_event_emails", enabled: true });
  if (error) throw new Error(`app_flags: ${error.message}`);
}

/** Moves the event to have ended 7 hours ago (the emails go from 6 hours after the end). */
async function endedHoursAgo(eventId: string) {
  const end = Date.now() - 7 * 3600_000;
  const { error } = await adminClient()
    .from("events")
    .update({ start_at: new Date(end - 2 * 3600_000).toISOString(), end_at: new Date(end).toISOString() })
    .eq("id", eventId);
  if (error) throw new Error(`move event: ${error.message}`);
}

async function setStatus(registrationId: string, status: "attended" | "no_show") {
  const { error } = await adminClient().from("event_registrations").update({ status }).eq("id", registrationId);
  if (error) throw new Error(`set status: ${error.message}`);
}

test.describe("Post-event emails", () => {
  test("thank-you and no-show emails carry the branch's donate link; the organiser's switches turn them off; /e/donate is public", async ({ browser, freshUser, freshBranch, freshEvent, pageAs }) => {
    test.setTimeout(120_000);
    const branch = await freshBranch("post-event");
    const manager = await freshUser({ role: "branch_manager", branch });
    const [came, missed, other] = [await freshUser({ branch }), await freshUser({ branch }), await freshUser({ branch })];

    // Profile → Branch settings: an invalid link is refused, then the donate link is saved.
    const page = await pageAs(manager);
    await page.goto("/profile");
    const row = page.getByTestId("branch-settings-row").and(page.locator(`[data-branch-id="${branch}"]`));
    await expect(row).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await row.getByTestId("branch-settings-donate-url").fill("http://not-secure.example.org");
    await row.getByTestId("branch-settings-save").click();
    await expect(row.getByTestId("branch-settings-error")).toBeVisible();
    await row.getByTestId("branch-settings-donate-url").fill(DONATE);
    await row.getByTestId("branch-settings-save").click();
    await expect(page.getByTestId("toast-success")).toBeVisible();
    await expect
      .poll(async () => (await adminClient().from("branches").select("donate_url").eq("id", branch).single()).data?.donate_url)
      .toBe(DONATE);

    // Event 1: both emails on (the default). Event 2: the organiser turns the thank-you off.
    const one = await freshEvent(manager, { label: "post-event on", status: "published", startInMinutes: 24 * 60, audience: "public" });
    const two = await freshEvent(manager, { label: "post-event off", status: "published", startInMinutes: 24 * 60, audience: "public" });
    for (const u of [came, missed]) await registerAs(u.email, one.id);
    await registerAs(other.email, two.id);
    const attendees = new AttendeesPage(page);
    await attendees.goto(two.id);
    await expect(attendees.thankYouSwitch()).toHaveAttribute("data-state", "checked");
    await expect(attendees.noShowSwitch()).toHaveAttribute("data-state", "checked");
    await attendees.thankYouSwitch().click();
    await expect(attendees.thankYouSwitch()).toHaveAttribute("data-state", "unchecked");
    await expect
      .poll(async () => (await adminClient().from("events").select("thank_you_email_enabled").eq("id", two.id).single()).data?.thank_you_email_enabled)
      .toBe(false);

    const cameReg = (await registrationOf(one.id, came.id))!;
    const missedReg = (await registrationOf(one.id, missed.id))!;
    const otherReg = (await registrationOf(two.id, other.id))!;
    for (const id of [one.id, two.id]) await endedHoursAgo(id);
    await setStatus(cameReg.id, "attended");
    await setStatus(missedReg.id, "no_show");
    await setStatus(otherReg.id, "attended");
    await enableFlag();
    await triggerScheduledRun();

    const thanks = await waitForEmail({ template: "event_thank_you", registrationId: cameReg.id });
    expect(thanks.captured.subject).toMatch(/^Thank you for coming: /);
    expect(thanks.captured.text).toContain(`Donate: ${DONATE}`);
    const sorry = await waitForEmail({ template: "event_no_show", registrationId: missedReg.id });
    expect(sorry.captured.subject).toMatch(/^Sorry we missed you: /);
    expect(sorry.captured.text).toContain(`Donate: ${DONATE}`);
    expect(sorry.captured.text).toMatch(/See all upcoming events: https?:\/\/[^\s]+\/events/);
    // Thank-you turned off for event 2: nothing queued for it.
    expect(await capturedEmails({ template: "event_thank_you", eventId: two.id })).toHaveLength(0);
    // Each email once, even after another run.
    await triggerScheduledRun();
    expect(await capturedEmails({ template: "event_thank_you", eventId: one.id })).toHaveLength(1);

    // The fallback donate page works signed out.
    const context = await browser.newContext();
    const visitor = await context.newPage();
    await visitor.goto("/e/donate");
    await expect(visitor.getByTestId("public-donate-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(visitor.getByTestId("donate-form")).toBeVisible();
    await context.close();
  });
});
