// Contact us in the UI (20261227090100_contact_messages.sql; in Messages since 20261228090000_messages.sql): a follower
// writes to the branch they follow from the menu and the thread opens in Messages; the branch's manager finds it in
// Messages (labelled Contact us; notice and email), answers and marks it resolved; the follower reads the answer
// (an older /requests?message= link opens it in Messages) and replies, which reopens it; the daily limit of 5. Every
// message is in a temporary branch (deleted with it) and every check looks at this test's own ids only.
import type { Page } from "@playwright/test";
import { test, expect, runId } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { workRpc } from "../../api/work";
import { triggerScheduledRun, waitForEmail } from "../../api/outbox";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { FOLLOWER_MOBILE_PRIMARY, Sidebar } from "../../pages/components/Sidebar";

const subject = (label: string) => `E2E ${runId} contact ${Date.now().toString(36)} ${label}`;
const notices = async (userId: string, kind: string, messageId: string) => {
  const { data } = await adminClient()
    .from("notifications")
    .select("payload")
    .eq("user_id", userId)
    .eq("kind", kind)
    .eq("entity_id", messageId);
  return data ?? [];
};
async function openThread(page: Page, path: string, messageId: string) {
  await page.goto(path);
  const thread = page.getByTestId("messages-conversation");
  await expect(thread).toHaveAttribute("data-conversation-id", messageId, { timeout: APP_LOAD_TIMEOUT });
  return thread;
}

test.describe("Contact us", () => {
  test("a follower writes to their branch; the manager answers in Messages and resolves it; the follower's reply reopens it", { tag: "@smoke" }, async ({ freshUser, freshBranch, pageAs, isMobile }) => {
    const branch = await freshBranch("contact");
    const manager = await freshUser({ role: "branch_manager", branch });
    const follower = await freshUser({ role: "follower", branch });
    const title = subject("hall");

    // From the menu (phones: first under More): one followed branch is chosen already.
    const page = await pageAs(follower);
    await page.goto("/dashboard");
    await new Sidebar(page, !!isMobile, FOLLOWER_MOBILE_PRIMARY).go("contact");
    const form = page.getByTestId("contact-form");
    await expect(form).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(form.getByTestId("contact-form-branch")).toHaveValue(branch);
    await expect(form.getByTestId("contact-form-privacy")).toBeVisible();
    // Subject and message are required.
    await form.getByTestId("contact-form-submit").click();
    await expect(form.getByTestId("contact-form-subject-error")).toBeVisible();
    await expect(form.getByTestId("contact-form-body-error")).toBeVisible();
    await form.getByTestId("contact-form-subject").fill(title);
    await form.getByTestId("contact-form-body").fill("Could we use the hall on Saturday?\nThank you.");
    await form.getByTestId("contact-form-submit").click();
    await expect(page.getByTestId("toast-success")).toBeVisible();
    // The thread opens in Messages, with the branch team as the other side.
    await expect(page).toHaveURL(/\/messages\/[0-9a-f-]{36}$/, { timeout: APP_LOAD_TIMEOUT });
    const id = new URL(page.url()).pathname.split("/").pop()!;
    const thread = page.getByTestId("messages-conversation");
    await expect(thread).toHaveAttribute("data-conversation-id", id, { timeout: APP_LOAD_TIMEOUT });
    await expect(thread).toHaveAttribute("data-kind", "contact");
    await expect(thread.getByTestId("messages-item")).toHaveCount(1);
    await expect(thread.getByTestId("contact-message-status")).toHaveAttribute("data-waiting-on", "team");
    await expect(thread.getByTestId("contact-resolve")).toHaveCount(0);
    await thread.getByTestId("messages-back").click();
    const ownRow = page.locator(`[data-testid="messages-row"][data-conversation-id="${id}"]`);
    await expect(ownRow).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(ownRow.getByTestId("messages-row-contact-label")).toBeVisible();

    // The manager is told in the app and by email (subject and branch only, never the message itself).
    await expect.poll(() => notices(manager.id, "contact_message_received", id).then((n) => n.length)).toBe(1);
    await triggerScheduledRun();
    const received = await waitForEmail({ template: "notice", userId: manager.id, timeoutMs: 30000 });
    expect(received.captured.subject).toContain(title);
    expect(received.captured.text).not.toContain("Saturday");
    expect(received.captured.text).toContain(`/requests?tab=review&message=${id}`);

    // The manager finds it in Messages (counted on the Messages icon, not the bell), sees who wrote, answers and
    // marks it resolved.
    const asManager = await pageAs(manager);
    await asManager.goto("/messages");
    await expect(asManager.getByTestId("header-messages-badge").first()).toBeAttached({ timeout: APP_LOAD_TIMEOUT });
    const row = asManager.locator(`[data-testid="messages-row"][data-conversation-id="${id}"]`);
    await expect(row).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(row).toHaveAttribute("data-unread", "true");
    await expect(row.getByTestId("messages-row-contact-label")).toBeVisible();
    await row.click();
    const managerThread = asManager.getByTestId("messages-conversation");
    await expect(managerThread).toHaveAttribute("data-conversation-id", id, { timeout: APP_LOAD_TIMEOUT });
    await expect(managerThread.getByTestId("contact-thread-sender-email")).toHaveText(follower.email);
    await managerThread.getByTestId("messages-composer-input").fill("Yes, from 10:00. See you there.");
    await managerThread.getByTestId("messages-composer-send").click();
    await expect(managerThread.getByTestId("messages-item")).toHaveCount(2);
    await managerThread.getByTestId("contact-resolve").click();
    await expect(managerThread.getByTestId("contact-message-status")).toHaveAttribute("data-status", "resolved");
    await expect(managerThread.getByTestId("contact-reopen")).toBeVisible();

    // The follower is told in the app and by email; the email's older Requests link opens the thread in Messages.
    // They read the answer and reply: the message is open again.
    await expect.poll(() => notices(follower.id, "contact_message_reply", id).then((n) => n.length)).toBe(1);
    await triggerScheduledRun();
    const reply = await waitForEmail({ template: "notice", userId: follower.id, timeoutMs: 30000 });
    expect(reply.captured.text).toContain(`/requests?message=${id}`);
    const followerThread = await openThread(page, `/requests?message=${id}`, id);
    await expect(page).toHaveURL(new RegExp(`/messages/${id}$`));
    await expect(followerThread.getByTestId("messages-item")).toHaveCount(2);
    await expect(followerThread.locator('[data-testid="messages-item"][data-from-team="true"]')).toHaveCount(1);
    await expect(followerThread.getByTestId("contact-message-status")).toHaveAttribute("data-status", "resolved");
    await followerThread.getByTestId("messages-composer-input").fill("Thank you!");
    await followerThread.getByTestId("messages-composer-send").click();
    await expect(followerThread.getByTestId("messages-item")).toHaveCount(3);
    await expect(followerThread.getByTestId("contact-message-status")).toHaveAttribute("data-status", "open");
    await expect.poll(() => notices(manager.id, "contact_message_received", id).then((n) => n.length)).toBe(2);
  });

  test("at most 5 messages a day: the sixth is refused with a clear message", async ({ freshUser, freshBranch, pageAs }) => {
    const branch = await freshBranch("contact-limit");
    await freshUser({ role: "branch_manager", branch });
    const follower = await freshUser({ role: "follower", branch });
    for (let i = 1; i <= 5; i++) {
      const { error } = await workRpc(follower, "submit_contact_message", {
        p: { branch_id: branch, subject: subject(`limit ${i}`), body: "Hello" },
      });
      expect(error, `message ${i}`).toBeNull();
    }
    const page = await pageAs(follower);
    await page.goto("/contact");
    const form = page.getByTestId("contact-form");
    await expect(form).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await form.getByTestId("contact-form-subject").fill(subject("limit 6"));
    await form.getByTestId("contact-form-body").fill("Hello again");
    await form.getByTestId("contact-form-submit").click();
    await expect(page.getByTestId("toast-error")).toBeVisible();
    await expect(page).toHaveURL(/\/contact$/);
    const { count } = await adminClient()
      .from("contact_messages")
      .select("id", { count: "exact", head: true })
      .eq("sender_id", follower.id);
    expect(count).toBe(5);
  });
});
