// QR check-in: the QR code in a guest's confirmation email (an image served by /api/public/ticket-qr) and on a member's
// event page, and Scan mode on the attendees page (here a shared volunteer; the camera is unavailable in tests, so the
// codes are typed). Each scan shows checked in, already checked in or not found. The server checks the signature, the
// attendee list access and the right to check in (mark_attendance).
import { randomUUID } from "node:crypto";
import { test, expect, runId } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { addConfirmedGuest, startEventMinutesAgo } from "../../api/events";
import { registerAs } from "../../api/registrations";
import { appPathFrom, linkFrom, triggerScheduledRun, waitForEmail } from "../../api/outbox";
import { emailDomain } from "../../setup/env";
import { EventPage } from "../../pages/EventPage";
import { AttendeesPage } from "../../pages/AttendeesPage";

const IN_THREE_DAYS = 3 * 24 * 60;
const guestEmail = () => `e2e-guest-${runId}-qr-${randomUUID().slice(0, 8)}@${emailDomain()}`;

async function statusOf(id: string) {
  const { data, error } = await adminClient().from("event_registrations").select("status").eq("id", id).single();
  if (error) throw new Error(`read registration: ${error.message}`);
  return data.status as string;
}

test.describe("QR check-in", () => {
  test("codes in the guest's email and on the member's event page; a shared volunteer scans them after the start: checked in, already checked in, not found", async ({ freshUser, freshEvent, pageAs }) => {
    test.setTimeout(120_000);
    const manager = await freshUser({ role: "branch_manager" });
    const member = await freshUser({ role: "volunteer" });
    const helper = await freshUser({ role: "volunteer" });
    const event = await freshEvent(manager, { label: "qr check-in", status: "published", startInMinutes: IN_THREE_DAYS, audience: "public", maxPlaces: 2 });
    const mine = await registerAs(member.email, event.id);
    const guest = await addConfirmedGuest(event.id, { name: `E2E QR Guest ${runId}`, email: guestEmail(), places: 2 });
    const leaver = await addConfirmedGuest(event.id, { name: `E2E QR Leaver ${runId}`, email: guestEmail() });

    // The guests' confirmation emails carry the QR image; the image is served only for a correctly signed code.
    await triggerScheduledRun();
    const confirmed = await waitForEmail({ template: "registration_confirmed", registrationId: guest.registrationId });
    expect(confirmed.captured.html).toContain("/api/public/ticket-qr?t=");
    const qrPath = appPathFrom(confirmed, "/api/public/ticket-qr");
    const guestCode = new URL(linkFrom(confirmed, "/api/public/ticket-qr")).searchParams.get("t")!;
    expect(guestCode.startsWith(`${guest.registrationId}.`)).toBe(true);
    const leaverEmail = await waitForEmail({ template: "registration_confirmed", registrationId: leaver.registrationId });
    const leaverCode = new URL(linkFrom(leaverEmail, "/api/public/ticket-qr")).searchParams.get("t")!;

    const memberPage = await pageAs(member);
    const image = await memberPage.request.get(qrPath);
    expect(image.status()).toBe(200);
    expect(image.headers()["content-type"]).toBe("image/gif");
    const forged = await memberPage.request.get(qrPath.replace(/t=[^&]+/, `t=${guest.registrationId}.${"A".repeat(32)}`));
    expect(forged.status()).toBe(404);

    // The member's own code on the event page.
    const detail = new EventPage(memberPage);
    await detail.goto(event.id);
    await detail.checkInQrButton().click();
    await expect(detail.checkInQr().locator("svg")).toBeVisible();
    const memberCode = (await detail.checkInQr().getAttribute("data-code"))!;
    expect(memberCode.startsWith(`${mine.registration_id}.`)).toBe(true);

    // Before the start there is no Scan button; the Branch Manager shares the list with a volunteer.
    const managerList = new AttendeesPage(await pageAs(manager));
    await managerList.goto(event.id);
    await expect(managerList.list()).toBeVisible();
    await expect(managerList.scanButton()).toHaveCount(0);
    await managerList.shareWith(helper);

    const cancel = await adminClient().rpc("guest_cancel", { p_registration: leaver.registrationId });
    if (cancel.error) throw new Error(`guest_cancel: ${cancel.error.message}`);
    await startEventMinutesAgo(event.id, 5);

    const list = new AttendeesPage(await pageAs(helper));
    await list.goto(event.id);
    await expect(list.root()).toHaveAttribute("data-access", "shared");
    await list.scanButton().click();
    await expect(list.scanDialog()).toBeVisible();

    let result = await list.scanCode(memberCode);
    await expect(result).toHaveAttribute("data-result", "checked_in");
    await expect(result.getByTestId("attendees-scan-result-name")).toHaveText(member.fullName);
    expect(await statusOf(mine.registration_id)).toBe("attended");

    result = await list.scanCode(memberCode);
    await expect(result).toHaveAttribute("data-result", "already");

    result = await list.scanCode(` ${guestCode} `);
    await expect(result).toHaveAttribute("data-result", "checked_in");
    await expect(result.getByTestId("attendees-scan-result-name")).toHaveText(`E2E QR Guest ${runId}`);
    expect(await statusOf(guest.registrationId)).toBe("attended");

    result = await list.scanCode(leaverCode);
    await expect(result).toHaveAttribute("data-result", "not_found");
    await expect(result).toHaveAttribute("data-reason", "cancelled");

    result = await list.scanCode(`${mine.registration_id}.${"B".repeat(32)}`);
    await expect(result).toHaveAttribute("data-result", "not_found");
    await expect(result).toHaveAttribute("data-reason", "invalid");

    // The table behind the dialog shows the check-ins.
    await list.page.keyboard.press("Escape");
    await expect(list.row(mine.registration_id)).toHaveAttribute("data-status", "attended");
    await expect(list.row(guest.registrationId)).toHaveAttribute("data-status", "attended");
  });
});
