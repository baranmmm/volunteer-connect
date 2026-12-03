// Messages in the UI (20261228090000_messages.sql, docs/messages.md): a volunteer writes to another from New message;
// the other sees the Messages icon count (never on the bell), reads and replies; groups (Add people, Leave), deleting a
// message and Delete for me; Block and Report (the reported message reaches the branch's manager under Requests, who
// cannot open the conversation); followers have no New message. Everyone is in a temporary branch (deleted with it)
// and every check looks at this test's own ids only.
import type { Page } from "@playwright/test";
import { test, expect, runId } from "../../fixtures/roles";
import { workRpc } from "../../api/work";
import { APP_LOAD_TIMEOUT } from "../../pages/app";

const text = (label: string) => `E2E ${runId} ${Date.now().toString(36)} ${label}`;
const row = (page: Page, id: string) =>
  page.locator(`[data-testid="messages-row"][data-conversation-id="${id}"]`);
async function openConversation(page: Page, id: string) {
  await page.goto(`/messages/${id}`);
  const view = page.getByTestId("messages-conversation");
  await expect(view).toHaveAttribute("data-conversation-id", id, { timeout: APP_LOAD_TIMEOUT });
  return view;
}
async function start(page: Page, people: string[], body: string) {
  await page.goto("/messages");
  await page.getByTestId("messages-new").click();
  const dialog = page.getByTestId("messages-new-dialog");
  for (const id of people) await dialog.locator(`[data-testid="messages-person"][data-user-id="${id}"]`).click();
  await dialog.getByTestId("messages-new-body-input").fill(body);
  await dialog.getByTestId("messages-new-send").click();
  await expect(page).toHaveURL(/\/messages\/[0-9a-f-]{36}$/, { timeout: APP_LOAD_TIMEOUT });
  return new URL(page.url()).pathname.split("/").pop()!;
}

test.describe("Messages", () => {
  test("a volunteer writes to another; the other is told on the Messages icon (not the bell), reads and replies", { tag: "@smoke" }, async ({ freshUser, freshBranch, pageAs }) => {
    const branch = await freshBranch("messages");
    const ana = await freshUser({ role: "volunteer", branch });
    const ben = await freshUser({ role: "volunteer", branch });
    const first = text("first");

    const page = await pageAs(ana);
    await page.goto("/messages");
    await expect(page.getByTestId("messages-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await page.getByTestId("messages-new").click();
    const dialog = page.getByTestId("messages-new-dialog");
    // The picker lists people of the branch by name and role; a search narrows it.
    await dialog.getByTestId("messages-people-search").fill(ben.fullName);
    await expect(dialog.locator(`[data-testid="messages-person"][data-user-id="${ben.id}"]`)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    // The message is required.
    await dialog.locator(`[data-testid="messages-person"][data-user-id="${ben.id}"]`).click();
    await dialog.getByTestId("messages-new-send").click();
    await expect(dialog.getByTestId("messages-new-body-error")).toBeVisible();
    await dialog.getByTestId("messages-new-body-input").fill(first);
    await dialog.getByTestId("messages-new-send").click();
    await expect(page).toHaveURL(/\/messages\/[0-9a-f-]{36}$/, { timeout: APP_LOAD_TIMEOUT });
    const id = new URL(page.url()).pathname.split("/").pop()!;
    const view = page.getByTestId("messages-conversation");
    await expect(view.getByTestId("messages-item")).toHaveCount(1);
    await expect(view.locator('[data-testid="messages-item"][data-mine="true"]')).toContainText(first);

    // Ben: the Messages icon counts it; the bell does not; the row is unread until opened.
    const asBen = await pageAs(ben);
    await asBen.goto("/messages");
    await expect(asBen.locator('[data-testid="header-messages-badge"]:visible')).toHaveAttribute("data-count", "1", { timeout: APP_LOAD_TIMEOUT });
    await expect(asBen.locator('[data-testid="header-notifications-badge"]:visible')).toHaveCount(0);
    await expect(row(asBen, id)).toHaveAttribute("data-unread", "true", { timeout: APP_LOAD_TIMEOUT });
    await expect(row(asBen, id).getByTestId("messages-row-preview")).toHaveText(first);
    await row(asBen, id).click();
    const benView = asBen.getByTestId("messages-conversation");
    await expect(benView).toHaveAttribute("data-conversation-id", id, { timeout: APP_LOAD_TIMEOUT });
    await expect(benView.getByTestId("messages-item-sender")).toHaveText(ana.fullName);
    await expect(asBen.locator('[data-testid="header-messages-badge"]:visible')).toHaveCount(0);
    const answer = text("answer");
    await benView.getByTestId("messages-composer-input").fill(answer);
    await benView.getByTestId("messages-composer-send").click();
    await expect(benView.getByTestId("messages-item")).toHaveCount(2);

    // Ana sees the answer; search finds the conversation by text and by name.
    await page.goto("/messages");
    await expect(row(page, id)).toHaveAttribute("data-unread", "true", { timeout: APP_LOAD_TIMEOUT });
    await page.getByTestId("messages-search").fill(answer);
    await expect(row(page, id)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await page.getByTestId("messages-search").fill(`${runId} nothing like this`);
    await expect(page.getByTestId("messages-empty")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await page.getByTestId("messages-search").fill(ben.fullName);
    await expect(row(page, id)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  });

  test("groups: the creator adds people; a member leaves; a deleted message shows as deleted; Delete hides it for me only", async ({ freshUser, freshBranch, pageAs }) => {
    const branch = await freshBranch("messages-group");
    const ana = await freshUser({ role: "volunteer", branch });
    const ben = await freshUser({ role: "volunteer", branch });
    const cem = await freshUser({ role: "trustee", branch });
    const page = await pageAs(ana);
    const id = await start(page, [ben.id], text("group start"));
    // A one-to-one conversation has no Add people; a group does.
    await expect(page.getByTestId("messages-add-people")).toHaveCount(0);
    const { data: group } = await workRpc(ana, "start_conversation", { p: { user_ids: [ben.id], body: "unused" } });
    expect(group).toBe(id); // writing to the same person continues the conversation
    const groupId = await start(page, [ben.id, cem.id], text("team"));
    const view = page.getByTestId("messages-conversation");
    await expect(view.getByTestId("messages-conversation-members")).toContainText(cem.fullName);

    // Ben leaves; Ana adds him again.
    const asBen = await pageAs(ben);
    const benView = await openConversation(asBen, groupId);
    await expect(benView.getByTestId("messages-add-people")).toHaveCount(0);
    await benView.getByTestId("messages-leave").click();
    await asBen.getByTestId("messages-leave-confirm").click();
    await expect(asBen).toHaveURL(/\/messages$/, { timeout: APP_LOAD_TIMEOUT });
    await expect(row(asBen, groupId)).toHaveCount(0);
    await page.reload();
    await expect(view.getByTestId("messages-conversation-members")).not.toContainText(ben.fullName, { timeout: APP_LOAD_TIMEOUT });
    await view.getByTestId("messages-add-people").click();
    const add = page.getByTestId("messages-add-dialog");
    await add.locator(`[data-testid="messages-person"][data-user-id="${ben.id}"]`).click();
    await add.getByTestId("messages-add-save").click();
    await expect(page.getByTestId("toast-success").first()).toBeVisible();
    await openConversation(asBen, groupId);

    // Ana deletes her own message: everyone sees "Message deleted".
    const own = view.locator('[data-testid="messages-item"][data-mine="true"]').first();
    await own.getByTestId("messages-item-delete").click();
    await page.getByTestId("messages-item-delete-confirm").click();
    await expect(view.locator('[data-testid="messages-item"][data-deleted="true"]')).toHaveCount(1, { timeout: APP_LOAD_TIMEOUT });
    await asBen.reload();
    await expect(asBen.locator('[data-testid="messages-item"][data-deleted="true"]')).toHaveCount(1, { timeout: APP_LOAD_TIMEOUT });

    // Cem deletes the conversation: gone for him, still there for Ana.
    const asCem = await pageAs(cem);
    const cemView = await openConversation(asCem, groupId);
    await cemView.getByTestId("messages-delete-conversation").click();
    await asCem.getByTestId("messages-delete-confirm").click();
    await expect(asCem).toHaveURL(/\/messages$/, { timeout: APP_LOAD_TIMEOUT });
    await expect(row(asCem, groupId)).toHaveCount(0);
    await page.goto("/messages");
    await expect(row(page, groupId)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  });

  test("block and report: the reported message reaches the branch manager under Requests, who cannot open the conversation", async ({ freshUser, freshBranch, pageAs }) => {
    const branch = await freshBranch("messages-report");
    const manager = await freshUser({ role: "branch_manager", branch });
    const ana = await freshUser({ role: "volunteer", branch });
    const ben = await freshUser({ role: "volunteer", branch });
    const rude = text("rude");
    const { data: id, error } = await workRpc(ana, "start_conversation", { p: { user_ids: [ben.id], body: rude } });
    expect(error).toBeNull();

    // Ben reports it with a note.
    const asBen = await pageAs(ben);
    const view = await openConversation(asBen, id as string);
    await view.locator('[data-testid="messages-item"][data-mine="false"]').getByTestId("messages-item-report").click();
    const dialog = asBen.getByTestId("messages-report-dialog");
    await dialog.getByTestId("messages-report-submit").click();
    await expect(dialog.getByTestId("messages-report-note-error")).toBeVisible();
    await dialog.getByTestId("messages-report-note").fill("Please look at this");
    await dialog.getByTestId("messages-report-submit").click();
    await expect(asBen.getByTestId("toast-success")).toBeVisible();

    // The manager sees only that message and the note under Requests > To review, and resolves it.
    const asManager = await pageAs(manager);
    await asManager.goto("/requests?tab=review");
    const report = asManager.getByTestId("message-report-row").filter({ hasText: rude });
    await expect(report).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(report.getByTestId("message-report-body")).toHaveText(rude);
    await expect(report.getByTestId("message-report-note")).toHaveText("Please look at this");
    await report.getByTestId("message-report-resolve").click();
    await expect(report).toHaveCount(0, { timeout: APP_LOAD_TIMEOUT });
    await asManager.goto(`/messages/${id}`);
    await expect(asManager.getByTestId("messages-not-found")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });

    // Ben blocks Ana: her new messages no longer reach him, and she cannot start a new conversation with him.
    await view.getByTestId("messages-block").click();
    await asBen.getByTestId("messages-block-confirm").click();
    await expect(view.getByTestId("messages-block")).toHaveAttribute("data-blocked", "true", { timeout: APP_LOAD_TIMEOUT });
    const hidden = text("after block");
    expect((await workRpc(ana, "send_message", { p_conversation: id, p_body: hidden })).error).toBeNull();
    const again = await workRpc(ana, "start_conversation", { p: { user_ids: [ben.id], body: "Hi" } });
    expect(again.error?.message).toContain("You cannot message one of these people");
    await asBen.reload();
    await expect(asBen.getByTestId("messages-item")).toHaveCount(1, { timeout: APP_LOAD_TIMEOUT });
    await expect(asBen.getByTestId("messages-list")).not.toContainText(hidden);
  });

  test("followers have Messages for their Contact us threads but no New message", async ({ freshUser, freshBranch, pageAs }) => {
    const branch = await freshBranch("messages-follower");
    const follower = await freshUser({ role: "follower", branch });
    const page = await pageAs(follower);
    await page.goto("/messages");
    await expect(page.getByTestId("messages-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("messages-new")).toHaveCount(0);
    await expect(page.getByTestId("messages-contact-us")).toBeVisible();
    await expect(page.getByTestId("messages-empty")).toBeVisible();
    const { error } = await workRpc(follower, "list_message_people", { p_search: "" });
    expect(error).toBeNull();
    expect((await workRpc(follower, "list_message_people", { p_search: "" })).data).toEqual([]);
  });
});
