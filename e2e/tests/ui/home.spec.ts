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
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Medway");
    await expect(page.getByTestId("home-hero-free")).toBeVisible();
    // Join us: at least 52 px tall in the hero, and every Join link on the page goes to /join.
    const heroJoin = page.getByTestId("home-hero-join");
    expect((await heroJoin.boundingBox())!.height).toBeGreaterThanOrEqual(52);
    const joins = page.locator("[data-join-link]");
    expect(await joins.count()).toBeGreaterThanOrEqual(4);
    for (const href of await joins.evaluateAll((els) => els.map((e) => e.getAttribute("href"))))
      expect(href).toBe("/join");
    for (const source of ["header", "hero", "panel", "footer"])
      await expect(page.locator(`[data-join-link][data-join-source="${source}"]`)).toHaveCount(1);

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

  test("phone: logo, Join us and a menu; the Join us bar appears after the hero and stays closed once dismissed", async ({ page }) => {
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
    await expect(bar.getByTestId("public-topbar-sign-in")).toBeHidden();
    await expect(bar.getByTestId("public-topbar-about")).toBeHidden();
    // The menu: the same items plus Sign in and the language switch; Escape closes it.
    const menuButton = bar.getByTestId("public-topbar-menu-button");
    await menuButton.click();
    await expect(menuButton).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("public-topbar-menu-events")).toHaveAttribute("href", "/events");
    await expect(page.getByTestId("public-topbar-menu-sign-in")).toHaveAttribute("href", "/sign-in");
    await expect(page.getByTestId("public-topbar-menu").getByTestId("auth-language-toggle-tr")).toBeVisible();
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

  test("desktop: the full nav, Sign in and Join us; the bar never shows", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openHome(page);
    const bar = page.getByTestId("public-topbar");
    for (const id of ["about", "events", "projects", "get-involved"]) await expect(bar.getByTestId(`public-topbar-${id}`)).toBeVisible();
    await expect(bar.getByTestId("public-topbar-about")).toHaveAttribute("href", "#about");
    await expect(bar.getByTestId("public-topbar-sign-in")).toHaveAttribute("href", "/sign-in");
    await expect(bar.getByTestId("public-topbar-join")).toHaveAttribute("href", "/join");
    await expect(bar.getByTestId("public-topbar-menu-button")).toBeHidden();
    await page.getByTestId("home-footer").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("home-sticky-join")).toHaveCount(0);
  });

  test("English and Turkish, and no serious accessibility problems", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openHome(page);
    await expect(page.getByTestId("public-topbar-join")).toHaveText("Join us");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Bringing Medway's communities together");
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`)).toEqual([]);
    await page.getByTestId("public-topbar").getByTestId("auth-language-toggle-tr").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "tr");
    await expect(page.getByTestId("public-topbar-join")).toHaveText("Bize katılın");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Medway topluluklarını bir araya getiriyoruz");
    await expect(page.getByTestId("home-hero-join")).toContainText("Bize katılın");
    await page.getByTestId("public-topbar").getByTestId("auth-language-toggle-en").click();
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
