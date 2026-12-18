// Private meetings and guests from outside (20270115090000, docs/meetings.md): "Who is it for?" is no longer required
// (branch meetings start on All volunteers), invitees are optional, "Only me (private)" keeps a meeting to its creator
// and invitees (not managers or trustees), and guests (name, organisation, email) are listed on the meeting; an
// invitation email with a calendar file goes only to guests whose box was ticked, "Updated" only after a date, time
// or place change, "Cancelled" when the meeting is cancelled or deleted. The database rules are in
// src/test/meetings-private-guests-db.test.ts; these check the screens and the emails.
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { test, expect, runId, type TestUser } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { MEETING_TITLE_PREFIX, createMeetingAs, inDays } from "../../api/work";
import { capturedEmails, waitForEmail } from "../../api/outbox";
import { emailDomain } from "../../setup/env";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { pickOption } from "../../pages/components/select";

let n = 0;
const title = (label: string) => `${MEETING_TITLE_PREFIX}${runId} guests-${Date.now().toString(36)}-${++n} ${label}`;
const guestEmail = (label: string) => `e2e-guest-${runId}-meet-${label}-${randomUUID().slice(0, 8)}@${emailDomain()}`;
const londonDay = (days = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(Date.now() + days * 86400000));
const meetingCard = (page: Page, id: string) => page.locator(`[data-testid="meeting-card"][data-meeting-id="${id}"]`);
const guestRow = (page: Page, name: string) =>
  page.getByTestId("meeting-form").locator(`[data-testid="meeting-form-guests-row"][data-guest-name="${name}"]`);

async function openMeetings(page: Page) {
  await page.goto("/meetings");
  await expect(page.getByTestId("meetings-timeline").or(page.getByTestId("meetings-empty"))).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
}
async function openMeeting(page: Page, id: string) {
  await page.goto(`/meetings/${id}`);
  await expect(page.getByTestId("meeting-detail")).toHaveAttribute("data-meeting-id", id, { timeout: APP_LOAD_TIMEOUT });
}
async function newMeeting(page: Page, name: string, days: number) {
  await openMeetings(page);
  await page.getByTestId("meetings-new").click();
  const form = page.getByTestId("meeting-form");
  await form.getByTestId("meeting-form-title").fill(name);
  await form.getByTestId("meeting-form-start-date").fill(londonDay(days));
  await pickOption(page, "meeting-form-start-time", "meeting-form-start-time-option", "18:00");
  await form.getByTestId("meeting-form-location").fill("E2E Hall");
  return form;
}
async function saved(page: Page) {
  await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}$/, { timeout: APP_LOAD_TIMEOUT });
  const id = new URL(page.url()).pathname.split("/").pop()!;
  await expect(page.getByTestId("meeting-detail")).toHaveAttribute("data-meeting-id", id, { timeout: APP_LOAD_TIMEOUT });
  return id;
}
/** Types a guest and presses Enter in the field given (Enter adds the row). */
async function addGuest(page: Page, guest: { name: string; organisation?: string; email?: string }, enterIn: "name" | "organisation" | "email") {
  const form = page.getByTestId("meeting-form");
  await form.getByTestId("meeting-form-guests-name").fill(guest.name);
  if (guest.organisation) await form.getByTestId("meeting-form-guests-organisation").fill(guest.organisation);
  if (guest.email) await form.getByTestId("meeting-form-guests-email").fill(guest.email);
  await form.getByTestId(`meeting-form-guests-${enterIn}`).press("Enter");
  await expect(guestRow(page, guest.name)).toBeVisible();
  await expect(form.getByTestId("meeting-form-guests-name")).toHaveValue("");
}
type Fresh = (o: { role: TestUser["role"]; branch: string }) => Promise<TestUser>;
async function branchPeople(freshBranch: (label: string) => Promise<string>, freshUser: Fresh, label: string) {
  const branch = await freshBranch(label);
  const manager = await freshUser({ role: "branch_manager", branch });
  const volunteer = await freshUser({ role: "volunteer", branch });
  const colleague = await freshUser({ role: "volunteer", branch });
  return { branch, manager, volunteer, colleague };
}

test.describe("Meetings: no required audience, private meetings and guests", () => {
  test("a volunteer saves a meeting without choosing an audience or inviting anyone; guests are added with Enter, invited only when ticked, told about a time change", async ({ freshUser, freshBranch, pageAs }) => {
    test.setTimeout(120_000);
    const { manager, volunteer, colleague } = await branchPeople(freshBranch, freshUser, "guests-open");
    const name = title("open");
    const invited = guestEmail("ada");
    const notInvited = guestEmail("bo");

    const page = await pageAs(volunteer);
    const form = await newMeeting(page, name, 6);
    await expect(form.getByTestId("meeting-form-audience")).toHaveAttribute("data-value", "all");
    // All volunteers: no picker; the branch is included (20270118090000).
    await expect(form.getByTestId("meeting-form-invitees-toggle")).toHaveCount(0);
    await expect(form.getByTestId("meeting-form-reach")).toHaveAttribute("data-audience", "all", { timeout: APP_LOAD_TIMEOUT });

    // Enter in any guest field adds the row; a row can be removed; an email is checked before it is added.
    await form.getByTestId("meeting-form-guests-name").fill("E2E Typo");
    await form.getByTestId("meeting-form-guests-email").fill("not-an-email");
    await form.getByTestId("meeting-form-guests-email").press("Enter");
    await expect(form.getByTestId("meeting-form-guests-error")).toBeVisible();
    await expect(form.getByTestId("meeting-form-guests-row")).toHaveCount(0);
    await form.getByTestId("meeting-form-guests-email").fill("");
    await form.getByTestId("meeting-form-guests-name").press("Enter");
    await expect(guestRow(page, "E2E Typo")).toBeVisible();
    await guestRow(page, "E2E Typo").getByTestId("meeting-form-guests-row-remove").click();
    await expect(form.getByTestId("meeting-form-guests-row")).toHaveCount(0);

    await addGuest(page, { name: "Ada Guest", organisation: "E2E Partners", email: invited }, "email");
    await addGuest(page, { name: "Bo Guest", email: notInvited }, "organisation");
    await addGuest(page, { name: "Cy Guest" }, "name");
    // The invitation box is off by default and only offered with an email.
    await expect(guestRow(page, "Ada Guest").getByTestId("meeting-form-guests-row-invite")).not.toBeChecked();
    await expect(guestRow(page, "Cy Guest").getByTestId("meeting-form-guests-row-invite")).toHaveCount(0);
    await guestRow(page, "Ada Guest").getByTestId("meeting-form-guests-row-invite").check();
    await form.getByTestId("meeting-form-submit").click();
    const id = await saved(page);

    const db = adminClient();
    const row = await db.from("meetings").select("audience").eq("id", id).single();
    expect(row.data?.audience).toBe("all");
    const guests = await db.from("meeting_guests").select("name, organisation, email, invited_at").eq("meeting_id", id).order("name");
    expect(guests.data?.map((g) => [g.name, g.organisation, g.email, !!g.invited_at])).toEqual([
      ["Ada Guest", "E2E Partners", invited, true],
      ["Bo Guest", null, notInvited, false],
      ["Cy Guest", null, null, false],
    ]);

    // Only the ticked guest gets the invitation, with a calendar file.
    const invite = await waitForEmail({ template: "meeting_guest_invite", to: invited });
    expect(invite.captured.subject).toContain(name);
    expect(invite.captured.text).toContain("E2E Hall");
    expect(invite.captured.attachments.map((a) => a.name)).toEqual(["invite.ics"]);
    expect(invite.captured.attachments[0].content).toContain("METHOD:REQUEST");
    expect(await capturedEmails({ template: "meeting_guest_invite", to: notInvited })).toHaveLength(0);

    // The meeting page lists the guests with a Guest badge; the creator sees the emails.
    await page.getByTestId("meeting-invitees-toggle").click();
    await expect(page.getByTestId("meeting-guest")).toHaveCount(3);
    await expect(page.getByTestId("meeting-guest-badge")).toHaveCount(3);
    await expect(page.getByTestId("meeting-guest-email")).toHaveCount(2);
    await expect(page.getByTestId("meeting-invitees-empty")).toHaveCount(0);

    // An invitee sees the guests but not their emails (only the meeting's editors do); the manager can open it too.
    const added = await db.from("meeting_invitees").insert({ meeting_id: id, user_id: colleague.id });
    expect(added.error).toBeNull();
    const asColleague = await pageAs(colleague);
    await openMeeting(asColleague, id);
    await asColleague.getByTestId("meeting-invitees-toggle").click();
    await expect(asColleague.getByTestId("meeting-guest")).toHaveCount(3);
    await expect(asColleague.getByTestId("meeting-guest-email")).toHaveCount(0);
    await expect(asColleague.getByTestId("meeting-edit")).toHaveCount(0);
    const asManager = await pageAs(manager);
    await openMeeting(asManager, id);

    // A place change sends "Updated" to the invited guest only (the one not ticked still gets nothing).
    const since = new Date().toISOString();
    await page.getByTestId("meeting-edit").click();
    await expect(guestRow(page, "Ada Guest").getByTestId("meeting-form-guests-row-invited")).toBeVisible();
    await form.getByTestId("meeting-form-location").fill("E2E Second Hall");
    await form.getByTestId("meeting-form-submit").click();
    await expect(page.getByTestId("toast-success")).toBeVisible();
    const updated = await waitForEmail({ template: "meeting_guest_invite", to: invited, since, exclude: [invite.id] });
    expect(updated.captured.subject).toMatch(/^Updated:/);
    expect(updated.captured.text).toContain("E2E Second Hall");
    expect(await capturedEmails({ template: "meeting_guest_invite", to: notInvited })).toHaveLength(0);
  });

  test("Only me (private): managers, trustees and colleagues see neither the card nor the page; deleting warns it cannot be restored and tells invited guests", async ({ freshUser, freshBranch, pageAs }) => {
    test.setTimeout(120_000);
    const { branch, manager, volunteer, colleague } = await branchPeople(freshBranch, freshUser, "guests-private");
    const trustee = await freshUser({ role: "trustee", branch });
    const name = title("private");
    const email = guestEmail("pia");

    const page = await pageAs(volunteer);
    const form = await newMeeting(page, name, 8);
    await form.getByTestId("meeting-form-audience-private").check();
    await expect(form.getByTestId("meeting-form-audience")).toHaveAttribute("data-value", "private");
    await addGuest(page, { name: "Pia Guest", email }, "email");
    await guestRow(page, "Pia Guest").getByTestId("meeting-form-guests-row-invite").check();
    await form.getByTestId("meeting-form-submit").click();
    const id = await saved(page);
    await expect(page.getByTestId("meeting-private")).toBeVisible();
    expect((await adminClient().from("meetings").select("audience").eq("id", id).single()).data?.audience).toBe("private");
    await waitForEmail({ template: "meeting_guest_invite", to: email });

    await openMeetings(page);
    await expect(meetingCard(page, id).getByTestId("meeting-card-private")).toBeVisible();

    for (const who of [manager, trustee, colleague]) {
      const other = await pageAs(who);
      await openMeetings(other);
      await expect(meetingCard(other, id)).toHaveCount(0);
      await other.goto(`/meetings/${id}`);
      await expect(other.getByTestId("meeting-not-found")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    }

    // The volunteer has no Recycle Bin: the confirmation says it cannot be restored.
    await openMeeting(page, id);
    await page.getByTestId("meeting-delete").click();
    const dialog = page.getByTestId("meeting-confirm-dialog");
    await expect(dialog.getByTestId("meeting-delete-private-note")).toBeVisible();
    await dialog.getByTestId("meeting-delete-confirm").click();
    await expect(page).toHaveURL(/\/meetings$/, { timeout: APP_LOAD_TIMEOUT });
    const cancelled = await waitForEmail({ template: "meeting_guest_cancelled", to: email });
    expect(cancelled.captured.subject).toMatch(/^Cancelled:/);
    expect(cancelled.captured.attachments.map((a) => a.name)).toEqual(["cancelled.ics"]);
    expect(cancelled.captured.attachments[0].content).toContain("METHOD:CANCEL");
  });

  test("a manager editing a meeting saved before the audience choice sees Core team only; a new manager meeting needs no invitees", async ({ freshUser, freshBranch, pageAs }) => {
    const { branch, manager } = await branchPeople(freshBranch, freshUser, "guests-legacy");
    const legacy = await createMeetingAs(manager, { scope: "branch", branch_id: branch, title: title("legacy"), starts_at: inDays(4), ends_at: inDays(4, 1) });
    const cleared = await adminClient().from("meetings").update({ audience: null }).eq("id", legacy);
    expect(cleared.error).toBeNull();

    const page = await pageAs(manager);
    await openMeeting(page, legacy);
    await expect(page.getByTestId("meeting-core")).toBeVisible();
    await page.getByTestId("meeting-edit").click();
    await expect(page.getByTestId("meeting-form").getByTestId("meeting-form-audience")).toHaveAttribute("data-value", "core");

    const form = await newMeeting(page, title("manager no invitees"), 9);
    await expect(form.getByTestId("meeting-form-audience")).toHaveAttribute("data-value", "all");
    await form.getByTestId("meeting-form-submit").click();
    const id = await saved(page);
    const invited = await adminClient().from("meeting_invitees").select("user_id").eq("meeting_id", id);
    expect(invited.data).toEqual([]);
  });
});
