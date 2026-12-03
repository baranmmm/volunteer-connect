// Automated accessibility scan (axe-core, WCAG 2.x A/AA rules): the calendar, an event page, the request form and
// the Requests pages, the public events pages, the follower dashboard and the regions page must have no serious or
// critical violations.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { test, expect, runId } from "../../fixtures/roles";
import { MEETING_TITLE_PREFIX, TASK_TITLE_PREFIX, createMeetingAs, createTaskAs, inDays } from "../../api/work";
import { RequestsPage } from "../../pages/RequestsPage";
import { RegionsPage } from "../../pages/RegionsPage";
import { EventRequestFormDialog } from "../../pages/components/EventRequestFormDialog";
import { showBoard } from "../../pages/components/tasks";

/** Loading indicators: the app shell, page/list loading states, busy regions and skeletons. */
const LOADING = '[data-testid="app-loading"], [data-testid$="-loading"], [aria-busy="true"], .animate-pulse';

/**
 * Scan only a settled page: no request in flight and no loading indicator left. Scanning while a list or a lazy
 * panel is still rendering checked a half-built page (and a dev-server reload made it fail outright).
 */
async function waitForSettled(page: Page) {
  await page.waitForLoadState("networkidle");
  await expect(page.locator(LOADING)).toHaveCount(0, { timeout: 30_000 });
}

async function expectNoSeriousViolations(page: Page, label: string, include?: string) {
  await waitForSettled(page);
  let builder = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  if (include) builder = builder.include(include);
  const { violations } = await builder.analyze();
  const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`), label).toEqual([]);
}

test.describe("Accessibility (axe)", () => {
  test("calendar list and month, event detail", async ({ freshUser, freshEvent, pageAs }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "axe", status: "published", startInMinutes: 3 * 24 * 60, capacity: 20 });
    const page = await pageAs(manager);
    for (const view of ["list", "month"]) {
      await page.goto(`/calendar?view=${view}`);
      await expect(page.getByTestId(view === "list" ? "calendar-list-view" : "calendar-month-view")).toBeVisible();
      await expectNoSeriousViolations(page, `calendar ${view}`);
    }
    await page.goto(`/events/${event.id}`);
    await expect(page.getByTestId("event-detail-title")).toBeVisible();
    await expect(page.getByTestId("event-registration")).toBeVisible();
    await expectNoSeriousViolations(page, "event detail");
  });

  test("request form (both types), My Requests and the reviewers' page", async ({ freshUser, pageAs }) => {
    const volunteer = await freshUser();
    const page = await pageAs(volunteer);
    const mine = new RequestsPage(page);
    await mine.gotoMine();
    await expectNoSeriousViolations(page, "my requests");
    await mine.newEventRequest();
    await expect(page.getByTestId("event-request-type-choice")).toBeVisible();
    await expectNoSeriousViolations(page, "request type choice", '[role="dialog"]');
    const form = new EventRequestFormDialog(page);
    await form.chooseType("external");
    await expectNoSeriousViolations(page, "external request form", '[role="dialog"]');
    await page.keyboard.press("Escape");
    await mine.newEventRequest();
    await form.chooseType("proposal");
    await expectNoSeriousViolations(page, "proposal request form", '[role="dialog"]');

    const managerPage = await pageAs(await freshUser({ role: "branch_manager" }));
    const reviewers = new RequestsPage(managerPage);
    await reviewers.goto();
    await expect(reviewers.managerPage()).toBeVisible();
    await expectNoSeriousViolations(managerPage, "requests (reviewers)");
  });

  test("public events (signed out), the follower dashboard and the regions page", async ({ browser, freshUser, freshEvent, pageAs }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "axe public", status: "published", startInMinutes: 3 * 24 * 60, audience: "public" });
    const context = await browser.newContext();
    const anon = await context.newPage();
    for (const view of ["list", "month"]) {
      await anon.goto(`/events${view === "month" ? "?view=month" : ""}`);
      await expect(anon.getByTestId(view === "list" ? "public-events-list" : "public-events-month")).toBeVisible({ timeout: 30_000 });
      await expectNoSeriousViolations(anon, `public events ${view}`);
    }
    await anon.goto(`/events/${event.id}`);
    await expect(anon.getByTestId("public-event-detail")).toBeVisible({ timeout: 30_000 });
    await expectNoSeriousViolations(anon, "public event detail");
    await context.close();
    const follower = await pageAs(await freshUser({ role: "follower" }));
    await follower.goto("/dashboard");
    await expect(follower.getByTestId("follower-dashboard")).toBeVisible({ timeout: 30_000 });
    await expectNoSeriousViolations(follower, "follower dashboard");
    const nc = await pageAs(await freshUser({ role: "national_coordinator" }));
    const regions = new RegionsPage(nc);
    await regions.goto();
    await expect(regions.map()).toBeVisible({ timeout: 30_000 });
    await expect(regions.markers().first()).toBeVisible({ timeout: 30_000 });
    await expectNoSeriousViolations(nc, "regions and branches (map)");
    await regions.showList();
    await expectNoSeriousViolations(nc, "regions and branches (list)");
  });

  test("tasks (Kanban, list, calendar, panel) and meetings (list, detail)", async ({ freshUser, freshBranch, pageAs }) => {
    const branch = await freshBranch("axe-work");
    const manager = await freshUser({ role: "branch_manager", branch });
    const volunteer = await freshUser({ role: "volunteer", branch });
    const task = await createTaskAs(manager, { scope: "branch", branch_id: branch, title: `${TASK_TITLE_PREFIX}${runId} axe`, assignee_ids: [volunteer.id] });
    // One of the manager's own too: the tinted "mine" row next to the muted rows of others (contrast on both).
    await createTaskAs(manager, { scope: "branch", branch_id: branch, title: `${TASK_TITLE_PREFIX}${runId} axe mine`, assignee_ids: [manager.id] });
    const meeting = await createMeetingAs(manager, { scope: "branch", branch_id: branch, title: `${MEETING_TITLE_PREFIX}${runId} axe`, starts_at: inDays(4), ends_at: inDays(4, 1), invitee_ids: [volunteer.id] });
    const page = await pageAs(manager);
    await page.goto("/tasks");
    // List is the default view: open the Board first (all three views are checked).
    await showBoard(page);
    await expect(page.locator(`[data-testid="task-card"][data-task-id="${task}"]`)).toBeVisible({ timeout: 30_000 });
    await expectNoSeriousViolations(page, "tasks kanban");
    for (const view of ["list", "calendar"] as const) {
      await page.getByTestId(`tasks-view-${view}`).click();
      await expect(page.getByTestId(view === "list" ? "tasks-list" : "tasks-calendar")).toBeVisible();
      await expectNoSeriousViolations(page, `tasks ${view}`);
    }
    await page.goto(`/tasks?task=${task}`);
    await expect(page.getByTestId("task-panel-detail")).toBeVisible({ timeout: 30_000 });
    await expectNoSeriousViolations(page, "task panel", '[role="dialog"]');
    await page.goto("/meetings");
    await expect(page.locator(`[data-testid="meeting-card"][data-meeting-id="${meeting}"]`)).toBeVisible({ timeout: 30_000 });
    await expectNoSeriousViolations(page, "meetings list");
    await page.goto(`/meetings/${meeting}`);
    await expect(page.getByTestId("meeting-detail")).toBeVisible({ timeout: 30_000 });
    await expectNoSeriousViolations(page, "meeting detail");
  });
});
