// "Duplicate" (managers only) on the event page and on the cards of the Calendar and /events: the create form filled
// from the event, without dates; saved as a new draft with its own cover. Registrations and other files stay behind.
import type { Page } from "@playwright/test";
import { test, expect } from "../../fixtures/roles";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { adminClient } from "../../api/SupabaseClient";
import { rpcAs } from "../../api/eventRequests";
import { addCoverImageAs, deleteEvents, eventPayload } from "../../api/events";
import { storedEventObjects } from "../../api/images";
import { EventPage } from "../../pages/EventPage";

const IN_FOUR_DAYS = 4 * 24 * 60;
const COPIED = "title, description, location, organizer, category, audience, scope, branch_id, capacity, max_places, registration_enabled, location_type, collect_names";

async function rows<T>(table: string, columns: string, eventId: string) {
  const { data, error } = await adminClient().from(table).select(columns).eq("event_id", eventId);
  if (error) throw new Error(`read ${table}: ${error.message}`);
  return data as T[];
}
async function eventRow(id: string, columns: string) {
  const { data, error } = await adminClient().from("events").select(columns).eq("id", id).single();
  if (error) throw new Error(`read event ${id}: ${error.message}`);
  return data as unknown as Record<string, unknown>;
}
/** The ids of the other events with this title (the copies). */
async function copiesOf(event: { id: string; title: string }) {
  const { data, error } = await adminClient().from("events").select("id").eq("title", event.title).neq("id", event.id);
  if (error) throw new Error(`copies of ${event.title}: ${error.message}`);
  return data.map((e) => e.id as string);
}
const cardButton = (page: Page, id: string) => page.locator(`[data-testid="event-card-duplicate-button"][data-event-id="${id}"]`);

test.describe("Duplicate an event", () => {
  test("from the event page: everything but the dates, registrations and files, as a new draft", async ({ freshUser, freshBranch, freshEvent, pageAs }) => {
    test.setTimeout(120_000);
    const branch = await freshBranch("duplicate");
    const manager = await freshUser({ role: "branch_manager", branch });
    const member = await freshUser({ role: "volunteer", branch });
    const spec = { status: "published", startInMinutes: IN_FOUR_DAYS, audience: "public", capacity: 40, maxPlaces: 3 } as const;
    const event = await freshEvent(manager, { ...spec, label: "duplicate me" });
    const details = { ...eventPayload({ ...spec, title: event.title, branchId: manager.branchId! }), description: "An evening of conversation.", category: "dinner", organizer: "E2E Organiser" };
    expect((await rpcAs(manager.email, "update_event", { _event: event.id, _data: details })).error).toBeNull();
    const tickets = await rpcAs(manager.email, "set_event_ticket_settings", {
      p_event: event.id,
      p_collect_names: false,
      p_types: [{ name: "Adult", price_pence: 1000, capacity: 30 }, { name: "Infant", counts_toward_capacity: false }],
    });
    expect(tickets.error).toBeNull();
    const asked = await rpcAs(manager.email, "set_event_questions", { p_event: event.id, p_questions: [{ type: "short_text", label: "Dietary needs", required: false }] });
    expect(asked.error).toBeNull();
    // A second image: only the cover (the first one) goes along.
    await addCoverImageAs(manager.email, event.id);
    const adult = (await rows<{ id: string; name: string }>("event_ticket_types", "id, name", event.id)).find((x) => x.name === "Adult")!;
    const booked = await rpcAs(member.email, "register_for_event", { p_event_id: event.id, p_tickets: { [adult.id]: 1 } });
    expect(booked.error).toBeNull();
    const before = await eventRow(event.id, "*");
    const filesBefore = await storedEventObjects(event.id);

    const page = await pageAs(manager);
    const detail = new EventPage(page);
    await detail.goto(event.id);
    await page.getByTestId("event-duplicate-button").click();
    const form = detail.form();
    await expect(form.root.getByTestId("event-form-duplicate-note")).toBeVisible();
    await expect(form.title()).toHaveValue(event.title);
    await expect(form.startDate()).toHaveValue("");
    await expect(form.endDate()).toHaveValue("");
    await form.openSection("files");
    await expect(form.fileItems()).toHaveCount(1);
    // Publishing asks for a date first.
    await form.publishButton().click();
    await expect(form.startDate()).toHaveAttribute("aria-invalid", "true");
    expect(await copiesOf(event)).toEqual([]);
    await form.saveDraft();

    let copy = "";
    try {
      await expect.poll(() => copiesOf(event)).toHaveLength(1);
      copy = (await copiesOf(event))[0]!;
      await expect(page).toHaveURL(new RegExp(`/events/${copy}$`));
      expect(await eventRow(copy, COPIED)).toEqual(await eventRow(event.id, COPIED));
      expect(await eventRow(copy, "status, start_at, end_at, start_date, end_date")).toEqual({ status: "draft", start_at: null, end_at: null, start_date: null, end_date: null });
      const types = (await rows<{ name: string; price_pence: number | null; capacity: number | null; counts_toward_capacity: boolean; position: number }>("event_ticket_types", "name, price_pence, capacity, counts_toward_capacity, position", copy)).sort((a, b) => a.position - b.position);
      expect(types.map((x) => [x.name, x.price_pence, x.capacity, x.counts_toward_capacity])).toEqual([["Adult", 1000, 30, true], ["Infant", null, null, false]]);
      expect(await rows("event_questions", "label, type", copy)).toEqual([{ label: "Dietary needs", type: "short_text" }]);
      expect(await rows("event_registrations", "id", copy)).toEqual([]);
      // Its own cover file, in its own folder; the original is untouched.
      const media = await rows<{ kind: string; storage_path: string }>("event_media", "kind, storage_path", copy);
      expect(media).toEqual([{ kind: "image", storage_path: expect.stringMatching(new RegExp(`^${copy}/`)) }]);
      expect(await storedEventObjects(copy)).toContain(media[0]!.storage_path.split("/").pop());
      expect(await eventRow(event.id, "*")).toEqual(before);
      expect(await storedEventObjects(event.id)).toEqual(filesBefore);
      expect(await rows("event_registrations", "id", event.id)).toHaveLength(1);
    } finally {
      await deleteEvents(copy ? [copy] : await copiesOf(event));
    }
  });

  test("from the cards of the Calendar and /events; volunteers are not offered it", { tag: "@smoke" }, async ({ freshUser, freshBranch, freshEvent, pageAs }) => {
    test.setTimeout(120_000);
    const branch = await freshBranch("duplicate-cards");
    const manager = await freshUser({ role: "branch_manager", branch });
    const member = await freshUser({ role: "volunteer", branch });
    const event = await freshEvent(manager, { label: "duplicate card", status: "published", startInMinutes: IN_FOUR_DAYS, audience: "public" });

    const page = await pageAs(manager);
    const form = new EventPage(page).form();
    await page.goto("/calendar?view=list");
    await cardButton(page, event.id).click({ timeout: APP_LOAD_TIMEOUT });
    await expect(form.title()).toHaveValue(event.title);
    await expect(form.startDate()).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(form.root).toHaveCount(0);
    expect(await copiesOf(event)).toEqual([]);

    // /events: the draft stays on the page, under Drafts.
    await page.goto("/events");
    await cardButton(page, event.id).click({ timeout: APP_LOAD_TIMEOUT });
    await expect(form.title()).toHaveValue(event.title);
    try {
      await form.saveDraft();
      await expect(page).toHaveURL(/\/events(\?|$)/);
      const [copy] = await copiesOf(event);
      await page.getByTestId("events-manage-drafts").click();
      await expect(page.locator(`[data-testid="event-card"][data-event-id="${copy}"]`)).toBeVisible();
      await expect(cardButton(page, copy!)).toBeVisible();
    } finally {
      await deleteEvents(await copiesOf(event));
    }

    const volunteer = await pageAs(member);
    await volunteer.goto("/calendar?view=list");
    await expect(volunteer.locator(`[data-testid="event-card"][data-event-id="${event.id}"]`)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(volunteer.getByTestId("event-card-duplicate-button")).toHaveCount(0);
    await volunteer.goto("/events");
    await expect(volunteer.locator(`[data-testid="public-event-card"][data-event-id="${event.id}"]`)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(volunteer.getByTestId("event-card-duplicate-button")).toHaveCount(0);
    await new EventPage(volunteer).goto(event.id);
    await expect(volunteer.getByTestId("event-duplicate-button")).toHaveCount(0);
  });
});
