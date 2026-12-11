// The attendee list page (/events/:id/attendees): members and confirmed guests together with their answers for the
// event's organisers (a branch event's Branch Managers, National Coordinators for national events), check-in once the
// event has started, CSV export, answer summaries and filters; sharing with volunteers of the branch. A Regional
// Director sees a branch event's counts only. The database enforces all of it (event-registration-forms-db.test.ts).
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { test, expect, runId } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { rpcAs } from "../../api/eventRequests";
import { addConfirmedGuest, createNationalEventAdmin, deleteEvents, startEventMinutesAgo } from "../../api/events";
import { registerAs } from "../../api/registrations";
import { emailDomain } from "../../setup/env";
import { EventPage } from "../../pages/EventPage";
import { AttendeesPage } from "../../pages/AttendeesPage";

const IN_THREE_DAYS = 3 * 24 * 60;
const guestEmail = () => `e2e-guest-${runId}-att-${randomUUID().slice(0, 8)}@${emailDomain()}`;

test.describe("Attendee list", () => {
  test("a branch manager opens the list from the event page, sees a member and a guest, checks them in after the start and exports both to CSV", { tag: "@smoke" }, async ({ freshUser, freshEvent, pageAs }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const member = await freshUser({ role: "volunteer" });
    const event = await freshEvent(manager, { label: "attendees", status: "published", startInMinutes: IN_THREE_DAYS, audience: "public", maxPlaces: 3 });
    const mine = await registerAs(member.email, event.id);
    const email = guestEmail();
    const guest = await addConfirmedGuest(event.id, { name: `E2E Guest ${runId}`, email, phone: "07700 900123", places: 2 });
    expect(guest.status).toBe("registered");
    await startEventMinutesAgo(event.id, 10);

    const page = await pageAs(manager);
    const detail = new EventPage(page);
    await detail.goto(event.id);
    await detail.attendeesLink().click();
    const list = new AttendeesPage(page);
    await expect(list.list()).toBeVisible();
    await expect(list.root()).toHaveAttribute("data-access", "organiser");
    const memberRow = list.row(mine.registration_id), guestRow = list.row(guest.registrationId);
    await expect(memberRow).toHaveAttribute("data-kind", "member");
    await expect(guestRow).toHaveAttribute("data-kind", "guest");
    await expect(guestRow.getByTestId("attendees-row-places")).toHaveText("2");
    await expect(list.counts()).toContainText("3");

    // Check-in (the event has started), undo, and a no-show.
    await list.checkIn(guest.registrationId).click();
    await expect(guestRow).toHaveAttribute("data-status", "attended");
    await list.checkIn(mine.registration_id).click();
    await expect(memberRow).toHaveAttribute("data-status", "attended");
    await list.checkIn(mine.registration_id).click();
    await expect(memberRow).toHaveAttribute("data-status", "registered");
    await list.noShow(mine.registration_id).click();
    await expect(memberRow).toHaveAttribute("data-status", "no_show");
    const rows = await adminClient().from("event_registrations").select("id, status").in("id", [mine.registration_id, guest.registrationId]);
    expect(Object.fromEntries(rows.data!.map((r) => [r.id, r.status]))).toEqual({ [mine.registration_id]: "no_show", [guest.registrationId]: "attended" });

    // Search narrows the list.
    await list.search().fill(email.slice(0, 20));
    await expect(list.rows()).toHaveCount(1);
    await list.search().fill("");

    // CSV: both rows, a BOM, every cell quoted.
    const download = page.waitForEvent("download");
    await list.exportCsv().click();
    const file = await (await download).path();
    const csv = await readFile(file!, "utf8");
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain(`"${member.fullName}","member","${member.email}"`);
    expect(csv).toContain(`"E2E Guest ${runId}","guest","${email}","07700 900123","2","attended"`);
  });

  test("answers: per-question summary, filter by answer, answers on each row and in the CSV", async ({ freshUser, freshEvent, pageAs }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const [a, b] = [await freshUser({ role: "volunteer" }), await freshUser({ role: "volunteer" })];
    const event = await freshEvent(manager, { label: "attendees answers", status: "published", startInMinutes: IN_THREE_DAYS });
    const { data: questions, error } = await rpcAs<{ id: string }[]>(manager.email, "set_event_questions", {
      p_event: event.id,
      p_questions: [
        { type: "single_choice", label: "Meal", required: true, options: ["Vegetarian", "Any"], allow_other: true },
        { type: "short_text", label: "Organisation", required: false },
      ],
    });
    expect(error).toBeNull();
    const [meal, org] = questions;
    const ra = await registerAs(a.email, event.id, undefined, { [meal!.id]: "Vegetarian", [org!.id]: "E2E Org" });
    const rb = await registerAs(b.email, event.id, undefined, { [meal!.id]: { other: "No onions" } });

    const list = new AttendeesPage(await pageAs(manager));
    await list.goto(event.id);
    await list.openSummary();
    await expect(list.summaryCount(meal!.id, "Vegetarian")).toHaveAttribute("data-count", "1");
    await expect(list.summaryCount(meal!.id, "Any")).toHaveAttribute("data-count", "0");
    await expect(list.summaryCount(meal!.id, "__other__")).toHaveAttribute("data-count", "1");
    await expect(list.answer(ra.registration_id, org!.id)).toContainText("E2E Org");
    await expect(list.answer(rb.registration_id, meal!.id)).toContainText("No onions");

    await list.filterBy(`q:${meal!.id}`, ["Vegetarian"]);
    await expect(list.rows()).toHaveCount(1);
    await expect(list.row(ra.registration_id)).toBeVisible();
    await list.chip(`q:${meal!.id}`).getByTestId("attendees-filter-chip-remove").click();
    await expect(list.rows()).toHaveCount(2);

    const csv = await list.downloadCsv();
    expect(csv.name).toBe(`attendees-${event.id}.csv`);
    expect(csv.text.split("\r\n")[0]).toContain(`"Meal","Organisation"`);
    expect(csv.text).toContain(`"Vegetarian","E2E Org"`);
    expect(csv.text).toContain(`"No onions",""`);
  });

  test("table: sort, column filters with chips and the count, summary counts filter, columns remembered, row panel, bulk check-in and export of the selection", async ({ freshUser, freshEvent, pageAs }) => {
    test.setTimeout(90_000);
    const manager = await freshUser({ role: "branch_manager" });
    const [a, b, c] = [await freshUser({ role: "volunteer" }), await freshUser({ role: "volunteer" }), await freshUser({ role: "volunteer" })];
    const event = await freshEvent(manager, { label: "attendees table", status: "published", startInMinutes: IN_THREE_DAYS });
    const { data: questions, error } = await rpcAs<{ id: string }[]>(manager.email, "set_event_questions", {
      p_event: event.id,
      p_questions: [
        { type: "single_choice", label: "Meal", required: false, options: ["Vegetarian", "Any"], allow_other: false },
        { type: "short_text", label: "Organisation", required: false },
      ],
    });
    expect(error).toBeNull();
    const [meal, org] = questions;
    const ra = await registerAs(a.email, event.id, undefined, { [meal!.id]: "Vegetarian", [org!.id]: "Alpha Trust" });
    const rb = await registerAs(b.email, event.id, undefined, { [meal!.id]: "Any", [org!.id]: "Beta Club" });
    const rc = await registerAs(c.email, event.id, undefined, {});
    await startEventMinutesAgo(event.id, 10);

    const page = await pageAs(manager);
    const list = new AttendeesPage(page);
    await list.goto(event.id);
    // Default: the people holding a place, shown as a Status chip; "3 of 3".
    await expect(list.chip("status")).toBeVisible();
    await expect(list.rowCount()).toHaveAttribute("data-shown", "3");
    await expect(list.rowCount()).toHaveAttribute("data-total", "3");

    // Sort by a question column: ascending, then descending.
    await list.revealColumn(`q:${org!.id}`);
    await list.sortButton(`q:${org!.id}`).click();
    await expect(list.sortButton(`q:${org!.id}`)).toHaveAttribute("data-sort", "asc");
    await expect(list.rows().first()).toHaveAttribute("data-registration-id", ra.registration_id);
    await list.sortButton(`q:${org!.id}`).click();
    await expect(list.sortButton(`q:${org!.id}`)).toHaveAttribute("data-sort", "desc");
    await expect(list.rows().first()).toHaveAttribute("data-registration-id", rb.registration_id);

    // Column filters: "No answer" for a choice question, "contains" for a text question; chips, count, Clear all.
    await list.filterBy(`q:${meal!.id}`, ["__none__"]);
    await expect(list.rows()).toHaveCount(1);
    await expect(list.row(rc.registration_id)).toBeVisible();
    await expect(list.rowCount()).toHaveAttribute("data-shown", "1");
    await list.clearAll().click();
    await expect(list.chips()).toHaveCount(0);
    await list.revealColumn(`q:${org!.id}`);
    await list.filterButton(`q:${org!.id}`).click();
    await list.filterContains().fill("beta");
    await page.keyboard.press("Escape");
    await expect(list.rows()).toHaveCount(1);
    await expect(list.row(rb.registration_id)).toBeVisible();
    await list.clearAll().click();
    await expect(list.rows()).toHaveCount(3);

    // A summary count applies its filter.
    await list.openSummary();
    await list.summaryCount(meal!.id, "Vegetarian").click();
    await expect(list.chip(`q:${meal!.id}`)).toBeVisible();
    await expect(list.rows()).toHaveCount(1);
    await list.clearAll().click();

    // Hide the Email column: remembered after a reload.
    await expect(list.header("email")).toBeVisible();
    await list.columnsButton().click();
    await list.columnToggle("email").click();
    await page.keyboard.press("Escape");
    await expect(list.header("email")).toHaveCount(0);
    await list.goto(event.id);
    await expect(list.list()).toBeVisible();
    await expect(list.header("email")).toHaveCount(0);

    // The side panel: every answer and the history.
    await list.openRow(ra.registration_id);
    await expect(list.panelAnswer(org!.id)).toContainText("Alpha Trust");
    await expect(list.panelHistory("registered")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(list.panel()).toBeHidden();

    // Bulk: check in two, export only the selection.
    await list.rowSelect(ra.registration_id).click();
    await list.rowSelect(rb.registration_id).click();
    await expect(list.bulkBar()).toHaveAttribute("data-count", "2");
    const csv = await list.downloadCsv(list.bulkExport());
    expect(csv.name).toBe(`attendees-${event.id}-selected.csv`);
    expect(csv.text.trim().split("\r\n")).toHaveLength(3); // header + 2 rows
    expect(csv.text).toContain("Alpha Trust");
    expect(csv.text).not.toContain(c.email);
    await list.bulkCheckIn().click();
    await expect(list.row(ra.registration_id)).toHaveAttribute("data-status", "attended");
    await expect(list.row(rb.registration_id)).toHaveAttribute("data-status", "attended");
    await expect(list.row(rc.registration_id)).toHaveAttribute("data-status", "registered");
    await expect(list.bulkBar()).toHaveCount(0);
  });

  test("sharing: a branch manager shares the list with a volunteer, who can view it (no export, no sharing) until removed", async ({ freshUser, freshEvent, pageAs }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const helper = await freshUser({ role: "volunteer" });
    const other = await freshUser({ role: "volunteer" });
    const event = await freshEvent(manager, { label: "attendees share", status: "published", startInMinutes: IN_THREE_DAYS });
    const reg = await registerAs(other.email, event.id);

    // Before sharing: no card on the event page, and the list page refuses.
    const helperPage = await pageAs(helper);
    const helperDetail = new EventPage(helperPage);
    await helperDetail.goto(event.id);
    await expect(helperDetail.registerButton()).toBeVisible();
    await expect(helperDetail.attendeesCard()).toHaveCount(0);
    const helperList = new AttendeesPage(helperPage);
    await helperList.goto(event.id);
    await expect(helperList.error()).toBeVisible();

    const list = new AttendeesPage(await pageAs(manager));
    await list.goto(event.id);
    await list.shareWith(helper);
    const notice = await adminClient().from("notifications").select("link").eq("user_id", helper.id).eq("kind", "attendee_list_shared").single();
    expect(notice.data?.link).toBe(`/events/${event.id}/attendees`);

    // The volunteer: the card on the event page, the list with a banner, no export and no sharing.
    await helperDetail.goto(event.id);
    await helperDetail.attendeesLink().click();
    await expect(helperList.root()).toHaveAttribute("data-access", "shared");
    await expect(helperList.sharedBanner()).toBeVisible();
    await expect(helperList.row(reg.registration_id)).toBeVisible();
    await expect(helperList.exportCsv()).toHaveCount(0);
    await expect(helperList.sharing()).toHaveCount(0);
    // Another volunteer of the branch still gets nothing.
    const otherList = new AttendeesPage(await pageAs(other));
    await otherList.goto(event.id);
    await expect(otherList.error()).toBeVisible();

    // Removing the access: gone from the list, recorded in the history, the volunteer is refused again.
    await list.share(helper.id).getByTestId("attendees-share-remove").click();
    await expect(list.share(helper.id)).toHaveCount(0);
    await list.historyToggle().click();
    await expect(list.historyItems()).toHaveCount(1);
    await helperList.goto(event.id);
    await expect(helperList.error()).toBeVisible();
  });

  test("a National Coordinator sees a national event's attendee list", async ({ freshUser, pageAs }) => {
    const nc = await freshUser({ role: "national_coordinator" });
    const id = await createNationalEventAdmin(nc.id, { title: `E2E Event ${runId} national attendees`, status: "published", startInMinutes: IN_THREE_DAYS, audience: "public" });
    try {
      const guest = await addConfirmedGuest(id, { name: `E2E Guest ${runId}`, email: guestEmail() });
      const page = await pageAs(nc);
      const detail = new EventPage(page);
      await detail.goto(id);
      await detail.attendeesLink().click();
      const list = new AttendeesPage(page);
      await expect(list.row(guest.registrationId)).toHaveAttribute("data-kind", "guest");
      // National events have no sharing (branch events only).
      await expect(list.sharing()).toHaveCount(0);
    } finally {
      await deleteEvents([id]);
    }
  });

  test("a Regional Director sees a branch event's counts only, never the attendee list", async ({ freshUser, freshEvent, pageAs }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const director = await freshUser({ role: "regional_director" });
    const event = await freshEvent(manager, { label: "attendees rd", status: "published", startInMinutes: IN_THREE_DAYS, audience: "public" });
    await addConfirmedGuest(event.id, { name: `E2E Guest ${runId}`, email: guestEmail() });
    const page = await pageAs(director);
    const detail = new EventPage(page);
    await detail.goto(event.id);
    await expect(detail.registrationCount()).toBeVisible();
    await expect(detail.editButton()).toBeVisible();
    await expect(detail.attendeesCard()).toHaveCount(0);
    const list = new AttendeesPage(page);
    await list.goto(event.id);
    await expect(list.error()).toBeVisible();
  });
});
