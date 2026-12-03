// Take / Join / Leave and files on tasks and meetings in the UI (20261224090000): a volunteer takes a task nobody has,
// another joins and leaves it; the creator is told; a volunteer attaches a file to a task (paperclip on the row), the
// Branch Manager deletes it into the Recycle Bin and restores it; a meeting invitee uploads and deletes their own file.
// Fresh users in a temporary branch; every check looks at this test's own ids.
import type { Page } from "@playwright/test";
import { test, expect, runId } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { MEETING_TITLE_PREFIX, TASK_TITLE_PREFIX, createMeetingAs, createTaskAs, inDays } from "../../api/work";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { RecycleBinPage } from "../../pages/RecycleBinPage";

const title = (label: string) => `${TASK_TITLE_PREFIX}${runId} take-${Date.now().toString(36)} ${label}`;
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

async function openPanel(page: Page, taskId: string) {
  await page.goto(`/tasks?task=${taskId}`);
  await expect(page.getByTestId("task-panel-detail")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
}
const assignees = (page: Page) => page.getByTestId("task-panel-assignees").locator("[data-user-id]");

test.describe("Take, join and files", () => {
  test("a volunteer takes a task, another joins and leaves; the creator is told", async ({ freshUser, freshBranch, pageAs }) => {
    const branch = await freshBranch("take-ui");
    const manager = await freshUser({ role: "branch_manager", branch });
    const first = await freshUser({ role: "volunteer", branch });
    const second = await freshUser({ role: "volunteer", branch });
    const task = await createTaskAs(manager, { scope: "branch", branch_id: branch, title: title("hall") });

    const page = await pageAs(first);
    // Nobody has it yet: the row says "Unassigned" (the only task of this fresh branch).
    await page.goto("/tasks");
    await expect(page.getByTestId("tasks-list-row-unassigned")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await openPanel(page, task);
    await expect(page.getByTestId("task-panel-join")).toHaveCount(0);
    await page.getByTestId("task-panel-take").click();
    await expect(page.getByTestId("toast-success")).toBeVisible();
    await expect(assignees(page)).toHaveCount(1);
    await expect(page.getByTestId("task-panel-take")).toHaveCount(0);
    await expect(page.getByTestId("task-panel-leave")).toBeVisible();

    const other = await pageAs(second);
    await openPanel(other, task);
    await other.getByTestId("task-panel-join").click();
    await expect(assignees(other)).toHaveCount(2);
    await other.getByTestId("task-panel-leave").click();
    await expect(assignees(other)).toHaveCount(1);
    await expect(other.getByTestId("task-panel-join")).toBeVisible();

    const notices = await adminClient().from("notifications").select("kind").eq("user_id", manager.id).eq("entity_id", task);
    expect((notices.data ?? []).filter((n) => n.kind === "task_joined")).toHaveLength(2);
  });

  test("a volunteer attaches a file (paperclip on the row); the Branch Manager deletes it into the Recycle Bin and restores it", async ({ freshUser, freshBranch, pageAs }) => {
    const branch = await freshBranch("task-files-ui");
    const manager = await freshUser({ role: "branch_manager", branch });
    const volunteer = await freshUser({ role: "volunteer", branch });
    const name = title("files");
    const task = await createTaskAs(manager, { scope: "branch", branch_id: branch, title: name, assignee_ids: [volunteer.id] });

    const page = await pageAs(volunteer);
    await openPanel(page, task);
    await expect(page.getByTestId("task-files-empty")).toBeVisible();
    await page.getByTestId("task-file-input").setInputFiles({ name: "plan.pdf", mimeType: "application/pdf", buffer: PDF });
    await expect(page.getByTestId("task-file")).toHaveCount(1);
    await expect(page.getByTestId("task-file-name")).toHaveText("plan.pdf");
    await expect(page.getByTestId("task-file-download")).toHaveAttribute("href", /task-files/);
    await expect(page.getByTestId("task-files")).toHaveAttribute("data-count", "1");
    const fileId = (await page.getByTestId("task-file").getAttribute("data-file-id"))!;
    await page.keyboard.press("Escape");
    // The only task of this fresh branch: its row shows the paperclip with the count.
    await expect(page.getByTestId("task-row-files")).toHaveAttribute("data-count", "1");

    const bm = await pageAs(manager);
    await openPanel(bm, task);
    await bm.getByTestId("task-file-delete").click();
    await expect(bm.getByTestId("toast-success")).toBeVisible();
    await expect(bm.getByTestId("task-files-empty")).toBeVisible();
    const bin = new RecycleBinPage(bm);
    await bin.goto();
    await bin.find(fileId, "plan.pdf");
    await bin.restore(fileId);
    await openPanel(bm, task);
    await expect(bm.getByTestId("task-file")).toHaveCount(1);
  });

  test("a meeting invitee uploads a file and deletes their own; they cannot delete the manager's", async ({ freshUser, freshBranch, pageAs }) => {
    const branch = await freshBranch("meeting-files-ui");
    const manager = await freshUser({ role: "branch_manager", branch });
    const invitee = await freshUser({ role: "volunteer", branch });
    const meeting = await createMeetingAs(manager, {
      scope: "branch", branch_id: branch, title: `${MEETING_TITLE_PREFIX}${runId} invitee files`, starts_at: inDays(6), ends_at: inDays(6, 1), invitee_ids: [invitee.id],
    });
    const page = await pageAs(manager);
    await page.goto(`/meetings/${meeting}`);
    await page.getByTestId("meeting-file-input").setInputFiles({ name: "agenda.pdf", mimeType: "application/pdf", buffer: PDF });
    await expect(page.getByTestId("meeting-file")).toHaveCount(1, { timeout: APP_LOAD_TIMEOUT });

    const other = await pageAs(invitee);
    await other.goto(`/meetings/${meeting}`);
    await expect(other.getByTestId("meeting-file")).toHaveCount(1, { timeout: APP_LOAD_TIMEOUT });
    await expect(other.getByTestId("meeting-file-delete")).toHaveCount(0);
    await other.getByTestId("meeting-file-input").setInputFiles({ name: "notes.pdf", mimeType: "application/pdf", buffer: PDF });
    await expect(other.getByTestId("meeting-file")).toHaveCount(2);
    const own = other.getByTestId("meeting-file").filter({ has: other.getByTestId("meeting-file-delete") });
    await expect(own).toHaveCount(1);
    await expect(own.getByTestId("meeting-file-by")).toBeVisible();
    await own.getByTestId("meeting-file-delete").click();
    await expect(other.getByTestId("meeting-file")).toHaveCount(1);
  });
});
