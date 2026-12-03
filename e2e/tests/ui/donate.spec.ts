// The in-app Donate page (every role): the Dialogue Society donation form's choices (type, amount, cause) and
// "Continue to secure payment", which opens the Dialogue Society form in a new tab with donation_type, amount and
// cause. The external site is never contacted: the test answers that address itself.
import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "../../fixtures/roles";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { FOLLOWER_MOBILE_PRIMARY, Sidebar } from "../../pages/components/Sidebar";

const DONATION_PAGE = "https://www.dialoguesociety.org/donation/";

test.describe("Donate", () => {
  test("a volunteer picks Monthly, an Other amount and a cause; Continue opens the secure payment page with the choices", async ({ freshUser, pageAs, isMobile }) => {
    const page = await pageAs(await freshUser({ role: "volunteer" }));
    await page.context().route("https://www.dialoguesociety.org/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Donation</title>" }),
    );
    await page.goto("/dashboard");
    await new Sidebar(page, !!isMobile).go("donate");
    const form = page.getByTestId("donate-form");
    await expect(form).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    // Everything visible: the form's choices, the cause list (General first) and the note about paying on the site.
    await expect(page.getByTestId("donate-type-option")).toHaveCount(2);
    await expect(page.getByTestId("donate-amount-option")).toHaveCount(4);
    await expect(page.getByTestId("donate-cause").locator("option")).toHaveCount(8);
    await expect(page.getByTestId("donate-cause")).toHaveValue("general");
    await expect(page.getByTestId("donate-note")).toBeVisible();

    // Nothing chosen: both required choices are pointed out and nothing opens.
    await page.getByTestId("donate-continue").click();
    await expect(page.getByTestId("donate-type-error")).toBeVisible();
    await expect(page.getByTestId("donate-amount-error")).toBeVisible();
    await expect(page.getByTestId("donate-continue")).not.toHaveAttribute("data-href");

    await page.locator('[data-testid="donate-type-option"][data-value="Monthly"]').check({ force: true });
    await page.locator('[data-testid="donate-amount-option"][data-value="other"]').check({ force: true });
    await page.getByTestId("donate-other-amount").fill("abc");
    await page.getByTestId("donate-continue").click();
    await expect(page.getByTestId("donate-other-error")).toBeVisible();
    await page.getByTestId("donate-other-amount").fill("40");
    await page.getByTestId("donate-cause").selectOption("open-doors");
    const expected = `${DONATION_PAGE}?donation_type=Monthly&amount=40&cause=open-doors`;
    await expect(page.getByTestId("donate-continue")).toHaveAttribute("data-href", expected);
    const popup = page.waitForEvent("popup");
    await page.getByTestId("donate-continue").click();
    await expect(await popup).toHaveURL(expected);

    // A preset amount replaces Other.
    await page.locator('[data-testid="donate-amount-option"][data-value="10"]').check({ force: true });
    await expect(page.getByTestId("donate-other-amount")).toHaveCount(0);
    await expect(page.getByTestId("donate-continue")).toHaveAttribute("data-href", `${DONATION_PAGE}?donation_type=Monthly&amount=10&cause=open-doors`);
    // No axe violations in the form.
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).include('[data-testid="donate-form"]').analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ") + " " + n.failureSummary).join(" | ")}`)).toEqual([]);
    // No sideways scrolling (phones included).
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test("a follower reaches Donate from the dashboard card and the menu", async ({ freshUser, pageAs, isMobile }) => {
    const page = await pageAs(await freshUser({ role: "follower" }));
    await page.goto("/dashboard");
    await page.getByTestId("follower-dashboard-donate").click();
    await expect(page).toHaveURL(/\/donate$/);
    await expect(page.getByTestId("donate-form")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await page.goto("/dashboard");
    await new Sidebar(page, !!isMobile, FOLLOWER_MOBILE_PRIMARY).go("donate");
    await expect(page.getByTestId("donate-form")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  });
});
