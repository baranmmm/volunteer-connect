// Ticket types (PR A of ticket types): the organiser adds types and "Collect each person's name" in the event form,
// guests and members choose quantities and name every person, the confirmation email lists the tickets, and a type's
// capacity cannot go below the places booked. The database rules are covered by ticket-types-db.test.ts.
import { randomUUID } from "node:crypto";
import { test, expect, runId } from "../../fixtures/roles";
import { adminClient } from "../../api/SupabaseClient";
import { rpcAs } from "../../api/eventRequests";
import { linkFrom, waitForEmail } from "../../api/outbox";
import { emailDomain } from "../../setup/env";
import { EventPage } from "../../pages/EventPage";
import { GuestRegistrationForm } from "../../pages/public/GuestRegistrationForm";
import { GuestLinkPage } from "../../pages/public/GuestLinkPage";
import { useOwnClientIp } from "../../pages/public/clientIp";
import { AttendeesPage } from "../../pages/AttendeesPage";
import { MailingListPage } from "../../pages/MailingListPage";
import { addConfirmedGuest, occurrencesOf, startEventMinutesAgo } from "../../api/events";

const IN_FOUR_DAYS = 4 * 24 * 60;
type TicketType = { id: string; name: string; price_pence: number | null; capacity: number | null; counts_toward_capacity: boolean };
type Settings = { collect_names: boolean; types: TicketType[] };

async function setTickets(email: string, eventId: string, collectNames: boolean, types: Record<string, unknown>[]) {
  const { data, error } = await rpcAs<Settings>(email, "set_event_ticket_settings", {
    p_event: eventId,
    p_collect_names: collectNames,
    p_types: types,
  });
  expect(error).toBeNull();
  return data!;
}
async function ticketTypesOf(eventId: string) {
  const { data, error } = await adminClient()
    .from("event_ticket_types")
    .select("id, name, price_pence, capacity, counts_toward_capacity")
    .eq("event_id", eventId)
    .is("archived_at", null)
    .order("position");
  if (error) throw new Error(`read event_ticket_types: ${error.message}`);
  return data as TicketType[];
}

test.describe("Ticket types", () => {
  test("an organiser adds ticket types and per-person questions; a type's capacity cannot go below its bookings", async ({
    freshUser,
    freshEvent,
    pageAs,
  }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const member = await freshUser({ role: "volunteer" });
    const event = await freshEvent(manager, { label: "tickets form", status: "published", startInMinutes: IN_FOUR_DAYS, maxPlaces: 4 });
    const detail = new EventPage(await pageAs(manager));
    await detail.goto(event.id);
    await detail.editButton().click();
    const form = detail.form();
    await expect(form.root).toBeVisible();
    await form.addTicketType({ name: "Adult", price: "10", capacity: 5 });
    await form.addTicketType({ name: "Infant", countsTowardCapacity: false });
    await form.collectNames().click();
    await form.addQuestionOf({ label: "Dietary needs" });
    await form.question(0).getByTestId("event-questions-per-person").click();
    await form.publish();

    const types = await ticketTypesOf(event.id);
    expect(types.map((x) => [x.name, x.price_pence, x.capacity, x.counts_toward_capacity])).toEqual([
      ["Adult", 1000, 5, true],
      ["Infant", null, null, false],
    ]);
    const saved = await adminClient().from("events").select("collect_names").eq("id", event.id).single();
    expect(saved.data?.collect_names).toBe(true);
    const question = await adminClient().from("event_questions").select("per_person").eq("event_id", event.id).single();
    expect(question.data?.per_person).toBe(true);

    // Three adults booked: the capacity can no longer be lowered to two.
    const { error } = await rpcAs(member.email, "register_for_event", {
      p_event_id: event.id,
      p_tickets: { [types[0]!.id]: 3 },
      p_people: ["A", "B", "C"].map((name) => ({ name: `E2E ${name}`, ticket_type_id: types[0]!.id, answers: {} })),
    });
    expect(error).toBeNull();
    await detail.page.reload();
    await detail.editButton().click();
    await form.openSection("tickets");
    await expect(form.ticketType(0).getByTestId("ticket-types-booked")).toBeVisible();
    await form.ticketType(0).getByTestId("ticket-types-capacity").fill("2");
    await form.publishButton().click();
    await expect(form.ticketType(0).getByTestId("ticket-types-error")).toBeVisible();
    await expect(form.ticketsError()).toBeVisible();
    expect((await ticketTypesOf(event.id))[0]!.capacity).toBe(5);
  });

  test("a guest chooses tickets and names every person; the confirmation lists the tickets", async ({ page, freshUser, freshEvent }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, {
      label: "tickets guest",
      status: "published",
      startInMinutes: IN_FOUR_DAYS,
      audience: "public",
      maxPlaces: 4,
    });
    const settings = await setTickets(manager.email, event.id, true, [
      { name: "Adult", price_pence: 1000 },
      { name: "Child", counts_toward_capacity: false },
      { name: "Volunteer helper", members_only: true },
    ]);
    const [adult, child] = settings.types;
    const { data: questions, error } = await rpcAs<{ id: string }[]>(manager.email, "set_event_questions", {
      p_event: event.id,
      p_questions: [{ type: "short_text", label: "Dietary needs", required: true, per_person: true }],
    });
    expect(error).toBeNull();
    const diet = questions![0]!;

    await useOwnClientIp(page);
    const email = `e2e-guest-${runId}-t-${randomUUID().slice(0, 8)}@${emailDomain()}`;
    const form = new GuestRegistrationForm(page);
    await form.goto(event.id);
    // Members-only types never reach the guest form; without tickets the form asks for them.
    await expect(page.getByTestId("ticket-picker-type")).toHaveCount(2);
    await expect(form.places()).toHaveCount(0);
    await form.fill({ name: "E2E Guest Tickets", email });
    await form.submit().click();
    await expect(form.ticketError()).toBeVisible();

    await form.ticketQuantity(adult!.id).selectOption("2");
    await form.ticketQuantity(child!.id).selectOption("1");
    await expect(form.people()).toHaveCount(3);
    await expect(form.person(2)).toHaveAttribute("data-ticket-type-id", child!.id);
    const names = ["E2E Ada", "E2E Bo", "E2E Cy"];
    for (const [i, name] of names.entries()) {
      await form.person(i).getByTestId("booking-person-name").fill(name);
      await form.person(i).getByTestId("registration-question-input").fill(i === 2 ? "Milk only" : "None");
    }
    await form.submit().click();
    await expect(form.sent()).toBeVisible();

    const confirmEmail = await waitForEmail({ template: "guest_confirm", to: email });
    const link = new GuestLinkPage(page);
    await link.open(linkFrom(confirmEmail, "/e/confirm"));
    await link.confirmButton().click();
    await link.expectState("registered");
    const confirmed = await waitForEmail({ template: "registration_confirmed", to: email });
    expect(confirmed.captured.text).toContain("Tickets: 2 × Adult (£10.00), 1 × Child (Free)");

    const guest = await adminClient().from("event_guests").select("registration_id").eq("event_id", event.id).eq("email", email).single();
    const registrationId = guest.data!.registration_id;
    const reg = await adminClient().from("event_registrations").select("places, status").eq("id", registrationId).single();
    expect(reg.data).toEqual({ places: 3, status: "registered" });
    const people = await adminClient()
      .from("registration_people")
      .select("full_name, ticket_type_id, answers")
      .eq("registration_id", registrationId)
      .order("position");
    expect(people.data).toEqual([
      { full_name: "E2E Ada", ticket_type_id: adult!.id, answers: { [diet.id]: "None" } },
      { full_name: "E2E Bo", ticket_type_id: adult!.id, answers: { [diet.id]: "None" } },
      { full_name: "E2E Cy", ticket_type_id: child!.id, answers: { [diet.id]: "Milk only" } },
    ]);
    // The manage page (the cancel link) lists the tickets too.
    await link.open(linkFrom(confirmed, "/e/cancel"));
    await expect(link.tickets()).toContainText("2 × Adult (£10.00), 1 × Child (Free)");
  });

  test("a member books members-only tickets in the registration dialog and sees them on the event", async ({ freshUser, freshEvent, pageAs }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const member = await freshUser({ role: "volunteer" });
    const event = await freshEvent(manager, { label: "tickets member", status: "published", startInMinutes: IN_FOUR_DAYS, maxPlaces: 3 });
    const settings = await setTickets(manager.email, event.id, false, [
      { name: "Standard", price_pence: 500 },
      { name: "Member", members_only: true, max_per_booking: 2 },
    ]);
    const memberType = settings.types[1]!;
    const detail = new EventPage(await pageAs(member));
    await detail.goto(event.id);
    await detail.registerButton().click();
    await expect(detail.answersDialog()).toBeVisible();
    await detail.answersSubmit().click();
    await expect(detail.ticketError()).toBeVisible();
    // Max per booking for this type: 0..2.
    await expect(detail.ticketQuantity(memberType.id).locator("option")).toHaveCount(3);
    await detail.ticketQuantity(memberType.id).selectOption("2");
    await expect(detail.bookingPerson(0)).toHaveCount(0);
    await detail.answersSubmit().click();
    await expect(detail.answersDialog()).toBeHidden();
    await expect(detail.registrationStatus()).toHaveAttribute("data-status", "registered");
    await expect(detail.myTickets()).toContainText("2 × Member (Free)");
    const reg = await adminClient().from("event_registrations").select("places").eq("event_id", event.id).eq("user_id", member.id).single();
    expect(reg.data?.places).toBe(2);
  });
});

test.describe("Ticket types: recurring series", () => {
  test("ticket types set for all dates of a series reach the series and every upcoming date, without sales windows", async ({
    freshUser,
    freshSeries,
    pageAs,
  }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const day = new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString().slice(0, 10);
    const series = await freshSeries(manager, { label: "tickets series", startLocal: `${day}T18:00`, rule: "FREQ=WEEKLY;COUNT=3" });
    const dates = await occurrencesOf(series.mediaEventId);
    expect(dates).toHaveLength(3);
    const detail = new EventPage(await pageAs(manager));
    await detail.goto(dates[0]!.id);
    const form = await detail.editSeries("all");
    await form.addTicketType({ name: "Adult", price: "5", capacity: 20 });
    await expect(form.root.getByTestId("ticket-types-series-note")).toBeVisible();
    await expect(form.ticketType(0).getByTestId("ticket-types-sales-start")).toHaveCount(0);
    await form.publish();
    for (const id of [series.mediaEventId, ...dates.map((d) => d.id)]) {
      await expect
        .poll(async () => (await ticketTypesOf(id)).map((x) => [x.name, x.price_pence, x.capacity]))
        .toEqual([["Adult", 500, 20]]);
    }
  });
});

test.describe("Ticket types: attendees and segments", () => {
  const contactEmails: string[] = [];
  test.afterEach(async () => {
    if (contactEmails.length) await adminClient().from("subscribers").delete().in("email", contactEmails.splice(0));
  });

  test("the attendees page counts and filters by ticket type, checks a group in person by person and exports the people; a segment picks a ticket type", async ({
    freshUser,
    freshEvent,
    freshBranch,
    pageAs,
  }) => {
    test.setTimeout(120_000);
    const branch = await freshBranch("tickets");
    const manager = await freshUser({ role: "branch_manager", branch });
    const event = await freshEvent(manager, {
      label: "tickets attendees",
      status: "published",
      startInMinutes: IN_FOUR_DAYS,
      audience: "public",
      maxPlaces: 3,
      branchId: branch,
    });
    const settings = await setTickets(manager.email, event.id, true, [{ name: "Adult" }, { name: "Child", counts_toward_capacity: false }]);
    const [adult, child] = settings.types;
    const familyEmail = `e2e-guest-${runId}-tf-${randomUUID().slice(0, 8)}@${emailDomain()}`;
    const soloEmail = `e2e-guest-${runId}-ts-${randomUUID().slice(0, 8)}@${emailDomain()}`;
    const family = await addConfirmedGuest(event.id, {
      name: "E2E Family Booker",
      email: familyEmail,
      tickets: { [adult!.id]: 2, [child!.id]: 1 },
      people: [
        { name: "E2E Mum", ticket_type_id: adult!.id },
        { name: "E2E Dad", ticket_type_id: adult!.id },
        { name: "E2E Kid", ticket_type_id: child!.id },
      ],
    });
    const solo = await addConfirmedGuest(event.id, {
      name: "E2E Solo Booker",
      email: soloEmail,
      tickets: { [adult!.id]: 1 },
      people: [{ name: "E2E Solo", ticket_type_id: adult!.id }],
    });
    await startEventMinutesAgo(event.id, -60);

    const list = new AttendeesPage(await pageAs(manager));
    await list.goto(event.id);
    await expect(list.ticketSummary(adult!.id)).toHaveAttribute("data-booked", "3");
    await expect(list.ticketSummary(child!.id)).toHaveAttribute("data-booked", "1");
    await expect(list.rowTickets(family.registrationId)).toHaveText("2 × Adult, 1 × Child");
    // The Child count filters the table to the bookings holding a Child ticket.
    await list.ticketSummary(child!.id).click();
    await expect(list.rows()).toHaveCount(1);
    await expect(list.chip("tickets")).toBeVisible();
    await list.clearAll().click();
    // A named person is found by the search.
    await list.search().fill("E2E Kid");
    await expect(list.rows()).toHaveCount(1);
    await list.search().fill("");

    // Group check-in in the panel: Dad has not arrived yet.
    await list.openRow(family.registrationId);
    await expect(list.panelPeople()).toHaveCount(3);
    const group = list.panelGroupCheckIn();
    await group.locator('[data-testid="group-check-in-person"]').filter({ hasText: "E2E Dad" }).click();
    await group.getByTestId("group-check-in-submit").click();
    await expect(list.panelGroupCheckIn()).toHaveAttribute("data-arrived", "2");
    await expect(list.ticketSummary(child!.id)).toHaveAttribute("data-arrived", "1");
    await expect(list.ticketSummary(adult!.id)).toHaveAttribute("data-arrived", "1");
    await list.page.keyboard.press("Escape");
    await expect(list.rowArrived(family.registrationId)).toContainText("2");
    const reg = await adminClient().from("event_registrations").select("status, arrived_places").eq("id", family.registrationId).single();
    expect(reg.data).toEqual({ status: "attended", arrived_places: 2 });
    expect(solo.status).toBe("registered");

    const people = await list.downloadCsv(list.exportPeopleCsv());
    expect(people.text).toContain('"E2E Kid","Child","E2E Family Booker"');
    expect(people.text).toContain('"E2E Solo","Adult","E2E Solo Booker"');
    const bookings = await list.downloadCsv();
    expect(bookings.text).toContain('"ticket: Adult","ticket: Child"');

    // Mailing list: of the branch's two contacts, only the family booked a Child ticket.
    for (const email of [familyEmail, soloEmail]) {
      contactEmails.push(email);
      const { data, error } = await adminClient()
        .from("subscribers")
        .insert({ email, source: "event_registration", confirmed_at: new Date().toISOString() })
        .select("id")
        .single();
      if (error) throw new Error(`insert subscriber: ${error.message}`);
      const link = await adminClient().from("subscriber_branches").insert({ subscriber_id: data.id, branch_id: branch });
      if (link.error) throw new Error(`insert subscriber_branches: ${link.error.message}`);
    }
    const mailing = new MailingListPage(list.page);
    await mailing.goto();
    await mailing.expectTotal(2);
    await mailing.filterToggle().click();
    await list.page.getByTestId("mailing-filter-ticket-types-event").selectOption(event.id);
    await list.page.getByTestId("mailing-filter-ticket-types-type").selectOption(child!.id);
    await expect(list.page.getByTestId("mailing-filter-ticket-types-chip")).toContainText("Child");
    await mailing.expectTotal(1);

    // A saved segment shows the event and type names on its ticket-type chip.
    const segment = await rpcAs<{ id: string }>(manager.email, "save_mailing_segment", {
      p_id: null,
      p_name: "Child tickets",
      p_filter: { ticket_types: [child!.id] },
    });
    expect(segment.error).toBeNull();
    await mailing.tab("segments").click();
    await list.page.locator(`[data-testid="mailing-segment-row"][data-segment-id="${segment.data!.id}"]`).getByTestId("mailing-segment-edit").click();
    await expect(mailing.segmentDialog().getByTestId("mailing-segment-filter-ticket-types-chip")).toContainText(`${event.title}: Child`);
  });
});
