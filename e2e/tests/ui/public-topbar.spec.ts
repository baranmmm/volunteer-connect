// The one public top bar of every signed-out page. From 640 px: logo (home), Home, Events, Sign in and Join us (to
// /join). Phones: the logo mark, Sign in (compact outline), Join us (filled, the larger) and a menu with Home and
// Events; Sign in is never in the menu. The item of the page you are on is hidden (Join on the join page, Sign in on the
// sign-in page) or marked (Events, aria-current="page"). The language switch is in each page's footer, not in the bar.
// The home page (/) has its own variant of the bar: tests/ui/home.spec.ts. Runs on desktop and on the Pixel 7 project;
// the 360 px test checks the narrowest phone in English and Turkish.
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../../fixtures/roles";
import { APP_LOAD_TIMEOUT } from "../../pages/app";

type Current = "join" | "sign-in" | "events" | null;
type Route = { path: string; current: Current; ready: string };

const ROUTES: Route[] = [
  { path: "/join", current: "join", ready: "auth-sign-up-form" },
  { path: "/sign-in", current: "sign-in", ready: "auth-sign-in-form" },
  { path: "/auth", current: "sign-in", ready: "auth-sign-in-form" },
  { path: "/auth?mode=signup", current: "join", ready: "auth-sign-up-form" },
  { path: "/reset-password", current: null, ready: "auth-submit-button" },
  { path: "/events", current: "events", ready: "public-events-page" },
  { path: "/privacy", current: null, ready: "privacy-page" },
  { path: "/privacy/attendees", current: null, ready: "attendee-privacy-page" },
  // An email link with a token that is not valid: the page still opens in the public layout.
  { path: "/e/confirm?t=not-a-real-token", current: null, ready: "guest-link-page" },
  { path: "/updates/unsubscribe?t=not-a-real-token", current: null, ready: "public-privacy-link" },
];

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 640;

/** Home or Events: in the bar from 640 px, in the menu (opened here) on phones. */
async function navItem(page: Page, id: "home" | "events"): Promise<Locator> {
  if (!isPhone(page)) return page.getByTestId("public-topbar").getByTestId(`public-topbar-${id}`);
  const button = page.getByTestId("public-topbar-menu-button");
  if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
  return page.getByTestId(`public-topbar-menu-${id}`);
}

/** Sign in, Join us and the menu button on one row inside the screen, in that order, none overlapping. */
async function expectPhoneRow(page: Page) {
  const bar = page.getByTestId("public-topbar");
  const width = page.viewportSize()!.width;
  const boxes: { id: string; x: number; y: number; width: number; height: number }[] = [];
  for (const id of ["public-topbar-sign-in", "public-topbar-join", "public-topbar-menu-button"]) {
    const item = bar.getByTestId(id);
    if ((await item.count()) === 0) continue;
    await expect(item).toBeVisible();
    boxes.push({ id, ...(await item.boundingBox())! });
  }
  const logo = (await bar.getByTestId("logo-home-link").boundingBox())!;
  let left = logo.x + logo.width;
  for (const box of boxes) {
    expect(box.height, `${box.id}: a 44 px tap target`).toBeGreaterThanOrEqual(44);
    expect(box.x, `${box.id}: no overlap`).toBeGreaterThanOrEqual(left - 0.5);
    expect(Math.abs(box.y + box.height / 2 - (logo.y + logo.height / 2)), `${box.id}: same row`).toBeLessThanOrEqual(4);
    left = box.x + box.width;
  }
  expect(left, "the last item stays on the screen").toBeLessThanOrEqual(width);
  expect((await bar.boundingBox())!.height, "one row").toBeLessThanOrEqual(64);
  const signIn = bar.getByTestId("public-topbar-sign-in");
  const join = bar.getByTestId("public-topbar-join");
  if ((await signIn.count()) && (await join.count())) {
    const size = (l: Locator) => l.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    expect(await size(join), "Join us is the larger").toBeGreaterThan(await size(signIn));
    const s = boxes.find((b) => b.id === "public-topbar-sign-in")!;
    const j = boxes.find((b) => b.id === "public-topbar-join")!;
    expect(j.width * j.height).toBeGreaterThan(s.width * s.height);
    // Sign in: outlined; Join us: filled.
    expect(await signIn.evaluate((e) => getComputedStyle(e).borderTopWidth)).not.toBe("0px");
    expect(await join.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  }
}

/** The bar is there once, with the right items for `current`, and the page does not scroll sideways. */
async function expectBar(page: Page, current: Current): Promise<Locator> {
  const bar = page.getByTestId("public-topbar");
  await expect(bar).toHaveCount(1);
  await expect(bar).toBeVisible();
  if (current === "events") await expect(bar.getByTestId("public-topbar-events")).toHaveAttribute("aria-current", "page");
  else await expect(bar.getByTestId("public-topbar-events")).not.toHaveAttribute("aria-current", /.*/);
  if (current === "sign-in") await expect(bar.getByTestId("public-topbar-sign-in")).toHaveCount(0);
  else await expect(bar.getByTestId("public-topbar-sign-in")).toHaveAttribute("href", "/sign-in");
  if (current === "join") await expect(bar.getByTestId("public-topbar-join")).toHaveCount(0);
  else await expect(bar.getByTestId("public-topbar-join")).toHaveAttribute("href", "/join");
  await expect(bar.getByTestId("public-topbar-dashboard")).toHaveCount(0);
  // The logo is the home link (the home page for visitors), named for the platform.
  const logo = bar.getByTestId("logo-home-link");
  await expect(logo).toHaveAttribute("data-target", "/");
  await expect(logo).toHaveAccessibleName(/^Dialogue Society Platform (home|ana sayfa)$/);
  // No language switch in the bar or its menu: it is in the footer.
  await expect(bar.getByTestId("public-language-switch")).toHaveCount(0);
  if (isPhone(page)) {
    await expect(bar.getByTestId("public-topbar-home")).toBeHidden();
    await expect(bar.getByTestId("public-topbar-events")).toBeHidden();
    await expectPhoneRow(page);
    // The menu: Home first, then Events; no Sign in and no language switch; Escape closes it.
    const menu = page.getByTestId("public-topbar-menu");
    await page.getByTestId("public-topbar-menu-button").click();
    await expect(menu).toBeVisible();
    const items = menu.getByRole("link");
    await expect(items.first()).toHaveAttribute("data-testid", "public-topbar-menu-home");
    await expect(items.first()).toHaveAttribute("href", "/");
    await expect(menu.getByTestId("public-topbar-menu-events")).toHaveAttribute("href", "/events");
    await expect(menu.locator('a[href="/sign-in"]')).toHaveCount(0);
    await expect(menu.getByTestId("public-language-switch")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  } else {
    // Home is the first item of the nav.
    const first = bar.getByRole("navigation").getByRole("link").first();
    await expect(first).toHaveAttribute("data-testid", "public-topbar-home");
    await expect(first).toHaveAttribute("href", "/");
    await expect(bar.getByTestId("public-topbar-events")).toBeVisible();
    await expect(bar.getByTestId("public-topbar-menu-button")).toBeHidden();
  }
  // The language switch: once, in the footer.
  const language = page.getByTestId("public-language-switch");
  await expect(language).toHaveCount(1, { timeout: APP_LOAD_TIMEOUT });
  await expect(language.locator("xpath=ancestor::footer")).toHaveCount(1);
  await expect(language).toHaveAccessibleName(/^(Language|Dil)$/);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "no horizontal scroll").toBeLessThanOrEqual(0);
  return bar;
}

test.describe("Public top bar (signed out)", () => {
  for (const route of ROUTES) {
    test(`${route.path}: one top bar, the current item ${route.current ? `(${route.current}) marked or hidden` : "none"}, the language switch in the footer`, async ({ page }) => {
      await page.goto(route.path);
      await expect(page.getByTestId(route.ready).first()).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
      await expectBar(page, route.current);
    });
  }

  test("an event page: the bar above the public event, Events leads back to the list", async ({ page, freshUser, freshEvent }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "topbar", status: "published", startInMinutes: 120, audience: "public" });
    await page.goto(`/events/${event.id}`);
    await expect(page.getByTestId("public-privacy-link")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expectBar(page, null);
    await (await navItem(page, "events")).click();
    await expect(page).toHaveURL(/\/events$/);
    await expect(page.getByTestId("public-events-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expectBar(page, "events");
  });

  test("the forms of the sign-in page switch the bar: sign up hides Join, forgot password shows both", async ({ page }) => {
    await page.goto("/sign-in");
    await expect(page.getByTestId("auth-sign-in-form")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expectBar(page, "sign-in");
    await page.getByTestId("auth-forgot-password-link").click();
    await expect(page.getByTestId("auth-forgot-form")).toBeVisible();
    await expectBar(page, null);
    await page.getByTestId("auth-back-to-sign-in-button").click();
    await page.getByTestId("auth-toggle-mode-link").click();
    await expect(page.getByTestId("auth-sign-up-form")).toBeVisible();
    await expectBar(page, "join");
  });

  test("the links: Sign in → sign-in page, Join → join page, Events → events, Home and the logo → home page", async ({ page }) => {
    await page.goto("/privacy");
    await expect(page.getByTestId("privacy-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    const bar = page.getByTestId("public-topbar");
    await bar.getByTestId("public-topbar-sign-in").click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.getByTestId("auth-sign-in-form")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await bar.getByTestId("public-topbar-join").click();
    await expect(page).toHaveURL(/\/join$/);
    await expect(page.getByTestId("auth-sign-up-form")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await (await navItem(page, "home")).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("home-hero")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await page.goto("/privacy");
    await expect(page.getByTestId("privacy-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await (await navItem(page, "events")).click();
    await expect(page).toHaveURL(/\/events$/);
    await expect(page.getByTestId("public-events-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    // Keyboard: the logo is a focusable link with a name.
    const logo = bar.getByTestId("logo-home-link");
    await expect(logo).toHaveAccessibleName("Dialogue Society Platform home");
    await logo.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("home-hero")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  });

  test("the footer's language switch translates the bar and the page (EN ↔ TR) and is remembered", async ({ page }) => {
    await page.goto("/events");
    await expect(page.getByTestId("public-events-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    const bar = page.getByTestId("public-topbar");
    const language = page.getByTestId("public-language-switch");
    await expect(language).toHaveAccessibleName("Language", { timeout: APP_LOAD_TIMEOUT });
    await expect(language.getByTestId("auth-language-toggle-en")).toHaveText("English");
    await expect(language.getByTestId("auth-language-toggle-tr")).toHaveText("Türkçe");
    await expect(bar.getByTestId("public-topbar-home")).toHaveText("Home");
    // Keyboard: Tab to Türkçe and press Enter.
    await language.getByTestId("auth-language-toggle-tr").focus();
    await page.keyboard.press("Enter");
    await expect(language.getByTestId("auth-language-toggle-tr")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("html")).toHaveAttribute("lang", "tr");
    await expect(language).toHaveAccessibleName("Dil");
    await expect(bar.getByTestId("public-topbar-home")).toHaveText("Ana sayfa");
    await expect(bar.getByTestId("public-topbar-events")).toHaveText("Etkinlikler");
    await expect(bar.getByTestId("public-topbar-join")).toHaveText("Katılın");
    await expect(bar.getByTestId("logo-home-link")).toHaveAccessibleName("Dialogue Society Platform ana sayfa");
    await expectBar(page, "events");
    // Remembered: another page and a reload stay Turkish.
    await page.goto("/privacy");
    await expect(page.getByTestId("privacy-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.locator("html")).toHaveAttribute("lang", "tr");
    await page.reload();
    await expect(page.getByTestId("privacy-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.locator("html")).toHaveAttribute("lang", "tr");
    await expect(page.getByTestId("auth-language-toggle-tr")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("auth-language-toggle-en").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en-GB");
    await expect(bar.getByTestId("public-topbar-sign-in")).toHaveText("Sign in");
  });

  test("360 px phone, English and Turkish: Sign in and Join us fit one row next to the menu on every public page", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    for (const lang of ["en", "tr"] as const) {
      for (const route of ROUTES.filter((r) => ["/privacy", "/events", "/join", "/sign-in", "/reset-password"].includes(r.path))) {
        await page.goto(route.path);
        await expect(page.getByTestId(route.ready).first()).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
        if (lang === "tr" && (await page.locator("html").getAttribute("lang")) !== "tr") {
          await page.getByTestId("auth-language-toggle-tr").click();
          await expect(page.locator("html")).toHaveAttribute("lang", "tr");
        }
        if (route.current !== "sign-in")
          await expect(page.getByTestId("public-topbar-sign-in")).toHaveText(lang === "tr" ? "Giriş yap" : "Sign in");
        await expectBar(page, route.current);
      }
    }
  });
});

test.describe("Public top bar (signed in)", () => {
  test("members get Dashboard instead of Sign in and Join on /privacy; /events and an event page are inside the app shell", async ({ freshUser, freshEvent, pageAs }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "topbar-member", status: "published", startInMinutes: 120, audience: "public" });
    const page = await pageAs(await freshUser());
    for (const [path, ready] of [["/privacy", "privacy-page"]] as const) {
      await page.goto(path);
      await expect(page.getByTestId(ready)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
      const bar = page.getByTestId("public-topbar");
      await expect(bar.getByTestId("public-topbar-dashboard")).toHaveAttribute("href", "/dashboard", { timeout: APP_LOAD_TIMEOUT });
      await expect(bar.getByTestId("public-topbar-sign-in")).toHaveCount(0);
      await expect(bar.getByTestId("public-topbar-join")).toHaveCount(0);
      await expect(bar.getByTestId("logo-home-link")).toHaveAttribute("data-target", "/dashboard");
    }
    await page.getByTestId("public-topbar-dashboard").click();
    await expect(page).toHaveURL(/\/dashboard$/);
    // Signed in, /events is the browsing page inside the app shell: no public bar, hero or Join.
    await page.goto("/events");
    await expect(page.getByTestId("public-events-page")).toHaveAttribute("data-member", "true", { timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("public-topbar")).toHaveCount(0);
    await expect(page.getByTestId("landing-hero")).toHaveCount(0);
    // The member view of an event page is inside the app shell, without the public bar.
    await page.goto(`/events/${event.id}`);
    await expect(page.getByTestId("logo-home-link").filter({ visible: true })).toHaveAttribute("data-target", "/dashboard", { timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("public-topbar")).toHaveCount(0);
  });
});
