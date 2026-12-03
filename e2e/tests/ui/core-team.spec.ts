// Core team and meeting audience (20261226090100): a Branch Manager marks volunteers as Core team (badge, filter,
// notice); "Who is it for?" on branch meetings; a Core team only meeting, its decisions and tasks stay with invited
// Core team members, trustees and managers, while a directly assigned volunteer outside it sees only "From a team
// meeting"; the banner sets meetings made before the choice existed; carrying Core team items into an All volunteers
// meeting asks first. The database enforces all of it (src/test/core-team-db.test.ts); these check the screens.
import type { Page } from "@playwright/test";
import { test, expect, runId, type TestUser } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { MEETING_TITLE_PREFIX, TASK_TITLE_PREFIX, createMeetingAs, inDays, workRpc } from "../../api/work";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { pickOption } from "../../pages/components/select";

let n = 0;
const title = (label: string) => `${MEETING_TITLE_PREFIX}${runId} core-${Date.now().toString(36)}-${++n} ${label}`;
const taskTitle = (label: string) => `${TASK_TITLE_PREFIX}${runId} core-${++n} ${label}`;
const londonDay = (days = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(Date.now() + days * 86400000));
const meetingCard = (page: Page, id: string) => page.locator(`[data-testid="meeting-card"][data-meeting-id="${id}"]`);
const usersRow = (page: Page, id: string) => page.locator(`[data-testid="users-row"][data-user-id="${id}"]`);

async function openMeetings(page: Page) {
  await page.goto("/meetings");
  await expect(page.getByTestId("meetings-timeline").or(page.getByTestId("meetings-empty"))).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
}
type Fresh = (o: { role: TestUser["role"]; branch: string }) => Promise<TestUser>;
async function team(freshBranch: (label: string) => Promise<string>, freshUser: Fresh, label: string) {
  const branch = await freshBranch(label);
  const manager = await freshUser({ role: "branch_manager", branch });
  const core = await freshUser({ role: "volunteer", branch });
  const other = await freshUser({ role: "volunteer", branch });
  return { branch, manager, core, other };
}
async function markCore(manager: TestUser, who: TestUser) {
  const { error } = await workRpc(manager, "set_core_team", { _target: who.id, _core: true });
  expect(error).toBeNull();
}
/** Agenda item + decision + task assigned to `assignee` on a meeting (manager). */
async function decisionTask(manager: TestUser, meeting: string, branch: string, assignee: TestUser, label: string) {
  const item = (await workRpc(manager, "add_agenda_item", { p_meeting: meeting, p_title: `Item ${label}` })).data as string;
  const decision = (await workRpc(manager, "add_meeting_decision", { p_item: item, p_text: `Decision ${label}` })).data as string;
  const created = await workRpc(manager, "create_task", {
    p: { scope: "branch", branch_id: branch, title: taskTitle(label), decision_id: decision, assignee_ids: [assignee.id] },
  });
  expect(created.error).toBeNull();
  return { item, decision, task: created.data as string };
}

test.describe("Core team", () => {
  test("a Branch Manager adds a volunteer to the Core team: badge, Users filter, history and a notice", async ({ freshUser, freshBranch, pageAs }) => {
    const { manager, core, other } = await team(freshBranch, freshUser, "core-mark");
    const page = await pageAs(manager);
    await page.goto(`/users/${core.id}`);
    const toggle = page.getByTestId("user-details-core-team-button");
    await expect(toggle).toHaveAttribute("data-core", "false", { timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("user-details-core-team")).toBeVisible();
    await toggle.click();
    await expect(page.getByTestId("toast-success")).toBeVisible();
    await expect(toggle).toHaveAttribute("data-core", "true");
    await expect(page.getByTestId("user-details-core-badge")).toBeVisible();

    const db = adminClient();
    expect((await db.from("profiles").select("core_team").eq("id", core.id).single()).data?.core_team).toBe(true);
    const audit = await db.from("user_audit_log").select("action, old_value, new_value").eq("target_id", core.id).eq("action", "core_team_change");
    expect(audit.data).toEqual([{ action: "core_team_change", old_value: "false", new_value: "true" }]);
    const notice = await db.from("notifications").select("kind, payload").eq("user_id", core.id).eq("kind", "core_team_changed");
    expect(notice.data?.map((r) => (r.payload as { core?: boolean }).core)).toEqual([true]);

    // The Users list: a badge on the Core team member, and the filter.
    await page.goto("/users");
    await expect(usersRow(page, core.id).getByTestId("users-row-core-badge")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(usersRow(page, other.id).getByTestId("users-row-core-badge")).toHaveCount(0);
    await pickOption(page, "users-filter-core", "users-filter-core-option", "core");
    await expect(usersRow(page, core.id)).toBeVisible();
    await expect(usersRow(page, other.id)).toHaveCount(0);
    await pickOption(page, "users-filter-core", "users-filter-core-option", "not-core");
    await expect(usersRow(page, other.id)).toBeVisible();
    await expect(usersRow(page, core.id)).toHaveCount(0);
  });

  test("a Core team only meeting: the picker lists the Core team only; outsiders see neither the meeting nor its tasks, an assigned outsider sees only 'From a team meeting'", { tag: "@smoke" }, async ({ freshUser, freshBranch, pageAs }) => {
    test.setTimeout(120_000);
    const { branch, manager, core, other } = await team(freshBranch, freshUser, "core-meeting");
    const trustee = await freshUser({ role: "trustee", branch });
    await markCore(manager, core);
    const name = title("core only");

    const page = await pageAs(manager);
    await openMeetings(page);
    await page.getByTestId("meetings-new").click();
    const form = page.getByTestId("meeting-form");
    await form.getByTestId("meeting-form-title").fill(name);
    await form.getByTestId("meeting-form-start-date").fill(londonDay(5));
    await pickOption(page, "meeting-form-start-time", "meeting-form-start-time-option", "18:00");
    await form.getByTestId("meeting-form-location").fill("E2E Hall");
    await form.getByTestId("meeting-form-audience-core").check();
    await page.getByTestId("meeting-form-invitees-toggle").click();
    await expect(form.getByTestId("meeting-form-invitees-core-hint")).toBeVisible();
    await page.getByTestId("meeting-form-invitees-open").click();
    await expect(page.locator(`[data-testid="meeting-form-invitees-option"][data-user-id="${core.id}"]`)).toBeVisible();
    await expect(page.locator(`[data-testid="meeting-form-invitees-option"][data-user-id="${other.id}"]`)).toHaveCount(0);
    await page.locator(`[data-testid="meeting-form-invitees-option"][data-user-id="${core.id}"]`).click();
    await page.keyboard.press("Escape");
    await form.getByTestId("meeting-form-submit").click();
    await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}$/, { timeout: APP_LOAD_TIMEOUT });
    const meeting = new URL(page.url()).pathname.split("/").pop()!;
    await expect(page.getByTestId("meeting-core")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    expect((await adminClient().from("meetings").select("audience").eq("id", meeting).single()).data?.audience).toBe("core");

    // A task for the Core team member, and one a manager assigns directly to a volunteer outside the Core team.
    const forCore = await decisionTask(manager, meeting, branch, core, "core");
    const forOther = await decisionTask(manager, meeting, branch, other, "assigned outsider");

    // The Core team member and the trustee see the meeting (with its badge) and its decision.
    for (const who of [core, trustee]) {
      const p = await pageAs(who);
      await openMeetings(p);
      await expect(meetingCard(p, meeting).getByTestId("meeting-card-core")).toBeVisible();
      await p.goto(`/tasks?task=${forCore.task}`);
      await expect(p.getByTestId("task-panel-title")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
      await expect(p.getByTestId("task-panel-meeting-link")).toBeVisible();
      await expect(p.getByTestId("task-panel-team-meeting")).toHaveCount(0);
    }

    // The volunteer outside the Core team: no card, no page, only their own task without the meeting or decision.
    const out = await pageAs(other);
    await openMeetings(out);
    await expect(meetingCard(out, meeting)).toHaveCount(0);
    await out.goto(`/meetings/${meeting}`);
    await expect(out.getByTestId("meeting-not-found")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await out.goto(`/tasks?task=${forOther.task}`);
    await expect(out.getByTestId("task-panel-title")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(out.getByTestId("task-panel-team-meeting")).toBeVisible();
    await expect(out.getByTestId("task-panel-meeting-link")).toHaveCount(0);
    await expect(out.getByTestId("task-panel-meeting-title")).toHaveCount(0);
    await expect(out.getByTestId("task-panel-decision")).toHaveCount(0);
    await out.keyboard.press("Escape");
    await expect(out.locator(`[data-task-id="${forOther.task}"]`).first()).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(out.locator(`[data-task-id="${forCore.task}"]`)).toHaveCount(0);
  });

  test("meetings made before 'Who is it for?': the banner sets each one; Core team only asks before removing outsiders", async ({ freshUser, freshBranch, pageAs }) => {
    const { branch, manager, core, other } = await team(freshBranch, freshUser, "core-banner");
    await markCore(manager, core);
    const meeting = await createMeetingAs(manager, {
      scope: "branch", branch_id: branch, title: title("legacy"), starts_at: inDays(4), ends_at: inDays(4, 1), invitee_ids: [core.id, other.id],
    });
    const db = adminClient();
    // As after the migration: no audience yet.
    expect((await db.from("meetings").update({ audience: null }).eq("id", meeting)).error).toBeNull();

    const page = await pageAs(manager);
    await openMeetings(page);
    const banner = page.getByTestId("meetings-audience-banner");
    await expect(banner).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await page.getByTestId("meetings-audience-toggle").click();
    const row = page.locator(`[data-testid="meetings-audience-row"][data-meeting-id="${meeting}"]`);
    await row.getByTestId("meetings-audience-row-core").click();
    const ask = page.getByTestId("meetings-audience-remove");
    await expect(ask).toBeVisible();
    await expect(ask.getByTestId("meetings-audience-remove-names")).toContainText(other.fullName);
    await expect(ask.getByTestId("meetings-audience-remove-names")).not.toContainText(core.fullName);
    await ask.getByTestId("meetings-audience-remove-confirm").click();
    await expect(page.getByTestId("toast-success")).toBeVisible();
    await expect(row).toHaveCount(0);

    expect((await db.from("meetings").select("audience").eq("id", meeting).single()).data?.audience).toBe("core");
    const invited = await db.from("meeting_invitees").select("user_id").eq("meeting_id", meeting);
    expect((invited.data ?? []).map((r) => r.user_id)).toEqual([core.id]);
  });

  test("carrying a Core team only decision into an All volunteers meeting asks first, then its task opens to the branch", async ({ freshUser, freshBranch, pageAs }) => {
    test.setTimeout(90_000);
    const { branch, manager, core, other } = await team(freshBranch, freshUser, "core-carry");
    await markCore(manager, core);
    const old = await createMeetingAs(manager, {
      scope: "branch", branch_id: branch, title: title("core source"), starts_at: inDays(-7), ends_at: inDays(-7, 1), invitee_ids: [core.id], audience: "core",
    });
    const { item, task } = await decisionTask(manager, old, branch, core, "carried");
    // Before: the branch's other volunteer cannot open the task.
    expect((await workRpc(other, "get_task", { p_id: task })).data).toBeNull();

    const page = await pageAs(manager);
    await openMeetings(page);
    await page.getByTestId("meetings-new").click();
    const form = page.getByTestId("meeting-form");
    await form.getByTestId("meeting-form-title").fill(title("for everyone"));
    await form.getByTestId("meeting-form-start-date").fill(londonDay(4));
    await pickOption(page, "meeting-form-start-time", "meeting-form-start-time-option", "18:00");
    await form.getByTestId("meeting-form-location").fill("Hall");
    await form.getByTestId("meeting-form-audience-all").check();
    const toggle = form.getByTestId("meeting-form-carry-toggle");
    await expect(toggle).toHaveAttribute("aria-expanded", "false", { timeout: APP_LOAD_TIMEOUT });
    await toggle.click();
    await expect(form.getByTestId("meeting-form-carry-meeting-core").first()).toBeVisible();
    await form.locator(`[data-testid="meeting-form-carry-item"][data-item-id="${item}"]`).check();
    await form.getByTestId("meeting-form-submit").click();
    const ask = page.getByTestId("meeting-form-carry-open");
    await expect(ask).toBeVisible();
    // Cancel keeps the form open and saves nothing.
    await ask.getByTestId("meeting-form-carry-open-cancel").click();
    await expect(form).toBeVisible();
    await form.getByTestId("meeting-form-submit").click();
    await ask.getByTestId("meeting-form-carry-open-confirm").click();
    await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}/, { timeout: APP_LOAD_TIMEOUT });

    // After: the decision is in an All volunteers meeting, so its task is visible to the branch.
    const out = await pageAs(other);
    await out.goto(`/tasks?task=${task}`);
    await expect(out.getByTestId("task-panel-title")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(out.getByTestId("task-panel-team-meeting")).toHaveCount(0);
  });
});
