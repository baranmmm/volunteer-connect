// Sign-in and join pages (photo layout at desktop and 390 px, Back to home above the heading), follower vs volunteer at sign-up, the welcome screen,
// the follower status strip on the dashboard and the role explanation in the profile.
import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
import type { Page, Route } from "@playwright/test";
import { test, expect, type TestUser } from "../../fixtures/roles";
import { adminClient, deleteAuthUser } from "../../api/SupabaseClient";
import { rpcAs } from "../../api/eventRequests";
import { FRESH_PREFIX } from "../../data/users";
import { emailDomain, userPassword } from "../../setup/env";
import { AuthPage } from "../../pages/AuthPage";
import { APP_LOAD_TIMEOUT } from "../../pages/app";

const HELP = "I would like to help set up dialogue dinners and welcome guests.";

async function branchName(id: string) {
  const { data } = await adminClient().from("branches").select("name").eq("id", id).single();
  return (data as { name: string }).name;
}

async function expectNoSeriousViolations(page: Page, label: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`), label).toEqual([]);
}

/** Opens the join form and fills its four fields: name, email, password and branch. */
async function openJoin(page: Page, email: string, branchId: string) {
  await page.goto("/auth?mode=signup");
  const auth = new AuthPage(page);
  await expect(auth.signUpForm()).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  await page.getByTestId("auth-full-name-input").fill("E2E Onboarding Signup");
  await page.getByTestId("auth-email-input").fill(email);
  await page.getByTestId("auth-password-input").fill(userPassword());
  await page.getByTestId("signup-branch-select").selectOption(branchId);
  return auth;
}

/** Captures the sign-up request instead of sending it (QA's Auth refuses public sign-ups of test addresses). */
async function captureSignUp(page: Page, email: string) {
  const sent: { data?: Record<string, unknown> }[] = [];
  await page.route("**/auth/v1/signup**", async (route: Route) => {
    const body = route.request().postDataJSON() as { data?: Record<string, unknown> };
    sent.push(body);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ id: randomUUID(), email, user_metadata: body.data ?? {} }) });
  });
  return sent;
}

const freshAddress = (label: string) => `${FRESH_PREFIX}${process.env["E2E_RUN_ID"] ?? "local"}-${label}-${randomUUID().slice(0, 8)}@${emailDomain()}`;

test.describe("Sign-in and join pages", () => {
  test("photo beside the form on desktop, a banner above it at 390 px; the visible photo loads first; no serious axe issues", async ({ page }) => {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      const auth = new AuthPage(page);
      await auth.goto();
      const image = page.getByTestId("auth-hero-image");
      await expect(image).toHaveAttribute("data-image", "signin");
      await expect(image).toHaveAttribute("fetchpriority", "high");
      await expect(image).toHaveAttribute("loading", "eager");
      await expect(page.getByTestId("auth-signin-welcome")).toBeVisible();
      await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
      const photo = (await image.boundingBox())!;
      const form = (await auth.signInForm().boundingBox())!;
      if (viewport.width > 1000) {
        expect(photo.x + photo.width).toBeLessThanOrEqual(form.x);
        expect(photo.width).toBeGreaterThan(viewport.width * 0.5);
      } else {
        expect(photo.y + photo.height).toBeLessThanOrEqual(form.y);
        expect(photo.height).toBeLessThan(260);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      await expectNoSeriousViolations(page, `sign-in ${viewport.width}`);

      await auth.toggleMode().click();
      await expect(auth.signUpForm()).toBeVisible();
      await expect(page.getByTestId("auth-hero-image")).toHaveAttribute("data-image", "join");
      await expect(page.getByTestId("auth-hero-image")).toHaveCount(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      await expectNoSeriousViolations(page, `join ${viewport.width}`);
    }
  });

  test("Back to home: a link above the heading on /join and /sign-in (desktop and 360 px, EN and TR), leading to /", async ({ page }) => {
    for (const viewport of [{ width: 1280, height: 800 }, { width: 360, height: 780 }]) {
      await page.setViewportSize(viewport);
      for (const [path, form, label] of [
        ["/join", "auth-sign-up-form", "Back to home"],
        ["/sign-in", "auth-sign-in-form", "Back to home"],
        ["/sign-in", "auth-sign-in-form", "Ana sayfaya dön"],
        ["/join", "auth-sign-up-form", "Ana sayfaya dön"],
      ] as const) {
        await page.goto(path);
        await expect(page.getByTestId(form)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
        if (label === "Ana sayfaya dön" && (await page.locator("html").getAttribute("lang")) !== "tr") {
          await page.getByTestId("auth-language-toggle-tr").click();
          await expect(page.locator("html")).toHaveAttribute("lang", "tr");
        }
        const back = page.getByTestId("auth-back-home-link");
        await expect(back).toBeVisible();
        await expect(back).toHaveText(label);
        await expect(back).toHaveAttribute("href", "/");
        await expect(back.locator("svg")).toHaveCount(1);
        const heading = page.getByTestId(form).getByRole("heading", { level: 1 });
        expect((await back.boundingBox())!.y + (await back.boundingBox())!.height).toBeLessThanOrEqual((await heading.boundingBox())!.y);
        expect((await back.boundingBox())!.height, "a 44 px tap target").toBeGreaterThanOrEqual(44);
      }
      await page.getByTestId("auth-language-toggle-en").click();
      await expect(page.locator("html")).toHaveAttribute("lang", "en-GB");
    }
    await page.getByTestId("auth-back-home-link").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("home-hero")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    // Not on the forgot-password form.
    await page.goto("/sign-in");
    await page.getByTestId("auth-forgot-password-link").click();
    await expect(page.getByTestId("auth-forgot-form")).toBeVisible();
    await expect(page.getByTestId("auth-back-home-link")).toHaveCount(0);
  });

  test("join: only name, email, password and branch; no role choice, phone or confirm password; it sends no application", async ({ page, seed }) => {
    const email = freshAddress("short-join");
    const sent = await captureSignUp(page, email);
    const auth = await openJoin(page, email, seed.branches.Medway);
    for (const gone of ["signup-choice-follower", "signup-choice-volunteer", "auth-phone-input", "auth-confirm-password-input", "signup-privacy-checkbox"])
      await expect(page.getByTestId(gone)).toHaveCount(0);
    await expect(page.getByTestId("signup-privacy-line").getByRole("link")).toHaveAttribute("href", "/privacy");
    await expect(page.getByTestId("signup-updates-consent")).not.toBeChecked();
    await auth.submit().click();
    // The captured reply has no session (as when email confirmation is on): the check-email screen is the fallback.
    await expect(auth.checkEmailScreen()).toBeVisible();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.data).toMatchObject({ branch_id: seed.branches.Medway, updates_email_consent: false });
    expect(sent[0]!.data).not.toHaveProperty("volunteer_application");
    expect(sent[0]!.data).not.toHaveProperty("phone");
  });
});

test.describe("Follower onboarding", () => {
  test("welcome once, then the strip; the strip leads to the one-step request on the profile; a decline shows the manager's note; profile explains the role", async ({ freshUser, freshBranch, pageAs }) => {
    const branch = await freshBranch("welcome");
    const name = await branchName(branch);
    const manager = await freshUser({ role: "branch_manager", branch });
    const follower = await freshUser({ role: "follower", branch });
    const page = await pageAs(follower);
    await page.goto("/dashboard");
    await expect(page.getByTestId("welcome-screen")).toHaveAttribute("data-variant", "follower", { timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("welcome-screen-text")).toHaveText(`You're now following ${name}. You'll hear about its events and can attend them. You can apply to become a volunteer any time.`);
    await expect(page.getByTestId("dashboard-follower-strip")).toHaveCount(0);
    await page.getByTestId("welcome-continue").click();
    await expect(page.getByTestId("welcome-screen")).toHaveCount(0);
    await expect(page.getByTestId("dashboard-follower-strip")).toContainText(`You're following ${name}`);
    await page.reload();
    await expect(page.getByTestId("dashboard-follower-strip")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("welcome-screen")).toHaveCount(0);

    await page.goto("/profile");
    await expect(page.getByTestId("profile-role-explanation")).toHaveText(`You follow ${name}: you hear about its events and can attend them.`, { timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("profile-become-volunteer")).toBeVisible();

    await page.goto("/dashboard");
    await page.getByTestId("dashboard-follower-strip-apply").click({ timeout: APP_LOAD_TIMEOUT });
    await expect(page).toHaveURL(/\/profile$/);
    // No required questions: an optional note and one button.
    await page.getByTestId("profile-volunteer-note").fill(HELP, { timeout: APP_LOAD_TIMEOUT });
    await page.getByTestId("profile-become-volunteer").click();
    await expect(page.getByTestId("toast-success").last()).toBeVisible();
    await page.goto("/dashboard");
    await expect(page.getByTestId("dashboard-follower-strip-pending")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("dashboard-follower-strip-apply")).toHaveCount(0);

    const { data: app } = await adminClient().from("volunteer_applications").select("id, motivation, time_commitment").eq("user_id", follower.id).single();
    expect(app).toMatchObject({ motivation: HELP, time_commitment: null });
    const reason = "We have no open places this term, please apply again later.";
    expect((await rpcAs(manager.email, "decline_volunteer_application", { p_id: (app as { id: string }).id, p_reason: reason })).error).toBeNull();
    await page.reload();
    await expect(page.getByTestId("dashboard-follower-strip-declined")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("dashboard-follower-strip-decline-reason")).toContainText(reason);
    await expect(page.getByTestId("dashboard-follower-strip-apply")).toBeVisible();
  });

  test("volunteers see no welcome screen or strip; the profile explains what volunteering means", async ({ freshUser, freshBranch, pageAs }) => {
    const branch = await freshBranch("volunteer-role");
    const name = await branchName(branch);
    const volunteer = await freshUser({ role: "volunteer", branch });
    const page = await pageAs(volunteer);
    await page.goto("/dashboard");
    await expect(page.getByTestId("dashboard-welcome")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("welcome-screen")).toHaveCount(0);
    await expect(page.getByTestId("dashboard-follower-strip")).toHaveCount(0);
    await page.goto("/profile");
    await expect(page.getByTestId("profile-role-explanation")).toHaveText(`You give your time to ${name}: you take on tasks, join meetings and help run events.`, { timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("profile-become-volunteer")).toHaveCount(0);
  });
});
