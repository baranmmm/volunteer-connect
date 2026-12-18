// The Tasks page layout: full content width, List by default, "Group by" Meeting by default (meeting > its tasks,
// indented, in agenda/decision order with the meeting's own tasks last; no decision headers; then Events > event and
// Other tasks), done/total per section with a progress bar only on meeting headers, only the newest meeting open by
// default, all-done sections closed, Expand all / Collapse all, collapse remembered per user, the Sort inside each
// decision, the decision icon (decision, meeting, date), fixed Due / Assignees / Status columns on desktop (phones:
// "due · assignees" under the title), one's own tasks tinted with a thin accent bar and the "You" badge, no Created date on
// rows (the drawer's "Created … by …" stays), @all groups as one row, and the Board with the same sections as
// swimlanes. Fresh users in a temporary branch; checks look at own ids only.
import type { Page } from "@playwright/test";
import { test, expect, runId, type TestUser } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { MEETING_TITLE_PREFIX, TASK_TITLE_PREFIX, createMeetingAs, createTaskAs, inDays, workRpc } from "../../api/work";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { setStatusByMenu, showBoard, withTaskFilters } from "../../pages/components/tasks";

let n = 0;
const title = (label: string) => `${TASK_TITLE_PREFIX}${runId} grpby-${Date.now().toString(36)}-${++n} ${label}`;
const londonDay = (days = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(Date.now() + days * 86400000));
/** Days from today (London) to next week's Wednesday: always in "Next week", whatever today's weekday (3 to 9 days). */
const toNextWeek = () => {
  const weekday = (new Date(`${londonDay()}T12:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  return 7 - weekday + 2;
};
const section = (page: Page, key: string) => page.locator(`[data-testid="tasks-section"][data-section-key="${key}"]`);
/** Opens a section when it is collapsed. */
async function openSection(sec: ReturnType<typeof section>) {
  await expect(sec).toHaveAttribute("data-collapsed", /true|false/, { timeout: APP_LOAD_TIMEOUT });
  if ((await sec.getAttribute("data-collapsed")) === "true") await sec.getByTestId("tasks-section-toggle").first().click();
  await expect(sec).toHaveAttribute("data-collapsed", "false");
}
const listRow = (page: Page, id: string) => page.locator(`[data-testid="tasks-list-row"][data-task-id="${id}"]`);
const status = async (id: string) => (await adminClient().from("tasks").select("status").eq("id", id).single()).data?.status;

const topKeys = (page: Page) =>
  page.locator('[data-testid="tasks-section"][data-depth="0"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-section-key")));
const rowIds = (scope: ReturnType<typeof section>) =>
  scope.locator(':scope > div > ul [data-testid="tasks-list-row"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-task-id")));
/** "26 Nov": today's London date as the drawer's Created line shows it (English, current year). */
const createdToday = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short" }).format(new Date());

/**
 * A branch team: an older meeting (one agenda item), the newest meeting (two agenda items with decisions, the second
 * all done, plus a task linked to the meeting but no decision), an event and tasks from each place.
 */
async function setup(
  freshBranch: (label: string) => Promise<string>,
  freshUser: (o: { role: "branch_manager" | "volunteer" | "regional_director"; branch?: string }) => Promise<TestUser>,
  freshEvent: (owner: TestUser, spec: { label: string; status: "published"; startInMinutes: number }) => Promise<{ id: string; title: string }>,
) {
  const branch = await freshBranch("grpby");
  const manager = await freshUser({ role: "branch_manager", branch });
  const volunteer = await freshUser({ role: "volunteer", branch });
  const colleague = await freshUser({ role: "volunteer", branch });
  // Readable names for the assignee display.
  for (const [u, name] of [[manager, "Medway Manager"], [colleague, "Kent Volunteer"]] as const) {
    const r = await adminClient().from("profiles").update({ full_name: name }).eq("id", u.id);
    expect(r.error).toBeNull();
  }
  const meetingTitle = `${MEETING_TITLE_PREFIX}${runId} grpby committee`;
  const oldTitle = `${MEETING_TITLE_PREFIX}${runId} grpby older`;
  const invitees = [volunteer.id, colleague.id];
  const oldMeeting = await createMeetingAs(manager, { scope: "branch", branch_id: branch, title: oldTitle, starts_at: inDays(-10), ends_at: inDays(-10, 1), invitee_ids: invitees });
  const meeting = await createMeetingAs(manager, { scope: "branch", branch_id: branch, title: meetingTitle, starts_at: inDays(-3), ends_at: inDays(-3, 1), invitee_ids: invitees });
  const item = async (m: string, t: string) => (await workRpc(manager, "add_agenda_item", { p_meeting: m, p_title: t })).data as string;
  const decision = async (i: string, t: string) => (await workRpc(manager, "add_meeting_decision", { p_item: i, p_text: t })).data as string;
  const budget = await item(oldMeeting, "Budget");
  const approve = await decision(budget, "Approve the budget");
  const plan = await item(meeting, "Iftar plan");
  const hall = await item(meeting, "Hall booking");
  const caterer = await decision(plan, "Book a caterer");
  const quotes = await decision(hall, "Ask for quotes");
  const event = await freshEvent(manager, { label: "grpby dinner", status: "published", startInMinutes: 20 * 1440 });
  const t = (label: string, extra: Record<string, unknown>) =>
    createTaskAs(manager, { scope: "branch", branch_id: branch, title: title(label), ...extra });
  const longTitle = "a long title that must stay readable on one line: book the caterer and confirm the dietary requirements";
  const tasks = {
    mine: await t(longTitle, { decision_id: caterer, assignee_ids: [volunteer.id], due_date: londonDay(-1) }),
    planOther: await t("plan other", { decision_id: caterer, assignee_ids: [manager.id], due_date: londonDay(toNextWeek()) }),
    hallDone1: await t("hall done 1", { decision_id: quotes, assignee_ids: [manager.id], status: "done", due_date: londonDay(-10) }),
    hallDone2: await t("hall done 2", { decision_id: quotes, assignee_ids: [manager.id], status: "done" }),
    direct: await t("meeting direct", { assignee_ids: [manager.id, colleague.id] }),
    old: await t("older meeting", { decision_id: approve, assignee_ids: [manager.id] }),
    event: await t("event flyers", { event_id: event.id, assignee_ids: [volunteer.id], due_date: londonDay(30) }),
    other: await t("noticeboard", { assignee_ids: [manager.id] }),
  };
  // Linked to the meeting but to no decision (test setup: the app links tasks to a meeting through its decisions).
  const linked = await adminClient().from("tasks").update({ meeting_id: meeting }).eq("id", tasks.direct);
  expect(linked.error).toBeNull();
  return { branch, manager, volunteer, colleague, meeting, oldMeeting, meetingTitle, plan, hall, budget, caterer, quotes, approve, event, tasks };
}

test.describe("Tasks: grouping and compact rows", () => {
  test("a volunteer who is not invited sees their task under its All volunteers meeting (title, date, link) and the decision; so does the manager", async ({ freshUser, freshBranch, pageAs, isMobile }) => {
    const branch = await freshBranch("grpby-noinv");
    const manager = await freshUser({ role: "branch_manager", branch });
    const volunteer = await freshUser({ role: "volunteer", branch });
    const meetingTitle = `${MEETING_TITLE_PREFIX}${runId} grpby closed`;
    const meeting = await createMeetingAs(manager, { scope: "branch", branch_id: branch, title: meetingTitle, starts_at: inDays(-2), ends_at: inDays(-2, 1), invitee_ids: [] });
    const item = (await workRpc(manager, "add_agenda_item", { p_meeting: meeting, p_title: "Iftar plan" })).data as string;
    const decision = (await workRpc(manager, "add_meeting_decision", { p_item: item, p_text: "Book a caterer" })).data as string;
    const task = await createTaskAs(manager, { scope: "branch", branch_id: branch, title: title("closed meeting"), decision_id: decision, assignee_ids: [volunteer.id] });

    const page = await pageAs(volunteer);
    await page.goto("/tasks");
    const sec = section(page, `meeting:${meeting}`);
    await expect(sec.locator(`[data-task-id="${task}"]`)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(sec.getByTestId("tasks-section-label").first()).toContainText(meetingTitle);
    await expect(sec.getByTestId("tasks-section-date").first()).toBeVisible();
    // All volunteers includes the whole branch (20270118090000): the meeting is linked.
    await expect(sec.getByTestId("tasks-section-meeting-link").first()).toHaveAttribute("href", `/meetings/${meeting}`);
    await expect(section(page, "other")).toHaveCount(0);
    // The decision icon shows the decision; the panel names and links the meeting.
    const info = page.getByTestId("tasks-list-item").filter({ has: listRow(page, task) }).getByTestId("tasks-row-decision-info");
    if (isMobile) await info.click();
    else await info.hover();
    await expect(page.getByTestId("tasks-row-decision-text")).toHaveText("Decision: Book a caterer");
    await page.keyboard.press("Escape");
    await listRow(page, task).click();
    await expect(page.getByTestId("task-panel-meeting-link")).toHaveText(meetingTitle, { timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("task-panel-meeting-title")).toHaveCount(0);
    await expect(page.getByTestId("task-panel-decision")).toContainText("Book a caterer");

    const managerPage = await pageAs(manager);
    await managerPage.goto("/tasks");
    const managerSec = section(managerPage, `meeting:${meeting}`);
    await expect(managerSec.getByTestId("tasks-section-meeting-link").first()).toHaveAttribute("href", `/meetings/${meeting}`, { timeout: APP_LOAD_TIMEOUT });
  });

  test("Meeting grouping by default: meeting > tasks in decision order, decision icon, no decision headers; Events and Other tasks; newest meeting open; aligned columns and the You badge", { tag: "@smoke" }, async ({ freshUser, freshBranch, freshEvent, pageAs, isMobile }) => {
    test.setTimeout(150_000);
    const s = await setup(freshBranch, freshUser, freshEvent);
    const page = await pageAs(s.volunteer);
    await page.goto("/tasks");
    await expect(page.getByTestId("tasks-view-list")).toHaveAttribute("aria-pressed", "true", { timeout: APP_LOAD_TIMEOUT });
    // Phones keep Group by and Sort in the Filters sheet.
    await withTaskFilters(page, async () => {
      await expect(page.getByTestId("tasks-group-by")).toHaveValue("meeting");
      await expect(page.getByTestId("tasks-sort")).toHaveValue("agenda");
    });
    await expect(page.locator("main")).toHaveAttribute("data-width", "wide");

    // The newest meeting (open) > its task rows directly: no decision sub-sections. Rows follow the agenda (Iftar plan's
    // decision, then Hall booking's), the meeting's task from no decision last; the Status sort only inside a decision.
    const meeting = section(page, `meeting:${s.meeting}`);
    await expect(meeting).toHaveAttribute("data-collapsed", "false", { timeout: APP_LOAD_TIMEOUT });
    await expect(meeting.locator(`[data-task-id="${s.tasks.mine}"]`)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.locator('[data-testid="tasks-section"][data-kind="decision"]')).toHaveCount(0);
    await expect(meeting).toHaveAttribute("data-depth", "0");
    await expect(meeting.getByTestId("tasks-section-label").first()).toContainText(s.meetingTitle);
    await expect(meeting.getByTestId("tasks-section-date").first()).toBeVisible();
    // An invitee may open the meeting: its header links to it.
    await expect(meeting.getByTestId("tasks-section-meeting-link").first()).toHaveAttribute("href", `/meetings/${s.meeting}`);
    await expect(meeting.getByTestId("tasks-section-progress").first()).toHaveAttribute("data-total", "5");
    await expect(meeting.getByTestId("tasks-section-progress").first()).toHaveAttribute("data-done", "2");
    expect(await rowIds(meeting)).toEqual([s.tasks.mine, s.tasks.planOther, s.tasks.hallDone1, s.tasks.hallDone2, s.tasks.direct]);
    // The progress bar is on meeting headers only.
    await expect(meeting.getByTestId("tasks-section-progress-bar")).toHaveCount(1);
    await expect(section(page, "other").getByTestId("tasks-section-progress-bar")).toHaveCount(0);
    await expect(section(page, "events").getByTestId("tasks-section-progress-bar")).toHaveCount(0);
    // The rows are indented further than the meeting header's text.
    const mineItem = page.getByTestId("tasks-list-item").filter({ has: listRow(page, s.tasks.mine) });
    const headerText = (await meeting.getByTestId("tasks-section-label").first().boundingBox())!;
    const mineTitle = (await mineItem.getByTestId("tasks-list-row-title").boundingBox())!;
    expect(mineTitle.x).toBeGreaterThan(headerText.x);

    // The decision icon next to the title: hover (desktop) or tap (phones) shows the decision, the meeting and its date.
    const info = mineItem.getByTestId("tasks-row-decision-info");
    await expect(info).toHaveAttribute("data-decision-id", s.caterer);
    if (isMobile) await info.click();
    else await info.hover();
    const pop = page.getByTestId("tasks-row-decision-popover");
    await expect(pop).toBeVisible();
    await expect(pop.getByTestId("tasks-row-decision-text")).toHaveText("Decision: Book a caterer");
    await expect(pop.getByTestId("tasks-row-decision-meeting")).toContainText(s.meetingTitle);
    await expect(pop.getByTestId("tasks-row-decision-also-in")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(pop).toBeHidden();
    // A task from no decision has no icon; no "Decision: …" lines under the rows.
    await expect(page.getByTestId("tasks-list-item").filter({ has: listRow(page, s.tasks.direct) }).getByTestId("tasks-row-decision-info")).toHaveCount(0);
    await expect(page.getByTestId("tasks-list-row-decision")).toHaveCount(0);

    // Every task in "Hall booking" is done, but the meeting still has open tasks: they stay listed in it.
    await expect(listRow(page, s.tasks.hallDone1)).toBeVisible();
    // Only the newest meeting is open: the older one starts collapsed.
    const older = section(page, `meeting:${s.oldMeeting}`);
    await expect(older).toHaveAttribute("data-collapsed", "true");
    await expect(older.locator(`[data-task-id="${s.tasks.old}"]`)).toHaveCount(0);
    // Not linked to a meeting: Events > the event, then Other tasks.
    const events = section(page, "events");
    await expect(events.locator(`[data-testid="tasks-section"][data-section-key="event:${s.event.id}"]`).locator(`[data-task-id="${s.tasks.event}"]`)).toBeVisible();
    await expect(section(page, `event:${s.event.id}`).getByTestId("tasks-section-label")).toContainText(s.event.title);
    await expect(section(page, "other").locator(`[data-task-id="${s.tasks.other}"]`)).toBeVisible();
    expect(await topKeys(page)).toEqual([`meeting:${s.meeting}`, `meeting:${s.oldMeeting}`, "events", "other"]);

    // Assignees: the "You" badge for one's own task (and no name list when nobody else is on it), the full name
    // (phones: "First L."), "+1" with every name in the tooltip.
    const names = (id: string) => page.getByTestId("tasks-list-item").filter({ has: listRow(page, id) }).getByTestId("tasks-list-row-assignees");
    await expect(mineItem.getByTestId("tasks-list-row-you")).toBeVisible();
    await expect(mineItem.getByTestId("tasks-list-row-you")).toHaveText("You");
    await expect(names(s.tasks.mine)).toHaveCount(0);
    await expect(page.getByTestId("tasks-list-item").filter({ has: listRow(page, s.tasks.planOther) }).getByTestId("tasks-list-row-you")).toHaveCount(0);
    await expect(names(s.tasks.planOther)).toHaveAttribute("title", "Medway Manager");
    if (isMobile) {
      await expect(names(s.tasks.planOther).getByTestId("tasks-list-row-assignees-short")).toHaveText("Medway M.");
      await expect(names(s.tasks.planOther).getByTestId("tasks-list-row-assignees-full")).toBeHidden();
    } else {
      await expect(names(s.tasks.planOther).getByTestId("tasks-list-row-assignees-full")).toHaveText("Medway Manager");
      await expect(names(s.tasks.planOther).getByTestId("tasks-list-row-assignees-short")).toBeHidden();
    }
    await expect(names(s.tasks.direct).getByTestId("tasks-list-row-assignees-more")).toHaveText("+1");
    await expect(names(s.tasks.direct)).toHaveAttribute("title", /Medway Manager/);
    await expect(names(s.tasks.direct)).toHaveAttribute("title", /Kent Volunteer/);
    await expect(names(s.tasks.direct)).toContainText(/Assigned to: .*Kent Volunteer/);

    // No Created date on the rows (the drawer keeps it).
    await expect(page.getByTestId("tasks-list").getByTestId("task-created")).toHaveCount(0);

    // Compact rows (phones: the title may take two lines); one's own task: tinted, a thin accent bar, no bold title.
    const row = listRow(page, s.tasks.mine);
    await expect(row).toHaveAttribute("data-mine", "true");
    const box = (await mineItem.boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(isMobile ? 76 : 56);
    const lineHeight = await mineItem.getByTestId("tasks-list-row-title").evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    expect((await mineItem.getByTestId("tasks-list-row-title").boundingBox())!.height).toBeLessThanOrEqual(2 * lineHeight + 1);
    const titleBox = (await mineItem.getByTestId("tasks-list-row-title").boundingBox())!;
    expect(titleBox.width / box.width).toBeGreaterThan(0.3);
    expect(await mineItem.getByTestId("tasks-list-row-title").evaluate((el) => Number(getComputedStyle(el).fontWeight))).toBeLessThan(600);
    expect(await mineItem.evaluate((el) => getComputedStyle(el).borderLeftWidth)).toBe("4px");
    await expect(page.getByTestId("tasks-list-row-mine")).toHaveCount(0);
    const cell = (id: string, testId: string) => page.getByTestId("tasks-list-item").filter({ has: listRow(page, id) }).getByTestId(testId);
    if (isMobile) {
      // Phones: "due · assignees" on one muted line under the title.
      const due = (await cell(s.tasks.mine, "tasks-list-row-due-cell").boundingBox())!;
      expect(due.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
    } else {
      // Desktop: Due, Assignees and Status in fixed columns that line up row to row, an empty Due cell included.
      const xs = async (testId: string) =>
        Promise.all([s.tasks.mine, s.tasks.planOther, s.tasks.direct].map(async (id) => Math.round((await cell(id, testId).boundingBox())!.x)));
      for (const testId of ["tasks-list-row-due-cell", "tasks-list-row-who"]) {
        const [a, b, c] = await xs(testId);
        expect([b, c]).toEqual([a, a]);
      }
      // The list is as wide as the page's content (the filter row); only very wide screens (over 1800px) cap it.
      const widths = await page.getByTestId("tasks-list").evaluate((el) => [el.getBoundingClientRect().width, el.parentElement!.getBoundingClientRect().width]);
      expect(Math.abs(widths[0]! - widths[1]!)).toBeLessThanOrEqual(1);
      // The decision icon sits in a fixed slot at the end of the title column, lined up row to row.
      const slotX = async (id: string) => Math.round((await cell(id, "tasks-list-row-decision-slot").boundingBox())!.x);
      expect(await slotX(s.tasks.planOther)).toBe(await slotX(s.tasks.mine));
      // Status pills share one width, so their right edges line up.
      // ("mine" has the status menu; the volunteer only reads the meeting's own task's status.)
      const pillRight = async (id: string) => {
        const pill = id === s.tasks.mine ? "tasks-list-row-status" : "task-status-badge";
        const b = (await cell(id, pill).boundingBox())!;
        return Math.round(b.x + b.width);
      };
      expect(await pillRight(s.tasks.direct)).toBe(await pillRight(s.tasks.mine));
    }
    // No horizontal page scroll (phones included).
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

    // The status pill opens a menu.
    await setStatusByMenu(page, mineItem.getByTestId("tasks-list-row-status"), "in_progress");
    await expect.poll(() => status(s.tasks.mine)).toBe("in_progress");
    await expect(row).toHaveAttribute("data-status", "in_progress");

    // Due date grouping (remembered): Overdue, Next week, Later, No date; the names stay.
    await withTaskFilters(page, () => page.getByTestId("tasks-group-by").selectOption("due"));
    await expect(section(page, "due:nextWeek").locator(`[data-task-id="${s.tasks.planOther}"]`)).toBeVisible();
    await expect(section(page, "due:later").locator(`[data-task-id="${s.tasks.event}"]`)).toBeVisible();
    await expect(section(page, "due:none").locator(`[data-task-id="${s.tasks.other}"]`)).toBeVisible();
    await expect(mineItem.getByTestId("tasks-list-row-you")).toBeVisible();
    // The decision icon stays in the other groupings.
    await expect(mineItem.getByTestId("tasks-row-decision-info")).toBeVisible();
    await expect(row).toHaveAttribute("data-mine", "true");
    await page.reload();
    await expect(page.getByTestId("tasks-section").first()).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await withTaskFilters(page, async () => {
      await expect(page.getByTestId("tasks-group-by")).toHaveValue("due");
      // None: one plain list without headers and no Expand/Collapse all.
      await page.getByTestId("tasks-group-by").selectOption("none");
      await expect(page.getByTestId("tasks-expand-all")).toHaveCount(0);
    });
    await expect(page.getByTestId("tasks-section")).toHaveCount(1);
    await expect(page.getByTestId("tasks-section-toggle")).toHaveCount(0);
    await withTaskFilters(page, () => page.getByTestId("tasks-group-by").selectOption("meeting"));

    // Other pages keep the reading width.
    await page.goto("/dashboard");
    await expect(page.locator("main")).toHaveAttribute("data-width", "default", { timeout: APP_LOAD_TIMEOUT });
    // The dashboard's My tasks names the assignee too: "You".
    const dashItem = page.locator(`[data-testid="dashboard-my-task-item"][data-task-id="${s.tasks.mine}"]`);
    await expect(dashItem.getByTestId("dashboard-my-task-assignees")).toHaveAttribute("data-you", "true", { timeout: APP_LOAD_TIMEOUT });
    await expect(dashItem.getByTestId("dashboard-my-task-assignees")).toHaveAttribute("title", "You");
  });

  test("Expand all / Collapse all and section toggles (keyboard) are remembered after a reload", async ({ freshUser, freshBranch, freshEvent, pageAs }) => {
    test.setTimeout(150_000);
    const s = await setup(freshBranch, freshUser, freshEvent);
    const page = await pageAs(s.volunteer);
    await page.goto("/tasks");
    const meeting = section(page, `meeting:${s.meeting}`);
    const older = section(page, `meeting:${s.oldMeeting}`);
    await expect(meeting).toHaveAttribute("data-collapsed", "false", { timeout: APP_LOAD_TIMEOUT });
    await expect(listRow(page, s.tasks.mine)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });

    // On phones Expand/Collapse all are in the Filters sheet (it closes after either).
    await withTaskFilters(page, () => page.getByTestId("tasks-collapse-all").click());
    for (const key of [`meeting:${s.meeting}`, `meeting:${s.oldMeeting}`, "events", "other"])
      await expect(section(page, key)).toHaveAttribute("data-collapsed", "true");
    await expect(listRow(page, s.tasks.mine)).toHaveCount(0);

    await withTaskFilters(page, () => page.getByTestId("tasks-expand-all").click());
    await expect(older).toHaveAttribute("data-collapsed", "false");
    await expect(listRow(page, s.tasks.old)).toBeVisible();
    await expect(listRow(page, s.tasks.hallDone1)).toBeVisible();

    // Keyboard: the header is a real button with aria-expanded and aria-controls.
    const toggle = older.getByTestId("tasks-section-toggle").first();
    const controls = await toggle.getAttribute("aria-controls");
    expect(controls).toBeTruthy();
    await expect(page.locator(`[id="${controls}"]`)).toBeVisible();
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(`[id="${controls}"]`)).toBeHidden();

    await page.reload();
    await expect(section(page, `meeting:${s.meeting}`)).toHaveAttribute("data-collapsed", "false", { timeout: APP_LOAD_TIMEOUT });
    await expect(section(page, `meeting:${s.oldMeeting}`)).toHaveAttribute("data-collapsed", "true");
    await expect(listRow(page, s.tasks.hallDone2)).toBeVisible();
  });

  test("Sort: Agenda order by default with Group by Meeting; Status, Due date, Newest and Oldest apply to the meeting's rows; the drawer shows Created … by …", async ({ freshUser, freshBranch, freshEvent, pageAs }) => {
    test.setTimeout(150_000);
    const s = await setup(freshBranch, freshUser, freshEvent);
    const page = await pageAs(s.volunteer);
    await page.goto("/tasks");
    const plan = section(page, `meeting:${s.meeting}`);
    await openSection(plan);
    await expect(plan.locator(`[data-task-id="${s.tasks.mine}"]`)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    // On phones the Sort select is in the Filters sheet.
    const sortBy = (value: string) => withTaskFilters(page, () => page.getByTestId("tasks-sort").selectOption(value));
    const { mine, planOther, hallDone1, hallDone2, direct } = s.tasks;
    // Agenda order (the default): the caterer decision's tasks, then the hall decision's, then the meeting's own task.
    await withTaskFilters(page, () => expect(page.getByTestId("tasks-sort")).toHaveValue("agenda"));
    await expect.poll(() => rowIds(plan)).toEqual([mine, planOther, hallDone1, hallDone2, direct]);
    // Any other sort applies to the meeting's rows directly (created in the order mine … direct).
    await sortBy("newest");
    await expect.poll(() => rowIds(plan)).toEqual([direct, hallDone2, hallDone1, planOther, mine]);
    await sortBy("oldest");
    await expect.poll(() => rowIds(plan)).toEqual([mine, planOther, hallDone1, hallDone2, direct]);
    // Status: the meeting's own open task moves above the done hall tasks; open tasks by due date.
    await sortBy("status");
    await expect.poll(() => rowIds(plan)).toEqual([mine, planOther, direct, hallDone1, hallDone2]);
    await setStatusByMenu(page, page.getByTestId("tasks-list-item").filter({ has: listRow(page, mine) }).getByTestId("tasks-list-row-status"), "done");
    await expect.poll(() => rowIds(plan)).toEqual([planOther, direct, hallDone1, mine, hallDone2]);
    await sortBy("due");
    await expect.poll(() => rowIds(plan)).toEqual([hallDone1, mine, planOther, hallDone2, direct]);
    // Remembered per user.
    await page.reload();
    await expect(plan.locator(`[data-task-id="${s.tasks.mine}"]`)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await withTaskFilters(page, () => expect(page.getByTestId("tasks-sort")).toHaveValue("due"));

    // The drawer: "Created <date> by <name>".
    await listRow(page, s.tasks.planOther).click();
    await expect(page.getByTestId("task-panel-created")).toHaveText(`Created ${createdToday()} by Medway Manager`, { timeout: APP_LOAD_TIMEOUT });
    // The drawer shows the decision behind the task: its text, the meeting and its date.
    const decision = page.getByTestId("task-panel").getByTestId("task-panel-decision");
    await expect(decision.getByTestId("task-panel-decision-text")).toHaveText("Decision: Book a caterer");
    await expect(decision.getByTestId("task-panel-decision-meeting")).toContainText(s.meetingTitle);
  });

  test("Board: the same sections as collapsible swimlanes; drag between columns and the card menu change the status", async ({ freshUser, freshBranch, freshEvent, pageAs, isMobile }) => {
    test.setTimeout(120_000);
    const s = await setup(freshBranch, freshUser, freshEvent);
    const page = await pageAs(s.manager);
    await page.goto("/tasks");
    await expect(page.getByTestId("tasks-view-kanban")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await showBoard(page);
    const lane = section(page, `meeting:${s.meeting}`);
    await openSection(lane);
    const cell = (st: string) => lane.locator(`[data-testid="tasks-kanban-column"][data-status="${st}"]`);
    const card = lane.locator(`[data-testid="task-card"][data-task-id="${s.tasks.planOther}"]`);
    await expect(cell("todo").locator(`[data-task-id="${s.tasks.planOther}"]`)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    // No per-card status select: the column is the status.
    await expect(page.getByTestId("task-card-status")).toHaveCount(0);
    // Titles wrap to two lines at most instead of being cut short.
    expect(await card.getByTestId("task-card-title").evaluate((el) => getComputedStyle(el).webkitLineClamp)).toBe("2");

    if (isMobile) await setStatusByMenu(page, card.getByTestId("task-card-menu"), "in_progress");
    else await card.dragTo(cell("in_progress"), { sourcePosition: { x: 6, y: 3 } });
    await expect(cell("in_progress").locator(`[data-task-id="${s.tasks.planOther}"]`)).toBeVisible();
    await expect.poll(() => status(s.tasks.planOther)).toBe("in_progress");
    await setStatusByMenu(page, cell("in_progress").locator(`[data-task-id="${s.tasks.planOther}"]`).getByTestId("task-card-menu"), "done");
    await expect.poll(() => status(s.tasks.planOther)).toBe("done");

    // Older meetings start collapsed; lanes collapse like list sections.
    await expect(section(page, `meeting:${s.oldMeeting}`)).toHaveAttribute("data-collapsed", "true");
    await lane.getByTestId("tasks-section-toggle").click();
    await expect(lane).toHaveAttribute("data-collapsed", "true");
    await expect(cell("done")).toHaveCount(0);
  });

  test("an @all group from a meeting decision is one row inside its meeting's section (no progress bar on the row)", async ({ freshUser, freshBranch, pageAs }) => {
    test.setTimeout(120_000);
    const branch = await freshBranch("grpby-all");
    const manager = await freshUser({ role: "branch_manager", branch });
    await freshUser({ role: "volunteer", branch });
    const meeting = await createMeetingAs(manager, { scope: "branch", branch_id: branch, title: `${MEETING_TITLE_PREFIX}${runId} grpby all`, starts_at: inDays(-2), ends_at: inDays(-2, 1) });
    const item = (await workRpc(manager, "add_agenda_item", { p_meeting: meeting, p_title: "Outreach" })).data as string;
    const decision = (await workRpc(manager, "add_meeting_decision", { p_item: item, p_text: "Everyone brings a friend" })).data as string;
    const created = await workRpc(manager, "create_task_group", { p: { scope: "branch", branch_id: branch, title: title("bring a friend"), decision_id: decision } });
    expect(created.error).toBeNull();
    const groupId = created.data as string;
    // Someone outside the group (joined after it was made) sees the one group row.
    const outsider = await freshUser({ role: "volunteer", branch });
    // Invited to the meeting afterwards (test setup), so the decision labels the section.
    const invited = await adminClient().from("meeting_invitees").insert({ meeting_id: meeting, user_id: outsider.id });
    expect(invited.error).toBeNull();
    const page = await pageAs(outsider);
    await page.goto("/tasks");
    const sec = section(page, `meeting:${meeting}`);
    await openSection(sec);
    const groupRow = sec.locator(`[data-testid="task-group-row"][data-group-id="${groupId}"]`);
    await expect(groupRow).toHaveCount(1, { timeout: APP_LOAD_TIMEOUT });
    await expect(sec.getByTestId("tasks-section-progress").first()).toHaveAttribute("data-total", "1");
    await expect(groupRow.getByTestId("task-group-members-label")).toBeVisible();
    await expect(groupRow.getByTestId("task-group-progress")).toHaveCount(0);
  });
});
