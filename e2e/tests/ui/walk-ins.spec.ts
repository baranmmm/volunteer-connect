// Walk-ins: once check-in opens, the organiser adds someone who came without booking. They are checked in at once,
// counted apart from the bookings, can ask to be kept informed (a confirmation email first) and are removed when added
// by mistake. The database rules are covered by walk-ins-db.test.ts.
import { randomUUID } from "node:crypto";
import { test, expect, runId, toastSuccess } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { startEventMinutesAgo } from "../../api/events";
import { waitForEmail } from "../../api/outbox";
import { emailDomain } from "../../setup/env";
import { AttendeesPage } from "../../pages/AttendeesPage";

const IN_THREE_DAYS = 3 * 24 * 60;

test.describe("Walk-ins", () => {
  const emails: string[] = [];
  test.afterEach(async () => {
    if (emails.length) await adminClient().from("subscribers").delete().in("email", emails.splice(0));
  });

  test("an organiser adds a walk-in once check-in opens: checked in at once, counted apart, kept informed after confirming, removed when added by mistake", async ({
    freshUser,
    freshEvent,
    pageAs,
  }) => {
    test.setTimeout(90_000);
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "walk-ins", status: "published", startInMinutes: IN_THREE_DAYS, audience: "public" });
    const list = new AttendeesPage(await pageAs(manager));

    // Before check-in opens there is no "Add walk-in".
    await list.goto(event.id);
    await expect(list.root()).toBeVisible();
    await expect(list.addWalkInButton()).toHaveCount(0);

    await startEventMinutesAgo(event.id, 10);
    await list.goto(event.id);
    const email = `e2e-walkin-${runId}-${randomUUID().slice(0, 8)}@${emailDomain()}`;
    emails.push(email);
    // "Keep me informed" needs an email.
    await list.addWalkInButton().click();
    await list.walkInDialog().getByTestId("walk-in-name").fill(`E2E Walker ${runId}`);
    await list.walkInDialog().getByTestId("walk-in-keep-informed").click();
    await list.walkInDialog().getByTestId("walk-in-submit").click();
    await expect(list.walkInDialog().getByTestId("walk-in-error")).toBeVisible();
    await list.walkInDialog().getByTestId("walk-in-email").fill(email);
    await list.walkInDialog().getByTestId("walk-in-places").selectOption("2");
    await list.walkInDialog().getByTestId("walk-in-submit").click();
    await expect(toastSuccess(list.page).last()).toBeVisible();
    await expect(list.walkInDialog()).toBeHidden();

    const { data: reg, error } = await adminClient()
      .from("event_registrations")
      .select("id, status, walk_in, places, arrived_places")
      .eq("event_id", event.id)
      .eq("walk_in", true)
      .single();
    expect(error).toBeNull();
    expect(reg).toMatchObject({ status: "attended", places: 2, arrived_places: 2 });
    await expect(list.rowWalkIn(reg!.id)).toBeVisible();
    await expect(list.walkInCount()).toHaveAttribute("data-count", "2");
    // Walk-ins are not booked places and have no check-in buttons.
    await expect(list.checkIn(reg!.id)).toHaveCount(0);

    // Kept informed only after confirming: the subscriber waits for the confirmation email.
    await waitForEmail({ template: "subscriber_confirm", to: email });
    const sub = await adminClient().from("subscribers").select("confirmed_at, source").eq("email", email).single();
    expect(sub.data).toEqual({ confirmed_at: null, source: "event_registration" });

    // Added by mistake: removed from the panel.
    await list.openRow(reg!.id);
    await list.panel().getByTestId("attendees-panel-remove-walk-in").click();
    await list.panel().getByTestId("attendees-panel-remove-walk-in-confirm").click();
    await expect(list.row(reg!.id)).toHaveCount(0);
    await expect(list.walkInCount()).toHaveCount(0);
    const gone = await adminClient().from("event_registrations").select("id").eq("id", reg!.id);
    expect(gone.data).toEqual([]);
  });
});
