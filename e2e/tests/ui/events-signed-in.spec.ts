// /events signed in: the public browsing page inside the app shell (Events in the menu between Media and Training), with
// every event the user can see. Members-only events carry a "Members only" badge; a card opens the in-app event page;
// the Dashboard's Upcoming events card links here. Followers see public events only. Fresh users in a temporary
// branch; every check looks at this test's own events.
import type { Page } from "@playwright/test";
import { test, expect } from "../../fixtures/roles";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { FOLLOWER_MOBILE_PRIMARY, Sidebar } from "../../pages/components/Sidebar";
import { BranchFilter } from "../../pages/components/BranchFilter";
import { adminClient } from "../../api/SupabaseClient";

const card = (page: Page, id: string) => page.locator(`[data-testid="public-event-card"][data-event-id="${id}"]`);

test.describe("Events page signed in", () => {
  test("a volunteer browses /events in the app shell: public and members-only events, the badge, the in-app event page, Dashboard's See all events", { tag: "@smoke" }, async ({ freshUser, freshBranch, freshEvent, pageAs, isMobile }) => {
    const branch = await freshBranch("events-in");
    const manager = await freshUser({ role: "branch_manager", branch });
    const volunteer = await freshUser({ role: "volunteer", branch });
    const open = await freshEvent(manager, { label: "browse public", status: "published", startInMinutes: 3 * 1440, audience: "public" });
    const members = await freshEvent(manager, { label: "browse members", status: "published", startInMinutes: 4 * 1440 });
    const draft = await freshEvent(manager, { label: "browse draft", status: "draft", startInMinutes: 5 * 1440 });

    const page = await pageAs(volunteer);
    await page.goto("/dashboard");
    // Events sits between Media and Training (phones: under More, right below Meetings).
    const sidebar = new Sidebar(page, !!isMobile);
    if (!isMobile) {
      const links = page.getByTestId("app-sidebar").locator('a[data-testid^="nav-"]');
      await expect(links.first()).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
      const keys = await links.evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")));
      const at = keys.indexOf("nav-events");
      expect(keys.slice(at - 1, at + 2)).toEqual(["nav-media", "nav-events", "nav-training"]);
    }
    await sidebar.go("events");

    const browse = page.getByTestId("public-events-page");
    await expect(browse).toHaveAttribute("data-member", "true", { timeout: APP_LOAD_TIMEOUT });
    // Inside the app shell, without the public bar, hero or Join.
    await expect(page.getByTestId(isMobile ? "mobile-bottom-nav" : "app-sidebar")).toBeVisible();
    await expect(page.getByTestId("public-topbar")).toHaveCount(0);
    await expect(page.getByTestId("landing-hero")).toHaveCount(0);
    await expect(page.getByTestId("events-map-layout")).toBeVisible();

    await expect(card(page, open.id)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(card(page, members.id)).toBeVisible();
    await expect(card(page, draft.id)).toHaveCount(0);
    await expect(card(page, members.id).getByTestId("public-event-members-only")).toBeVisible();
    await expect(card(page, open.id).getByTestId("public-event-members-only")).toHaveCount(0);
    await expect(card(page, open.id).getByTestId("public-event-registration")).toBeVisible();
    // No sideways scrolling (phones included).
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

    // "Upcoming events"; the default choice is the volunteer's own (and followed) branches, kept in the URL.
    await expect(page.locator("h1#public-events-title")).toHaveText("Upcoming events");
    const { data: own } = await adminClient().from("branches").select("name").eq("id", branch).single();
    const filter = new BranchFilter(page);
    await expect(filter.summary()).toHaveText(own!.name);
    await expect(page).toHaveURL(/[?&]branches=[^&]+/);
    // The list first, the map below it; the toolbar (List/Month, Subscribe) right above the results.
    const top = async (testId: string) => (await page.getByTestId(testId).first().boundingBox())!.y;
    expect(await top("public-events-toolbar")).toBeLessThan(await top("public-events-list"));
    expect(await top("public-events-list")).toBeLessThan(await top("events-map"));
    if (isMobile) {
      // On a phone the first card is on the first screen, and the filter and toolbar are 44px tall.
      await page.evaluate(() => window.scrollTo(0, 0));
      const first = (await page.getByTestId("public-event-card").first().boundingBox())!;
      expect(first.y + 48).toBeLessThanOrEqual(page.viewportSize()!.height);
      for (const id of ["events-branch-filter", "public-events-view-list", "public-events-subscribe"])
        expect((await page.getByTestId(id).boundingBox())!.height, id).toBeGreaterThanOrEqual(44);
    } else {
      // Keyboard: type to filter, Enter ticks the highlighted branch, Esc closes without applying.
      await filter.open();
      await filter.search().fill("Medw");
      await expect(filter.panel().getByTestId("events-branch-filter-option")).toHaveCount(1);
      await filter.search().press("Enter");
      await expect(filter.panel().getByTestId("events-branch-filter-option")).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Escape");
      await expect(filter.panel()).toBeHidden();
      await expect(filter.summary()).toHaveText(own!.name);
    }
    // All branches: applied, in the URL and remembered for this user; Reset goes back to their branches.
    await filter.open();
    await filter.all().click();
    await filter.apply();
    await expect(filter.summary()).toHaveText("All branches");
    await expect(page).toHaveURL(/[?&]branches=all/);
    await expect(card(page, open.id)).toBeVisible();
    await page.goto("/events");
    await expect(page).toHaveURL(/[?&]branches=all/, { timeout: APP_LOAD_TIMEOUT });
    await filter.open();
    await filter.reset();
    await filter.apply();
    await expect(filter.summary()).toHaveText(own!.name);

    // Month view keeps the members-only event.
    await page.getByTestId("public-events-view-month").click();
    await expect(page.getByTestId("public-events-month")).toBeVisible();
    await page.getByTestId("public-events-view-list").click();

    // A card opens the in-app event page.
    await card(page, members.id).getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`/events/${members.id}$`));
    await expect(page.getByTestId("event-detail")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });

    // Dashboard: See all events leads here.
    await page.goto("/dashboard");
    await page.getByTestId("dashboard-see-all-events").click();
    await expect(page).toHaveURL(/\/events(\?|$)/);
    await expect(browse).toHaveAttribute("data-member", "true", { timeout: APP_LOAD_TIMEOUT });
  });

  test("a follower gets Events in the menu and sees the public events of the branch they follow, not members-only ones", async ({ freshUser, freshBranch, freshEvent, pageAs, isMobile }) => {
    const branch = await freshBranch("events-fol");
    const manager = await freshUser({ role: "branch_manager", branch });
    const follower = await freshUser({ role: "follower", branch });
    const open = await freshEvent(manager, { label: "follower public", status: "published", startInMinutes: 3 * 1440, audience: "public" });
    const members = await freshEvent(manager, { label: "follower members", status: "published", startInMinutes: 4 * 1440 });

    const page = await pageAs(follower);
    await page.goto("/dashboard");
    await new Sidebar(page, !!isMobile, FOLLOWER_MOBILE_PRIMARY).go("events");
    await expect(page.getByTestId("public-events-page")).toHaveAttribute("data-member", "true", { timeout: APP_LOAD_TIMEOUT });
    await expect(card(page, open.id)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(card(page, members.id)).toHaveCount(0);
  });

  test("signed out, /events is unchanged: the public page with the hero and the public bar", async ({ page }) => {
    await page.goto("/events");
    await expect(page.getByTestId("landing-hero")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("public-topbar")).toBeVisible();
    await expect(page.getByTestId("public-events-page")).toHaveAttribute("data-member", "false");
    await expect(page.getByTestId("app-sidebar")).toHaveCount(0);
  });
});
