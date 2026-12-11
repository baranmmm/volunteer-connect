// Event emails follow the recipient's language: a guest gets the language of the site when they registered, a
// member their preferred language (Profile). English stays the default.
import { randomUUID } from "node:crypto";
import { test, expect, runId } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { registerAs, registrationOf } from "../../api/registrations";
import { linkFrom, triggerScheduledRun, waitForEmail } from "../../api/outbox";
import { emailDomain } from "../../setup/env";
import { GuestRegistrationForm } from "../../pages/public/GuestRegistrationForm";
import { GuestLinkPage } from "../../pages/public/GuestLinkPage";
import { useOwnClientIp } from "../../pages/public/clientIp";

const IN_FOUR_DAYS = 4 * 24 * 60;

test.describe("Email language", () => {
  test("a guest who registers on the Turkish site gets Turkish emails", async ({ page, freshUser, freshEvent }) => {
    test.setTimeout(90_000);
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "guest tr", status: "published", startInMinutes: IN_FOUR_DAYS, audience: "public" });
    await page.addInitScript(() => window.localStorage.setItem("dsvh-language", "tr"));
    await useOwnClientIp(page);
    const email = `e2e-guest-${runId}-tr-${randomUUID().slice(0, 8)}@${emailDomain()}`;
    const form = new GuestRegistrationForm(page);
    await form.goto(event.id);
    await expect(page.locator("html")).toHaveAttribute("lang", "tr");
    await form.register({ name: "E2E Misafir", email });
    const confirm = await waitForEmail({ template: "guest_confirm", to: email });
    expect(confirm.captured.subject).toMatch(/^Kaydınızı onaylayın: /);
    expect(confirm.captured.text).toContain("Merhaba E2E Misafir,");
    const link = new GuestLinkPage(page);
    await link.open(linkFrom(confirm, "/e/confirm"));
    await link.confirmButton().click();
    await link.expectState("registered");
    const confirmed = await waitForEmail({ template: "registration_confirmed", to: email });
    expect(confirmed.captured.subject).toMatch(/^Kaydınız tamam: /);
    expect(confirmed.captured.text).toContain("Kaydımı iptal et");
  });

  test("a member whose preferred language is Turkish gets Turkish event emails; English otherwise", async ({ freshUser, freshEvent }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const [turkish, english] = [await freshUser(), await freshUser()];
    const { error } = await adminClient().from("profiles").update({ preferred_language: "tr" }).eq("id", turkish!.id);
    if (error) throw new Error(`update profiles: ${error.message}`);
    const event = await freshEvent(manager, { label: "member tr", status: "published", startInMinutes: IN_FOUR_DAYS, audience: "public" });
    await registerAs(turkish!.email, event.id);
    await registerAs(english!.email, event.id);
    await triggerScheduledRun();
    const tr = await waitForEmail({ template: "registration_confirmed", registrationId: (await registrationOf(event.id, turkish!.id))!.id });
    expect(tr.captured.subject).toMatch(/^Kaydınız tamam: /);
    expect(tr.captured.html).toContain('<html lang="tr">');
    const en = await waitForEmail({ template: "registration_confirmed", registrationId: (await registrationOf(event.id, english!.id))!.id });
    expect(en.captured.subject).toMatch(/^You're registered: /);
  });
});
