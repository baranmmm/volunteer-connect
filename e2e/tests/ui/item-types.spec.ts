// Item types: every calendar entry carries its type (stripe, tint, icon and a written label chip) and the Calendar
// shows a key of the types (collapsed on phones). Data: a temporary branch with fresh users; events through the app's
// RPCs (one switched to the category "education", shown as Training), a meeting and a Core team only meeting.
import { test, expect, runId, type TestUser } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { MEETING_TITLE_PREFIX, createMeetingAs, inDays, workRpc } from "../../api/work";
import { CalendarPage } from "../../pages/CalendarPage";

let n = 0;
const meetingTitle = (label: string) => `${MEETING_TITLE_PREFIX}${runId} types-${Date.now().toString(36)}-${++n} ${label}`;
async function eventOfMeeting(meetingId: string) {
  const { data, error } = await adminClient().from("meetings").select("event_id").eq("id", meetingId).single();
  expect(error).toBeNull();
  return data!.event_id as string;
}
async function markCore(manager: TestUser, who: TestUser) {
  const { error } = await workRpc(manager, "set_core_team", { _target: who.id, _core: true });
  expect(error).toBeNull();
}

test.describe("Item types", () => {
  test("calendar entries show their type chip and the Calendar key lists the types", async ({ freshUser, freshBranch, freshEvent, pageAs }) => {
    test.setTimeout(90_000);
    const branch = await freshBranch("item-types");
    const manager = await freshUser({ role: "branch_manager", branch });
    const member = await freshUser({ role: "volunteer", branch });
    await markCore(manager, member);
    const DAY = 24 * 60;
    const publicEvent = await freshEvent(manager, { label: "types public", status: "published", startInMinutes: 3 * DAY, audience: "public" });
    const membersEvent = await freshEvent(manager, { label: "types members", status: "published", startInMinutes: 3 * DAY + 60 });
    const training = await freshEvent(manager, { label: "types training", status: "published", startInMinutes: 3 * DAY + 120 });
    const updated = await adminClient().from("events").update({ category: "education" }).eq("id", training.id);
    expect(updated.error).toBeNull();
    const meeting = await eventOfMeeting(
      await createMeetingAs(manager, { scope: "branch", branch_id: branch, title: meetingTitle("all"), starts_at: inDays(3), ends_at: inDays(3, 1), invitee_ids: [member.id] }),
    );
    const core = await eventOfMeeting(
      await createMeetingAs(manager, { scope: "branch", branch_id: branch, title: meetingTitle("core"), starts_at: inDays(3), ends_at: inDays(3, 1), invitee_ids: [member.id], audience: "core" }),
    );
    const expected: [string, string][] = [
      [publicEvent.id, "public-event"],
      [membersEvent.id, "members-event"],
      [training.id, "training"],
      [meeting, "meeting"],
      [core, "core-team-meeting"],
    ];

    const page = await pageAs(member);
    const calendar = new CalendarPage(page);
    await calendar.goto("list");
    for (const [id, type] of expected) {
      const card = calendar.card("list", id);
      await expect(card).toHaveAttribute("data-item-type", type);
      const chip = calendar.typeChip("list", id);
      await expect(chip).toHaveAttribute("data-item-type", type);
      // A written label, never colour alone.
      await expect(chip).not.toHaveText("");
    }
    // Meetings keep their Meeting badge wrapper around the chip.
    await expect(calendar.card("list", core).getByTestId("event-meeting-badge")).toBeVisible();

    // The key: collapsed behind a toggle on phones, open on wider screens.
    const toggle = page.getByTestId("calendar-legend-toggle");
    if ((page.viewportSize()?.width ?? 1280) < 640) {
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(calendar.legendType("meeting")).toHaveCount(0);
    } else await expect(toggle).toHaveCount(0);
    await calendar.openLegend();
    for (const type of ["public-event", "members-event", "meeting", "core-team-meeting", "training", "past-record"])
      await expect(calendar.legendType(type)).toBeVisible();

    // Month grid: the same types, icon with a screen-reader label.
    await calendar.goto("month");
    await calendar.showInMonth(publicEvent.id);
    for (const [id, type] of expected) {
      await expect(calendar.card("month", id)).toHaveAttribute("data-item-type", type);
      await expect(calendar.typeChip("month", id)).toHaveAttribute("data-item-type", type);
    }
  });
});
