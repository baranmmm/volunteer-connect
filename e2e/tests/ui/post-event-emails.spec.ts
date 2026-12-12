// Post-event emails' settings: the branch's donate link (Profile → Branch settings, Branch Managers and Regional
// Directors), the organiser's per-event switches for the thank-you and "Sorry we missed you" emails, and the public
// /e/donate page (the emails' donate link when the branch has none). The emails themselves (queued 6 hours after the
// end, which a published event cannot be moved to through the API) are covered by post-event-emails-db.test.ts,
// email-templates.test.ts and post-event-context.test.ts.
import { test, expect } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { AttendeesPage } from "../../pages/AttendeesPage";

const DONATE = "https://donate.example.org/e2e-branch";

async function eventSwitches(eventId: string) {
  const { data, error } = await adminClient().from("events").select("thank_you_email_enabled, no_show_email_enabled").eq("id", eventId).single();
  if (error) throw new Error(`read events: ${error.message}`);
  return data;
}

test.describe("Post-event emails settings", () => {
  test("a branch manager sets the donate link and turns an event's post-event emails off; a volunteer has no Branch settings; /e/donate is public", async ({ browser, freshUser, freshBranch, freshEvent, pageAs }) => {
    test.setTimeout(90_000);
    const branch = await freshBranch("post-event");
    const manager = await freshUser({ role: "branch_manager", branch });
    const volunteer = await freshUser({ role: "volunteer", branch });

    // Profile → Branch settings: an insecure link is refused, then the donate link is saved (and cleared).
    const page = await pageAs(manager);
    await page.goto("/profile");
    const row = page.locator(`[data-testid="branch-settings-row"][data-branch-id="${branch}"]`);
    await expect(row).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    const donateUrl = async () => (await adminClient().from("branches").select("donate_url").eq("id", branch).single()).data?.donate_url ?? null;
    await row.getByTestId("branch-settings-donate-url").fill("http://not-secure.example.org");
    await row.getByTestId("branch-settings-save").click();
    await expect(row.getByTestId("branch-settings-error")).toBeVisible();
    expect(await donateUrl()).toBeNull();
    await row.getByTestId("branch-settings-donate-url").fill(DONATE);
    await row.getByTestId("branch-settings-save").click();
    await expect(page.getByTestId("toast-success")).toBeVisible();
    await expect(row.getByTestId("branch-settings-error")).toHaveCount(0);
    await expect.poll(donateUrl).toBe(DONATE);
    await page.reload();
    await expect(row.getByTestId("branch-settings-donate-url")).toHaveValue(DONATE, { timeout: APP_LOAD_TIMEOUT });

    // The attendees page: both post-event emails on by default; the organiser turns each off.
    const event = await freshEvent(manager, { label: "post-event switches", status: "published", startInMinutes: 3 * 24 * 60, audience: "public" });
    const attendees = new AttendeesPage(page);
    await attendees.goto(event.id);
    await expect(attendees.thankYouSwitch()).toHaveAttribute("data-state", "checked");
    await expect(attendees.noShowSwitch()).toHaveAttribute("data-state", "checked");
    await attendees.thankYouSwitch().click();
    await expect(attendees.thankYouSwitch()).toHaveAttribute("data-state", "unchecked");
    await expect.poll(() => eventSwitches(event.id)).toEqual({ thank_you_email_enabled: false, no_show_email_enabled: true });
    await attendees.noShowSwitch().click();
    await expect(attendees.noShowSwitch()).toHaveAttribute("data-state", "unchecked");
    await expect.poll(() => eventSwitches(event.id)).toEqual({ thank_you_email_enabled: false, no_show_email_enabled: false });

    // A volunteer: no Branch settings on Profile.
    const asVolunteer = await pageAs(volunteer);
    await asVolunteer.goto("/profile");
    await expect(asVolunteer.getByTestId("profile-save-button")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(asVolunteer.getByTestId("profile-branch-settings")).toHaveCount(0);

    // The fallback donate page works signed out.
    const context = await browser.newContext();
    const visitor = await context.newPage();
    await visitor.goto("/e/donate");
    await expect(visitor.getByTestId("public-donate-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(visitor.getByTestId("donate-form")).toBeVisible();
    await context.close();
  });
});
