// "Create event" on /events signed in: the Calendar's button (phones: its floating button) and form, for those who
// can create events (branch managers, regional directors, National Coordinators). The new event shows in the list
// without a reload; one that is not on the public list (members only, draft) gets a toast linking to it. Volunteers
// and signed-out visitors see no button. Fresh users in a temporary branch; the event is removed by teardown (fresh
// creator).
import type { Page } from "@playwright/test";
import { test, expect } from "../../fixtures/roles";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { adminClient } from "../../api/SupabaseClient";
import { EVENT_TITLE_PREFIX } from "../../api/events";
import { EventFormDialog } from "../../pages/components/EventFormDialog";

const londonDay = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(Date.now() + days * 86400000));
const card = (page: Page, id: string) => page.locator(`[data-testid="public-event-card"][data-event-id="${id}"]`);

test.describe("Create event on /events", () => {
  test("a branch manager creates an event from /events; volunteers and signed-out visitors see no button", async ({ browser, freshUser, freshBranch, pageAs, isMobile }) => {
    test.setTimeout(90_000);
    const branch = await freshBranch("events-create");
    const manager = await freshUser({ role: "branch_manager", branch });
    const volunteer = await freshUser({ role: "volunteer", branch });

    const page = await pageAs(manager);
    await page.goto("/events");
    await expect(page.getByTestId("public-events-page")).toHaveAttribute("data-member", "true", { timeout: APP_LOAD_TIMEOUT });
    const create = page.getByTestId("events-create-event-button");
    await expect(create).toHaveCount(1);
    await expect(create).toBeVisible();
    // Desktop: in the page header, beside the heading. Phones: the floating button, with room below the list.
    if (isMobile) await expect(create).toHaveCSS("position", "fixed");
    else await expect(page.locator("header").filter({ has: page.locator("#public-events-title") }).getByTestId("events-create-event-button")).toBeVisible();

    await create.click();
    const form = new EventFormDialog(page);
    const title = `${EVENT_TITLE_PREFIX}events-create-${Date.now()}`;
    await form.title().fill(title);
    await form.location().fill("E2E Events Hall");
    await form.setStart(`${londonDay(6)}T18:00`);
    await form.publish();

    // Members only: in the signed-in list at once (no reload), plus a toast linking to it, as it is not on the public list.
    await expect(page).toHaveURL(/\/events(\?|$)/);
    const { data: created } = await adminClient().from("events").select("id, status, audience").eq("title", title).single();
    expect(created).toMatchObject({ status: "published", audience: "members" });
    await expect(card(page, created!.id)).toBeVisible({ timeout: 15_000 });
    await expect(card(page, created!.id).getByTestId("public-event-members-only")).toBeVisible();
    const link = page.getByTestId("events-created-open-link");
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/events/${created!.id}$`));

    // A volunteer: no button.
    const asVolunteer = await pageAs(volunteer);
    await asVolunteer.goto("/events");
    await expect(asVolunteer.getByTestId("public-events-page")).toHaveAttribute("data-member", "true", { timeout: APP_LOAD_TIMEOUT });
    await expect(asVolunteer.getByTestId("public-event-card").first()).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(asVolunteer.getByTestId("events-create-event-button")).toHaveCount(0);

    // Signed out: no button.
    const context = await browser.newContext();
    const visitor = await context.newPage();
    await visitor.goto("/events");
    await expect(visitor.getByTestId("public-events-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(visitor.getByTestId("events-create-event-button")).toHaveCount(0);
    await context.close();
  });
});
