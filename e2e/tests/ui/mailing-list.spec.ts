// Mailing list (PR E): a Branch Manager's contacts, tags, segments and export; the announcement to a segment with its
// preview, test send and send log; Regional Directors' counts; members' "Keep me informed" and the Profile switch
// (the database rules: mailing-list-db.test.ts). Each test uses its own branch so no other test changes its counts.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, expect, runId, toastSuccess } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { rpcAs } from "../../api/eventRequests";
import { waitForEmail } from "../../api/outbox";
import { emailDomain } from "../../setup/env";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { EventPage } from "../../pages/EventPage";
import { MailingListPage } from "../../pages/MailingListPage";

const IN_FOUR_DAYS = 4 * 24 * 60;
const contactEmail = (label: string) => `e2e-mailing-${runId}-${label}-${randomUUID().slice(0, 8)}@${emailDomain()}`;

test.describe("Mailing list", () => {
  const emails: string[] = [];
  test.afterEach(async () => {
    // Branches, tags and outbox rows of a subscriber go with it (ON DELETE CASCADE).
    if (emails.length) await adminClient().from("subscribers").delete().in("email", emails.splice(0));
  });

  /** A confirmed contact following `branchId`. */
  async function contact(branchId: string, label: string, source = "landing", fullName: string | null = null) {
    const email = contactEmail(label);
    emails.push(email);
    const { data, error } = await adminClient()
      .from("subscribers")
      .insert({ email, full_name: fullName, source, confirmed_at: new Date().toISOString() })
      .select("id")
      .single();
    if (error) throw new Error(`insert subscriber: ${error.message}`);
    const link = await adminClient().from("subscriber_branches").insert({ subscriber_id: data.id, branch_id: branchId });
    if (link.error) throw new Error(`insert subscriber_branches: ${link.error.message}`);
    return { id: data.id as string, email };
  }

  test("a Branch Manager tags a contact, filters, saves a segment, edits and removes contacts, and exports CSV", async ({ freshUser, freshBranch, pageAs }) => {
    test.setTimeout(120_000);
    const branch = await freshBranch("mailing");
    const manager = await freshUser({ role: "branch_manager", branch });
    const keen = await contact(branch, "keen", "landing", "Keen Contact");
    const quiet = await contact(branch, "quiet", "event_registration");
    const page = await pageAs(manager);
    const list = new MailingListPage(page);
    await list.goto();
    await list.expectTotal(2);

    // A tag with any name, then on one contact; the name is edited in the same dialog.
    await list.createTag("Keen helpers");
    await expect(toastSuccess(page).last()).toBeVisible();
    await expect(list.tagRows()).toHaveCount(1);
    const tagId = (await list.tagRows().first().getAttribute("data-tag-id"))!;
    await list.tab("contacts").click();
    await list.openContact(keen.id);
    await list.contactTag(tagId).click();
    await expect(list.contactTag(tagId)).toHaveAttribute("data-state", "checked");
    await list.contactDialog().getByTestId("mailing-contact-name").fill("Keen Contact Edited");
    await list.contactDialog().getByTestId("mailing-contact-save").click();
    await expect(toastSuccess(page).last()).toBeVisible();
    await list.contactDialog().getByTestId("mailing-contact-close").click();
    await expect(list.contactDialog()).toBeHidden();
    await expect(list.row(keen.id).getByTestId("mailing-contact-row-tag")).toHaveText("Keen helpers");
    const edited = await adminClient().from("subscribers").select("full_name").eq("id", keen.id).single();
    expect(edited.data?.full_name).toBe("Keen Contact Edited");

    // Filter by the tag and save it as a segment.
    await list.filterToggle().click();
    await list.filterTag("any", tagId).click();
    await list.expectTotal(1);
    await expect(list.row(keen.id)).toBeVisible();
    await list.saveSegmentButton().click();
    await list.segmentDialog().getByTestId("mailing-segment-name").fill("Keen people");
    await list.segmentDialog().getByTestId("mailing-segment-save").click();
    await expect(list.segmentDialog()).toBeHidden();

    // The export holds the filtered contacts only (UTF-8 with a BOM).
    const [download] = await Promise.all([page.waitForEvent("download"), list.exportButton().click()]);
    const csv = await readFile((await download.path())!, "utf8");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain(keen.email);
    expect(csv).toContain("Keen helpers");
    expect(csv).not.toContain(quiet.email);

    await list.tab("segments").click();
    await expect(list.segmentRows()).toHaveCount(1);
    await expect(list.segmentRows().first().getByTestId("mailing-segment-count")).toHaveAttribute("data-count", "1");

    // Remove the other contact from the branch's list.
    await list.tab("contacts").click();
    await list.filterClear().click();
    await list.expectTotal(2);
    await list.openContact(quiet.id);
    await list.contactDialog().getByTestId("mailing-contact-remove").click();
    await list.contactDialog().getByTestId("mailing-contact-remove-confirm").click();
    await expect(list.contactDialog()).toBeHidden();
    await list.expectTotal(1);
    const branches = await adminClient().from("subscriber_branches").select("branch_id").eq("subscriber_id", quiet.id);
    expect(branches.data).toEqual([]);
  });

  test("a Branch Manager announces to a segment: preview, a test to themselves, then the send log with progress", async ({ freshUser, freshBranch, freshEvent, pageAs }) => {
    test.setTimeout(120_000);
    const branch = await freshBranch("announce");
    const manager = await freshUser({ role: "branch_manager", branch });
    const event = await freshEvent(manager, { label: "segment announce", status: "published", startInMinutes: IN_FOUR_DAYS, audience: "public" });
    const web = await contact(branch, "web", "landing");
    await contact(branch, "reg", "event_registration");
    const saved = await rpcAs<{ id: string }>(manager.email, "save_mailing_segment", { p_id: null, p_name: "Website sign-ups", p_filter: { sources: ["landing"] } });
    expect(saved.error).toBeNull();

    const page = await pageAs(manager);
    const detail = new EventPage(page);
    await detail.goto(event.id);
    await detail.announceButton().click();
    const dialog = page.getByTestId("announce-dialog");
    await expect(dialog).toBeVisible();
    // The whole list first, then the segment.
    await expect(dialog.getByTestId("announce-count")).toHaveAttribute("data-count", "2", { timeout: APP_LOAD_TIMEOUT });
    await dialog.getByTestId("announce-segment").click();
    await page.getByTestId(`announce-segment-option-${saved.data.id}`).click();
    await expect(dialog.getByTestId("announce-count")).toHaveAttribute("data-count", "1");
    await expect(dialog.getByTestId("announce-days")).toHaveAttribute("data-days", "1");
    await expect(dialog.getByTestId("announce-late-warning")).toHaveCount(0);

    // A test goes to the manager only, marked [Test].
    await dialog.getByTestId("announce-test").click();
    await expect(toastSuccess(page).last()).toBeVisible();
    const testEmail = await waitForEmail({ template: "event_announcement_test", userId: manager.id });
    expect(testEmail.captured.subject.startsWith("[Test] ")).toBe(true);
    expect(testEmail.captured.to.toLowerCase()).toBe(manager.email.toLowerCase());

    await dialog.getByTestId("announce-confirm").click();
    await expect(toastSuccess(page).last()).toBeVisible();
    const sent = await waitForEmail({ template: "event_announcement", eventId: event.id, subscriberId: web.id });
    expect(sent.status).toBe("sent");
    const { data: rows } = await adminClient().from("event_announcements").select("target, segment_name, recipients, sent").eq("event_id", event.id);
    expect(rows).toEqual([{ target: "segment", segment_name: "Website sign-ups", recipients: 1, sent: 1 }]);

    // The send log shows the segment and its progress.
    await detail.announceButton().click();
    const item = page.getByTestId("announce-history-item");
    await expect(item).toHaveCount(1);
    await expect(item).toHaveAttribute("data-target", "segment");
    await expect(item).toHaveAttribute("data-sent", "1");
    await expect(item).toHaveAttribute("data-waiting", "0");
    // The whole list again: one contact is new, the other already got this event's announcement.
    const again = page.getByTestId("announce-dialog");
    await expect(again.getByTestId("announce-count")).toHaveAttribute("data-count", "1");
    await expect(again.getByTestId("announce-already")).toHaveAttribute("data-count", "1");
  });

  test("a Regional Director sees the number of contacts per branch of their region", async ({ freshBranch, pageAs }) => {
    const branch = await freshBranch("counts");
    await contact(branch, "c1");
    await contact(branch, "c2");
    await contact(branch, "c3");
    const page = await pageAs("director");
    const list = new MailingListPage(page);
    await list.goto();
    await expect(list.countRow(branch).getByTestId("mailing-count-value")).toHaveAttribute("data-count", "3");
    // Numbers only: no contacts, segments or tags.
    await expect(list.rows()).toHaveCount(0);
    await expect(list.tab("contacts")).toHaveCount(0);
  });

  test("a member ticks 'Keep me informed' when registering; the Profile switch is the subscription", async ({ freshUser, freshBranch, freshEvent, pageAs }) => {
    test.setTimeout(90_000);
    const branch = await freshBranch("keep");
    const manager = await freshUser({ role: "branch_manager", branch });
    const volunteer = await freshUser({ branch });
    emails.push(volunteer.email.toLowerCase());
    const event = await freshEvent(manager, { label: "keep informed", status: "published", startInMinutes: IN_FOUR_DAYS, audience: "public" });
    const page = await pageAs(volunteer);
    const detail = new EventPage(page);
    await detail.goto(event.id);
    await page.getByTestId("event-keep-informed").click();
    await detail.registerButton().click();
    await expect(detail.registrationStatus()).toHaveAttribute("data-status", "registered");
    await expect.poll(async () => {
      const { data } = await adminClient()
        .from("subscribers")
        .select("source, confirmed_at, unsubscribed_at, subscriber_branches(branch_id)")
        .eq("email", volunteer.email.toLowerCase())
        .maybeSingle();
      return data;
    }).toMatchObject({ source: "member_registration", unsubscribed_at: null, subscriber_branches: [{ branch_id: branch }] });
    // Subscribed: the tick is no longer offered.
    await page.reload();
    await expect(detail.registrationStatus()).toBeVisible();
    await expect(page.getByTestId("event-keep-informed")).toHaveCount(0);

    // The Profile switch shows it, and turning it off unsubscribes.
    await page.goto("/profile");
    const consent = page.getByTestId("profile-updates-consent");
    await expect(consent).toHaveAttribute("data-state", "checked", { timeout: APP_LOAD_TIMEOUT });
    await consent.click();
    await expect(toastSuccess(page).last()).toBeVisible();
    const after = await adminClient().from("subscribers").select("unsubscribed_at").eq("email", volunteer.email.toLowerCase()).single();
    expect(after.data?.unsubscribed_at).not.toBeNull();
  });
});
