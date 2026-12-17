// /events = the Calendar for managing events: the same actions from /events (create is in events-create.spec.ts): add a
// past event, request an event, edit, unpublish and publish a draft, series edit and delete scope, cancel, delete,
// open attendees. The list follows every change without a reload (a marker on `window` proves the page never reloaded).
import type { Page } from "@playwright/test";
import { test, expect } from "../../fixtures/roles";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { adminClient } from "../../api/SupabaseClient";
import { EventPage } from "../../pages/EventPage";
import { occurrencesOf } from "../../api/events";

const DAY = 24 * 60;
const card = (page: Page, id: string) => page.locator(`[data-testid="public-event-card"][data-event-id="${id}"]`);
const managed = (page: Page, id: string) => page.getByTestId("events-manage-list").locator(`[data-testid="event-card"][data-event-id="${id}"]`);
const londonDay = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(Date.now() + days * 86400000));

async function openEvents(page: Page) {
  await page.goto("/events");
  await expect(page.getByTestId("public-events-page")).toHaveAttribute("data-member", "true", { timeout: APP_LOAD_TIMEOUT });
  await page.evaluate(() => void ((window as unknown as { __kept: boolean }).__kept = true));
}
const neverReloaded = async (page: Page) =>
  expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept), "the page never reloaded").toBe(true);
/** The event's back link returns to /events, where it was opened. */
async function backToEvents(page: Page) {
  await page.getByTestId("event-detail-back").click();
  await expect(page).toHaveURL(/\/events(\?|$)/);
  await expect(page.getByTestId("public-events-page")).toBeVisible();
}
async function openGroup(page: Page, group: "drafts" | "cancelled" | "past") {
  const toggle = page.getByTestId(`events-manage-${group}`);
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(page.getByTestId("events-manage-list")).toHaveAttribute("data-group", group);
}

test.describe("Manage events from /events", () => {
  test("edit, unpublish, publish, cancel and delete; the list follows without a reload", async ({ freshUser, freshBranch, freshEvent, pageAs }) => {
    test.setTimeout(150_000);
    const branch = await freshBranch("events-manage");
    const manager = await freshUser({ role: "branch_manager", branch });
    const open = await freshEvent(manager, { label: "manage public", status: "published", startInMinutes: 3 * DAY, audience: "public" });
    const page = await pageAs(manager);
    const detail = new EventPage(page);
    await openEvents(page);

    // Edit: the new title is in the list.
    await card(page, open.id).getByRole("link").first().click();
    await detail.editButton().click({ timeout: APP_LOAD_TIMEOUT });
    const title = `${open.title} edited`;
    await detail.form().title().fill(title);
    await detail.form().publish();
    await expect(detail.title()).toHaveText(title);
    await backToEvents(page);
    await expect(card(page, open.id).getByRole("heading")).toHaveText(title);

    // Unpublish (Save draft): out of the list, under Drafts.
    await card(page, open.id).getByRole("link").first().click();
    await detail.editButton().click();
    await detail.form().saveDraft();
    await expect(detail.root()).toHaveAttribute("data-status", "draft");
    await backToEvents(page);
    await openGroup(page, "drafts");
    await expect(managed(page, open.id)).toBeVisible();
    await expect(card(page, open.id)).toHaveCount(0);

    // Publish the draft: back in the list.
    await managed(page, open.id).click();
    await detail.editButton().click();
    await detail.form().publish();
    await expect(detail.root()).toHaveAttribute("data-status", "published");
    await backToEvents(page);
    await expect(card(page, open.id)).toBeVisible();

    // Cancel, with the Calendar's confirmation: under Cancelled.
    await card(page, open.id).getByRole("link").first().click();
    await page.getByTestId("event-cancel-event-button").click();
    await page.getByTestId("confirm-dialog-confirm-button").click();
    await expect(detail.root()).toHaveAttribute("data-status", "cancelled");
    await backToEvents(page);
    await openGroup(page, "cancelled");
    await expect(managed(page, open.id)).toBeVisible();
    await expect(card(page, open.id)).toHaveCount(0);

    // Delete, with the Calendar's confirmation: back on /events, gone.
    await managed(page, open.id).click();
    await detail.deleteButton().click();
    await page.getByTestId("event-delete-confirm").click();
    await expect(page).toHaveURL(/\/events(\?|$)/);
    await expect(page.getByTestId("events-manage-cancelled")).toHaveCount(0);
    await neverReloaded(page);
    const { data } = await adminClient().from("events").select("deleted_at").eq("id", open.id).single();
    expect(data!.deleted_at).not.toBeNull();
  });

  test("a recurring event asks for the edit and delete scope", async ({ freshUser, freshBranch, freshSeries, pageAs }) => {
    test.setTimeout(90_000);
    const branch = await freshBranch("events-series");
    const manager = await freshUser({ role: "branch_manager", branch });
    const series = await freshSeries(manager, { label: "manage series", startLocal: `${londonDay(2)}T18:00`, rule: "FREQ=DAILY;COUNT=4" });
    const [first, second] = await occurrencesOf(series.mediaEventId);
    const page = await pageAs(manager);
    const detail = new EventPage(page);
    await openEvents(page);
    await card(page, second!.id).getByRole("link").first().click();
    const form = await detail.editSeries("this");
    await form.title().fill(`${series.title} moved`);
    await form.publish();
    await backToEvents(page);
    await expect(card(page, second!.id).getByRole("heading")).toHaveText(`${series.title} moved`);
    await expect(card(page, first!.id).getByRole("heading")).toHaveText(series.title);
    await card(page, second!.id).getByRole("link").first().click();
    await detail.deleteButton().click();
    await detail.chooseScope("following");
    await expect(page).toHaveURL(/\/events(\?|$)/);
    await expect(card(page, first!.id)).toBeVisible();
    await expect(card(page, second!.id)).toHaveCount(0);
    await neverReloaded(page);
    expect(await occurrencesOf(series.mediaEventId)).toHaveLength(1);
  });

  test("attendees, past events, and the Calendar's page actions; a volunteer gets only what the Calendar gives them", async ({ freshUser, freshBranch, freshEvent, pageAs, isMobile }) => {
    test.setTimeout(120_000);
    const branch = await freshBranch("events-actions");
    const manager = await freshUser({ role: "branch_manager", branch });
    const volunteer = await freshUser({ role: "volunteer", branch });
    const open = await freshEvent(manager, { label: "manage attendees", status: "published", startInMinutes: 3 * DAY, audience: "public" });
    // A published event cannot be moved into the past: this one starts and ends within seconds.
    const ends = Date.now() + 12_000;
    const past = await freshEvent(manager, { label: "manage past", status: "published", startInMinutes: 0.1, durationMinutes: 0.1 });

    const page = await pageAs(manager);
    await openEvents(page);
    await card(page, open.id).getByTestId("event-card-attendees-link").click();
    await expect(page).toHaveURL(new RegExp(`/events/${open.id}/attendees$`));
    await page.waitForTimeout(Math.max(0, ends + 2000 - Date.now()));
    await openEvents(page);
    await openGroup(page, "past");
    await expect(managed(page, past.id)).toBeVisible();
    await expect(page.getByTestId("events-manage-list").locator(`[data-testid="event-card-attendees-link"][data-event-id="${past.id}"]`)).toBeVisible();
    // No sideways scrolling (phones included).
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

    // Phones: the same actions in the "More actions" menu.
    const action = async (p: Page, testId: string) => {
      if (isMobile && !(await p.getByTestId("events-more-actions-menu").isVisible())) await p.getByTestId("events-more-actions").click();
      return p.getByTestId(testId);
    };
    await (await action(page, "events-add-past-event-button")).click();
    await expect(page.getByTestId("past-event-form")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("past-event-form")).toHaveCount(0);
    await (await action(page, "event-request-open-button")).click();
    await expect(page.getByTestId("event-request-type-choice")).toBeVisible();

    const other = await pageAs(volunteer);
    await openEvents(other);
    await expect(card(other, open.id)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(await action(other, "event-request-open-button")).toBeVisible();
    for (const id of ["events-create-event-button", "events-add-past-event-button", "events-manage", "event-card-attendees-link"])
      await expect(other.getByTestId(id), id).toHaveCount(0);
  });
});
