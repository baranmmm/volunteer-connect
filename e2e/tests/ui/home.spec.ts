// The home page (/), modelled on dialoguesociety.org for the home branch (src/content/home.ts, Medway): the hero,
// every "Join us" leading to /join, the branch's upcoming events and gallery, the project cards, Donate and the footer
// details only when Branch settings has them, the phone menu and "Join us" bar, EN/TR, axe, and members sent on to
// /dashboard without the home page showing.
import AxeBuilder from "@axe-core/playwright";
import type { Page, TestInfo } from "@playwright/test";
import { test, expect } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { APP_LOAD_TIMEOUT } from "../../pages/app";

const phone = (info: TestInfo) => info.project.name === "mobile-pixel7";

async function openHome(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("home-hero")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
}

/** Phones: the logo mark, then Sign in (outline), Join us (filled, larger) and the menu button on one row. */
async function expectHomePhoneBar(page: Page) {
  const bar = page.getByTestId("public-topbar");
  const width = page.viewportSize()!.width;
  const ids = ["logo-home-link", "public-topbar-sign-in", "public-topbar-join", "public-topbar-menu-button"];
  const boxes = [];
  for (const id of ids) {
    await expect(bar.getByTestId(id)).toBeVisible();
    boxes.push((await bar.getByTestId(id).boundingBox())!);
  }
  for (let i = 1; i < boxes.length; i++) {
    expect(boxes[i]!.height, `${ids[i]}: a 44 px tap target`).toBeGreaterThanOrEqual(44);
    expect(boxes[i]!.x, `${ids[i]}: no overlap`).toBeGreaterThanOrEqual(boxes[i - 1]!.x + boxes[i - 1]!.width - 0.5);
    expect(Math.abs(boxes[i]!.y + boxes[i]!.height / 2 - (boxes[0]!.y + boxes[0]!.height / 2)), `${ids[i]}: same row`).toBeLessThanOrEqual(4);
  }
  expect(boxes[3]!.x + boxes[3]!.width, "the menu button stays on the screen").toBeLessThanOrEqual(width);
  expect((await bar.boundingBox())!.height, "one row").toBeLessThanOrEqual(64);
  const fontSize = (id: string) => bar.getByTestId(id).evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  expect(await fontSize("public-topbar-join"), "Join us is the larger").toBeGreaterThan(await fontSize("public-topbar-sign-in"));
  expect(boxes[2]!.width * boxes[2]!.height).toBeGreaterThan(boxes[1]!.width * boxes[1]!.height);
  expect(await bar.getByTestId("public-topbar-sign-in").evaluate((e) => getComputedStyle(e).borderTopWidth)).not.toBe("0px");
  await expect(bar.getByTestId("public-topbar-sign-in")).toHaveAttribute("href", "/sign-in");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "no horizontal scroll").toBeLessThanOrEqual(0);
}

type BranchInfo = {
  donate_url: string | null;
  charity_number: string | null;
  contact_email: string | null;
  facebook_url: string | null;
};
const FIELDS = "donate_url, charity_number, contact_email, facebook_url";

test.describe("Home page (signed out)", () => {
  test("the hero, every Join us leads to /join, the branch's upcoming events with Register, projects and the footer", { tag: "@smoke" }, async ({ page, freshUser, freshEvent }, info) => {
    test.setTimeout(90_000);
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "home", status: "published", startInMinutes: 30, audience: "public" });
    await openHome(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Bringing communities together");
    await expect(page.getByTestId("home-hero-free")).toBeVisible();
    // Join us: at least 52 px tall in the hero, and every Join link on the page goes to /join.
    const heroJoin = page.getByTestId("home-hero-join");
    expect((await heroJoin.boundingBox())!.height).toBeGreaterThanOrEqual(52);
    // The lower sections load after the first paint: wait for each Join link (header, hero, panel, footer) first.
    for (const source of ["header", "hero", "panel", "footer"])
      await expect(page.locator(`[data-join-link][data-join-source="${source}"]`)).toHaveCount(1);
    const joins = page.locator("[data-join-link]");
    expect(await joins.count()).toBeGreaterThanOrEqual(4);
    for (const href of await joins.evaluateAll((els) => els.map((e) => e.getAttribute("href"))))
      expect(href).toBe("/join");

    // Upcoming events: cards of the branch's next public events, each with Register to its page.
    const cards = page.getByTestId("home-event-card");
    await expect(cards.first()).toBeVisible();
    expect(await cards.count()).toBeLessThanOrEqual(6);
    for (const card of await cards.all()) {
      const id = await card.getAttribute("data-event-id");
      await expect(card.getByTestId("home-event-register")).toHaveAttribute("href", `/events/${id}`);
      await expect(card.getByTestId("event-date-badge")).toBeVisible();
    }
    const ours = page.locator(`[data-testid="home-event-card"][data-event-id="${event.id}"]`);
    if (await ours.count()) await expect(ours).toContainText(event.title);
    await expect(page.getByTestId("home-events-all")).toHaveAttribute("href", "/events");

    // The gallery grid never has an empty slot; projects link to dialoguesociety.org.
    const grid = page.getByTestId("home-gallery-grid");
    if (await grid.count()) {
      const n = await page.getByTestId("home-gallery-photo").count();
      expect(n === 1 || (n < 6 && n % 2 === 0) || n % 6 === 0, `${n} photos`).toBe(true);
    }
    await expect(page.getByTestId("home-project")).toHaveCount(4);
    for (const href of await page.getByTestId("home-project-link").evaluateAll((els) => els.map((e) => e.getAttribute("href"))))
      expect(href).toMatch(/^https:\/\/www\.dialoguesociety\.org\/project\//);
    await expect(page.getByTestId("home-footer-ds")).toHaveAttribute("href", "https://www.dialoguesociety.org/");
    await expect(page.getByTestId("home-footer-privacy")).toHaveAttribute("href", "/privacy");

    // The hero's Join us opens the join page, with its larger heading and submit button.
    await heroJoin.click();
    await expect(page).toHaveURL(/\/join$/);
    await expect(page.getByTestId("auth-sign-up-form")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    expect((await page.getByTestId("auth-submit-button").boundingBox())!.height).toBeGreaterThanOrEqual(52);
    // Nothing scrolls sideways.
    await page.goBack();
    await expect(page.getByTestId("home-hero")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, phone(info) ? "phone" : "desktop").toBeLessThanOrEqual(0);
  });

  test("Donate, the charity number and social links show only when Branch settings has them; Contact mails the branch", async ({ page, seed }) => {
    const db = adminClient();
    const medway = seed.branches.Medway;
    const before = (await db.from("branches").select(FIELDS).eq("id", medway).single()).data as BranchInfo;
    const set = async (v: Partial<BranchInfo>) => {
      const { error } = await db.from("branches").update(v).eq("id", medway);
      expect(error).toBeNull();
    };
    try {
      await set({ donate_url: null, charity_number: null, contact_email: null, facebook_url: null });
      await openHome(page);
      await expect(page.getByTestId("home-support")).toHaveCount(0);
      await expect(page.getByTestId("public-topbar-donate")).toHaveCount(0);
      await expect(page.getByTestId("home-footer-donate")).toHaveCount(0);
      await expect(page.getByTestId("home-footer-charity")).toHaveCount(0);
      await expect(page.getByTestId("home-footer-socials")).toHaveCount(0);
      await expect(page.getByTestId("home-contact")).toHaveAttribute("href", "mailto:medway@dialoguesociety.org");

      await set({
        donate_url: "https://give.example.org/medway",
        charity_number: "1234567",
        contact_email: "hello@example.org",
        facebook_url: "https://www.facebook.com/example",
      });
      await openHome(page);
      await expect(page.getByTestId("home-support-donate")).toHaveAttribute("href", "https://give.example.org/medway");
      await expect(page.getByTestId("home-footer-donate")).toHaveAttribute("href", "https://give.example.org/medway");
      await expect(page.getByTestId("home-footer-charity")).toContainText("1234567");
      await expect(page.locator('[data-testid="home-footer-social"][data-network="facebook"]')).toHaveAttribute("href", "https://www.facebook.com/example");
      await expect(page.getByTestId("home-contact")).toHaveAttribute("href", "mailto:hello@example.org");
      await expect(page.getByTestId("home-footer-email")).toHaveText("hello@example.org");
    } finally {
      await set(before);
    }
  });

  test("phone: logo, Sign in, Join us and a menu; the Join us bar appears after the hero and stays closed once dismissed", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openHome(page);
    // E2E_SHOTS_DIR=<dir>: full-page screenshots of the phone layout for a review (not part of the checks).
    const shots = process.env["E2E_SHOTS_DIR"];
    if (shots) {
      await page.waitForLoadState("networkidle");
      await page.screenshot({ path: `${shots}/home-phone-top.png` });
      await page.screenshot({ path: `${shots}/home-phone-full.png`, fullPage: true });
    }
    const bar = page.getByTestId("public-topbar");
    await expect(bar.getByTestId("public-topbar-join")).toBeVisible();
    await expect(bar.getByTestId("public-topbar-join")).toHaveAttribute("href", "/join");
    await expectHomePhoneBar(page);
    await expect(bar.getByTestId("public-topbar-about")).toBeHidden();
    // The menu: the nav items, no Home (this is home), no Sign in (it is in the bar) and no language switch (footer);
    // Escape closes it.
    const menuButton = bar.getByTestId("public-topbar-menu-button");
    await menuButton.click();
    await expect(menuButton).toHaveAttribute("aria-expanded", "true");
    const menu = page.getByTestId("public-topbar-menu");
    await expect(menu.getByTestId("public-topbar-menu-events")).toHaveAttribute("href", "/events");
    await expect(menu.getByTestId("public-topbar-menu-home")).toHaveCount(0);
    await expect(menu.locator('a[href="/sign-in"]')).toHaveCount(0);
    await expect(menu.getByTestId("public-language-switch")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("public-topbar-menu")).toBeHidden();
    // The hero's Join us is full width on a phone.
    const heroJoin = (await page.getByTestId("home-hero-join").boundingBox())!;
    expect(heroJoin.width).toBeGreaterThanOrEqual(390 - 2 * 16 - 1);

    // The bar: not over the hero, shown once it has scrolled away, closed for the session.
    await expect(page.getByTestId("home-sticky-join")).toHaveCount(0);
    await page.getByTestId("home-join-panel").scrollIntoViewIfNeeded();
    const sticky = page.getByTestId("home-sticky-join");
    await expect(sticky).toBeVisible();
    await expect(sticky.getByTestId("home-sticky-join-link")).toHaveAttribute("href", "/join");
    await sticky.getByTestId("home-sticky-join-close").click();
    await expect(sticky).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("home-hero")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await page.getByTestId("home-join-panel").scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 300);
    await expect(page.getByTestId("home-join-panel")).toBeInViewport();
    await expect(page.getByTestId("home-sticky-join")).toHaveCount(0);
  });

  test("360 px phone, English and Turkish: Sign in, Join us and the menu fit one row; the language switch is in the footer", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await openHome(page);
    const bar = page.getByTestId("public-topbar");
    await expect(bar.getByTestId("public-topbar-sign-in")).toHaveText("Sign in");
    await expectHomePhoneBar(page);
    await expect(bar.getByTestId("public-language-switch")).toHaveCount(0);
    const footer = page.getByTestId("home-footer");
    await footer.getByTestId("auth-language-toggle-tr").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "tr");
    await expect(bar.getByTestId("public-topbar-sign-in")).toHaveText("Giriş yap");
    await expect(bar.getByTestId("public-topbar-join")).toHaveText("Bize katılın");
    await expectHomePhoneBar(page);
    // Remembered after a reload.
    await page.reload();
    await expect(page.getByTestId("home-hero")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.locator("html")).toHaveAttribute("lang", "tr");
    await expectHomePhoneBar(page);
    await page.getByTestId("home-footer").getByTestId("auth-language-toggle-en").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en-GB");
  });

  test("desktop: the full nav, Sign in and Join us; the bar never shows", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openHome(page);
    const bar = page.getByTestId("public-topbar");
    for (const id of ["about", "events", "projects", "get-involved"]) await expect(bar.getByTestId(`public-topbar-${id}`)).toBeVisible();
    await expect(bar.getByTestId("public-topbar-about")).toHaveAttribute("href", "#about");
    await expect(bar.getByTestId("public-topbar-sign-in")).toHaveAttribute("href", "/sign-in");
    await expect(bar.getByTestId("public-topbar-join")).toHaveAttribute("href", "/join");
    await expect(bar.getByTestId("public-topbar-menu-button")).toBeHidden();
    // No Home item on the home page itself; the logo is the home link, named for the platform.
    await expect(bar.getByTestId("public-topbar-home")).toHaveCount(0);
    await expect(bar.getByTestId("logo-home-link")).toHaveAccessibleName("Dialogue Society Platform home");
    // The language switch is in the footer, not in the bar.
    await expect(bar.getByTestId("public-language-switch")).toHaveCount(0);
    await expect(page.getByTestId("home-footer").getByTestId("public-language-switch")).toHaveCount(1);
    await page.getByTestId("home-footer").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("home-sticky-join")).toHaveCount(0);
  });

  test("English and Turkish, and no serious accessibility problems", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openHome(page);
    await expect(page.getByTestId("public-topbar-join")).toHaveText("Join us");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Bringing communities together");
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`)).toEqual([]);
    await page.getByTestId("home-footer").getByTestId("auth-language-toggle-tr").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "tr");
    await expect(page.getByTestId("public-topbar-join")).toHaveText("Bize katılın");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Toplulukları bir araya getiriyoruz");
    await expect(page.getByTestId("home-hero-join")).toContainText("Bize katılın");
    await page.getByTestId("home-footer").getByTestId("auth-language-toggle-en").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en-GB");
  });

  test("the server-rendered HTML has the hero, its own title and the fixed preview image", async ({ request }) => {
    const html = await (await request.get("/")).text();
    expect(html).toContain('data-testid="home-hero"');
    expect(html).toContain('data-testid="home-projects"');
    expect(html).not.toContain('data-testid="auth-sign-up-form"');
    expect(html).toContain("<title>Dialogue Society Medway</title>");
    expect(html).toMatch(/content="https?:\/\/[^"]+\/auth\/join-preview\.jpg"/);
  });
});

test.describe("Branch settings: home page details", () => {
  test("a Branch Manager saves the charity number, contact email and a social link; a link on another site is refused", async ({ freshBranch, freshUser, pageAs }) => {
    const branch = await freshBranch("home-details");
    const manager = await freshUser({ role: "branch_manager", branch });
    const page = await pageAs(manager);
    await page.goto("/profile");
    const form = page.locator(`[data-testid="branch-settings-public"][data-branch-id="${branch}"]`);
    await expect(form).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await form.getByTestId("branch-settings-facebook-url").fill("https://evil.example.org/page");
    await form.getByTestId("branch-settings-public-save").click();
    await expect(form.getByTestId("branch-settings-public-error")).toBeVisible();
    await form.getByTestId("branch-settings-facebook-url").fill("https://www.facebook.com/example-branch");
    await form.getByTestId("branch-settings-charity-number").fill("1234567");
    await form.getByTestId("branch-settings-contact-email").fill("Branch@Example.org");
    await form.getByTestId("branch-settings-public-save").click();
    await expect(page.getByTestId("toast-success")).toBeVisible();
    await expect(form.getByTestId("branch-settings-public-error")).toHaveCount(0);
    await expect
      .poll(async () => (await adminClient().from("branches").select(FIELDS).eq("id", branch).single()).data)
      .toEqual({ donate_url: null, charity_number: "1234567", contact_email: "branch@example.org", facebook_url: "https://www.facebook.com/example-branch" });
    await expect(form.getByTestId("branch-settings-contact-email")).toHaveValue("branch@example.org");
  });
});

test.describe("Home page (signed in)", () => {
  test("a signed-in member goes to /dashboard without the home page showing", async ({ freshUser, pageAs }) => {
    const page = await pageAs(await freshUser());
    // "/" is server-rendered: the home page is in the HTML but hidden for a stored session. Check every painted frame.
    await page.addInitScript(() => {
      const check = () => {
        const home = document.querySelector('[data-testid="home-hero"]');
        if (home?.checkVisibility()) (window as unknown as { __home: boolean }).__home = true;
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    });
    await page.goto("/");
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: APP_LOAD_TIMEOUT });
    expect(await page.evaluate(() => (window as unknown as { __home?: boolean }).__home ?? false)).toBe(false);
  });
});
