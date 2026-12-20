// Dark mode (src/lib/theme.ts): System (default, follows the device), Light or Dark. Signed out: the footer's theme
// switch, remembered in this browser; signed in: Profile, saved to profiles.theme and applied on every device. The
// stored choice is applied before the first paint (no flash on server-rendered pages). Every main screen passes axe
// (WCAG A/AA, colour contrast included) in dark mode; maps get dark tiles; QR codes stay black on white.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { test, expect, runId } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { registerAs } from "../../api/registrations";
import { MEETING_TITLE_PREFIX, TASK_TITLE_PREFIX, createMeetingAs, createTaskAs, inDays } from "../../api/work";
import { showBoard } from "../../pages/components/tasks";
import { RegionsPage } from "../../pages/RegionsPage";
import { APP_LOAD_TIMEOUT } from "../../pages/app";

const LOADING = '[data-testid="app-loading"], [data-testid$="-loading"], [aria-busy="true"], .animate-pulse';
const isDark = (page: Page) => page.evaluate(() => document.documentElement.classList.contains("dark"));

/** Dark mode on, the page settled, then no serious or critical axe violation (colour contrast included). */
async function expectDarkAccessible(page: Page, label: string, include?: string) {
  expect(await isDark(page), `${label}: dark`).toBe(true);
  await page.waitForLoadState("networkidle");
  await expect(page.locator(LOADING)).toHaveCount(0, { timeout: 30_000 });
  // E2E_SHOTS_DIR=<dir>: a screenshot of each screen for a visual review (not part of the checks).
  const shots = process.env["E2E_SHOTS_DIR"];
  if (shots)
    await page.screenshot({ path: `${shots}/dark-${test.info().project.name}-${label.replace(/[^a-z0-9]+/gi, "-")}.png`, fullPage: true });
  let builder = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  if (include) builder = builder.include(include);
  const { violations } = await builder.analyze();
  const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target.join(" ")} ${n.any[0]?.message ?? ""}`).slice(0, 4).join(" | ")}`),
    label,
  ).toEqual([]);
}

async function placeVenue(id: string) {
  const { error } = await adminClient()
    .from("events")
    .update({ location: "E2E Dark Hall\n1 Test Street, London", latitude: 51.5513, longitude: -0.1137 })
    .eq("id", id);
  expect(error).toBeNull();
}

test.describe("Dark mode: before the first paint", () => {
  test("a stored Dark choice: the server-rendered page is dark before any app script runs (no white flash)", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("ds-theme", "dark");
      // The moment <body> is parsed (head scripts done, the app's module scripts not yet run).
      new MutationObserver((_, observer) => {
        if (!document.body) return;
        (window as unknown as { darkAtBody: boolean }).darkAtBody = document.documentElement.classList.contains("dark");
        observer.disconnect();
      }).observe(document, { childList: true, subtree: true });
    });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/events");
    expect(await page.evaluate(() => (window as unknown as { darkAtBody: boolean }).darkAtBody)).toBe(true);
    await expect(page.getByTestId("public-events-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    // The dark page colour (#171B21) on <body>.
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("oklch(0.2207 0.0132 258.37)");
    await expect(page.getByTestId("public-theme-dark")).toHaveAttribute("aria-pressed", "true");
    // The browser bar colour follows the explicit choice.
    await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute("content", "#171B21");
  });

  test("no stored choice: System, dark on a dark device and light on a light one, from the first paint", async ({ page }) => {
    await page.addInitScript(() => {
      new MutationObserver((_, observer) => {
        if (!document.body) return;
        (window as unknown as { darkAtBody: boolean }).darkAtBody = document.documentElement.classList.contains("dark");
        observer.disconnect();
      }).observe(document, { childList: true, subtree: true });
    });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    expect(await page.evaluate(() => (window as unknown as { darkAtBody: boolean }).darkAtBody)).toBe(true);
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/sign-in");
    expect(await page.evaluate(() => (window as unknown as { darkAtBody: boolean }).darkAtBody)).toBe(false);
  });

  test("the server HTML carries the theme script in <head>, and a theme-color for each device setting", async ({ request }) => {
    const html = await (await request.get("/join")).text();
    const head = html.slice(0, html.indexOf("</head>"));
    expect(head).toContain('localStorage.getItem("ds-theme")');
    const metas = head.match(/<meta[^>]*name="theme-color"[^>]*>/g) ?? [];
    expect(metas).toHaveLength(2);
    expect(metas.find((m) => m.includes("(prefers-color-scheme: light)"))).toContain('content="#0B3A52"');
    expect(metas.find((m) => m.includes("(prefers-color-scheme: dark)"))).toContain('content="#171B21"');
  });
});

test.describe("Dark mode: the choices", () => {
  test("signed out: the footer switch (System, Light, Dark), remembered after a reload; System follows the device live", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/privacy");
    await expect(page.getByTestId("privacy-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    const footer = page.locator("footer");
    const theme = footer.getByTestId("public-theme-switch");
    await expect(theme).toHaveAccessibleName("Theme");
    await expect(theme.getByTestId("public-theme-system")).toHaveAttribute("aria-pressed", "true");
    // Next to the language switch, not in the top bar.
    await expect(footer.getByTestId("public-language-switch")).toHaveCount(1);
    await expect(page.getByTestId("public-topbar").getByTestId("public-theme-switch")).toHaveCount(0);
    expect(await isDark(page)).toBe(false);

    await theme.getByTestId("public-theme-dark").click();
    expect(await isDark(page)).toBe(true);
    await expect(theme.getByTestId("public-theme-dark")).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(page.getByTestId("privacy-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    expect(await isDark(page)).toBe(true);

    // Light stays light on a dark device.
    await page.emulateMedia({ colorScheme: "dark" });
    await page.getByTestId("public-theme-light").focus();
    await page.keyboard.press("Enter");
    expect(await isDark(page)).toBe(false);
    await page.goto("/events");
    await expect(page.getByTestId("public-events-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    expect(await isDark(page)).toBe(false);

    // System: follows the device, live.
    await page.getByTestId("public-theme-system").click();
    expect(await isDark(page)).toBe(true);
    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(() => isDark(page)).toBe(false);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => isDark(page)).toBe(true);

    // Turkish labels.
    await page.getByTestId("auth-language-toggle-tr").click();
    await expect(page.getByTestId("public-theme-switch")).toHaveAccessibleName("Tema");
    await expect(page.getByTestId("public-theme-dark")).toHaveText("Koyu");
    await page.getByTestId("auth-language-toggle-en").click();
  });

  test("signed in: Profile saves the choice to the profile; another device opens in it; System is the default", async ({ freshUser, pageAs }) => {
    const member = await freshUser();
    const page = await pageAs(member);
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/profile");
    const select = page.getByTestId("profile-theme-select");
    await expect(select).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(select).toContainText("System");
    const saved = async () =>
      (await adminClient().from("profiles").select("theme").eq("id", member.id).single()).data?.theme;
    expect(await saved()).toBe("system");

    await select.click();
    await page.getByTestId("profile-theme-option-dark").click();
    await expect(page.getByTestId("toast-success")).toBeVisible();
    expect(await isDark(page)).toBe(true);
    await expect.poll(saved).toBe("dark");
    // The toast reads well in dark mode too.
    await expectDarkAccessible(page, "profile with toast (dark)");

    // Another device (no local choice, a light device): dark once the profile is in.
    const other = await pageAs(member);
    await other.emulateMedia({ colorScheme: "light" });
    await other.goto("/dashboard");
    await expect.poll(() => isDark(other), { timeout: APP_LOAD_TIMEOUT }).toBe(true);

    // Light, then System (follows the device).
    await select.click();
    await page.getByTestId("profile-theme-option-light").click();
    await expect.poll(saved).toBe("light");
    await page.emulateMedia({ colorScheme: "dark" });
    expect(await isDark(page)).toBe(false);
    await select.click();
    await page.getByTestId("profile-theme-option-system").click();
    await expect.poll(saved).toBe("system");
    expect(await isDark(page)).toBe(true);
    await page.reload();
    await expect(select).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(select).toContainText("System");
  });
});

test.describe("Dark mode: contrast (axe) on every main screen", () => {
  test("signed out: home, events (list, month), an event page with registration, join, sign-in, password reset, privacy", async ({ page, freshUser, freshEvent }) => {
    test.setTimeout(180_000);
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "dark public", status: "published", startInMinutes: 3 * 24 * 60, audience: "public" });
    await placeVenue(event.id);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    await expect(page.getByTestId("home-hero")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await page.getByTestId("home-footer").scrollIntoViewIfNeeded();
    await expectDarkAccessible(page, "home");
    for (const view of ["list", "month"]) {
      await page.goto(`/events${view === "month" ? "?view=month" : ""}`);
      await expect(page.getByTestId("public-events-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
      await expectDarkAccessible(page, `events ${view}`);
    }
    await page.goto(`/events/${event.id}`);
    await expect(page.getByTestId("public-event-detail")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("event-venue-map").locator(".leaflet-marker-icon")).toHaveCount(1, { timeout: APP_LOAD_TIMEOUT });
    await expectDarkAccessible(page, "public event page");
    for (const [path, ready] of [
      ["/join", "auth-sign-up-form"],
      ["/sign-in", "auth-sign-in-form"],
      ["/reset-password", "auth-submit-button"],
      ["/privacy", "privacy-page"],
      ["/privacy/attendees", "attendee-privacy-page"],
    ] as const) {
      await page.goto(path);
      await expect(page.getByTestId(ready)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
      await expectDarkAccessible(page, path);
    }
  });

  test("signed in: dashboard, calendar, event page and attendees (check-in), meetings, tasks, messages, media, profile and branch settings, users, requests, recycle bin, regions", async ({ freshUser, freshBranch, freshEvent, pageAs }) => {
    test.setTimeout(300_000);
    const branch = await freshBranch("dark-mode");
    const manager = await freshUser({ role: "branch_manager", branch });
    const volunteer = await freshUser({ role: "volunteer", branch });
    const event = await freshEvent(manager, { label: "dark member", status: "published", startInMinutes: 3 * 24 * 60, audience: "public", capacity: 20 });
    await placeVenue(event.id);
    await registerAs(volunteer.email, event.id);
    const task = await createTaskAs(manager, { scope: "branch", branch_id: branch, title: `${TASK_TITLE_PREFIX}${runId} dark`, assignee_ids: [volunteer.id] });
    await createTaskAs(manager, { scope: "branch", branch_id: branch, title: `${TASK_TITLE_PREFIX}${runId} dark mine`, assignee_ids: [manager.id] });
    const meeting = await createMeetingAs(manager, { scope: "branch", branch_id: branch, title: `${MEETING_TITLE_PREFIX}${runId} dark`, starts_at: inDays(4), ends_at: inDays(4, 1), invitee_ids: [volunteer.id] });
    const page = await pageAs(manager);
    await page.emulateMedia({ colorScheme: "dark" });

    const visit = async (path: string, ready: string, label = path) => {
      await page.goto(path);
      await expect(page.getByTestId(ready).first()).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
      await expectDarkAccessible(page, label);
    };
    await visit("/dashboard", "dashboard-welcome", "dashboard");
    await visit("/calendar?view=list", "calendar-list-view", "calendar list");
    await visit("/calendar?view=month", "calendar-month-view", "calendar month");
    await visit(`/events/${event.id}`, "event-detail-title", "member event page");
    await visit(`/events/${event.id}/attendees`, "attendees-page", "attendees and check-in");
    await visit("/meetings", "meeting-card", "meetings");
    await visit(`/meetings/${meeting}`, "meeting-detail", "meeting detail");
    await page.goto("/tasks");
    await showBoard(page);
    await expect(page.locator(`[data-testid="task-card"][data-task-id="${task}"]`)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expectDarkAccessible(page, "tasks board");
    for (const view of ["list", "calendar"] as const) {
      await page.getByTestId(`tasks-view-${view}`).click();
      await expect(page.getByTestId(view === "list" ? "tasks-list" : "tasks-calendar")).toBeVisible();
      await expectDarkAccessible(page, `tasks ${view}`);
    }
    await page.goto(`/tasks?task=${task}`);
    await expect(page.getByTestId("task-panel-detail")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expectDarkAccessible(page, "task panel (sheet)", '[role="dialog"]');
    await visit("/messages", "messages-page", "messages");
    await page.goto("/media");
    await expect(page.getByTestId(/media-(desktop|mobile)/)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expectDarkAccessible(page, "media");
    await visit("/profile", "profile-theme-select", "profile and branch settings");
    await visit("/users", "users-search-input", "users");
    await visit("/requests?tab=review", "manager-requests-page", "requests");
    await visit("/recycle-bin", "recycle-bin-type-filter", "recycle bin");

    // Regions & branches (map and list) as a National Coordinator; the follower dashboard.
    const nc = await pageAs(await freshUser({ role: "national_coordinator" }));
    await nc.emulateMedia({ colorScheme: "dark" });
    const regions = new RegionsPage(nc);
    await regions.goto();
    await expect(regions.markers().first()).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expectDarkAccessible(nc, "regions (map)");
    await regions.showList();
    await expectDarkAccessible(nc, "regions (list)");
    const follower = await pageAs(await freshUser({ role: "follower" }));
    await follower.emulateMedia({ colorScheme: "dark" });
    await follower.goto("/dashboard");
    await expect(follower.getByTestId("follower-dashboard")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expectDarkAccessible(follower, "follower dashboard");
  });
});

test.describe("Dark mode: maps and QR codes", () => {
  test("the event map follows the theme (dark tiles in dark mode, live); the member's QR code stays black on white", async ({ freshUser, freshEvent, pageAs }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const member = await freshUser({ role: "volunteer" });
    const event = await freshEvent(manager, { label: "dark map", status: "published", startInMinutes: 3 * 24 * 60, audience: "public" });
    await placeVenue(event.id);
    await registerAs(member.email, event.id);
    const page = await pageAs(member);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`/events/${event.id}`);
    const map = page.getByTestId("event-venue-map").locator(".branch-map");
    await expect(map).toHaveAttribute("data-basemap-theme", "dark", { timeout: APP_LOAD_TIMEOUT });
    const provider = await map.getAttribute("data-basemap");
    const tiles = map.locator(".branch-map-tiles");
    if (provider === "carto") {
      // The published app: CARTO Dark Matter tiles, unfiltered.
      await expect(tiles.locator("img").first()).toHaveAttribute("src", /\/dark_all\//);
    } else {
      // Local and e2e (CARTO refuses the key off the Lovable domains): the OpenStreetMap fallback, dimmed.
      expect(provider).toBe("osm");
      expect(await tiles.evaluate((e) => getComputedStyle(e).filter)).not.toBe("none");
    }
    // Live: System on a light device → light tiles.
    await page.emulateMedia({ colorScheme: "light" });
    await expect(map).toHaveAttribute("data-basemap-theme", "light");
    expect(await tiles.evaluate((e) => getComputedStyle(e).filter)).toBe("none");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(map).toHaveAttribute("data-basemap-theme", "dark");

    // The check-in QR code: black modules on a white panel, also in dark mode.
    await page.getByTestId("event-check-in-qr-button").click();
    const qr = page.getByTestId("event-check-in-qr-dialog").locator("[data-code]");
    await expect(qr.locator("svg")).toBeVisible();
    expect(await qr.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(255, 255, 255)");
    const fills = await qr.locator("svg").evaluate((svg) =>
      Array.from(svg.querySelectorAll("path, rect")).map((n) => getComputedStyle(n).fill),
    );
    expect(fills.length).toBeGreaterThan(0);
    for (const fill of fills) expect(["rgb(0, 0, 0)", "rgb(255, 255, 255)"]).toContain(fill);
  });
});
