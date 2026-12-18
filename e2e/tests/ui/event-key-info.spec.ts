// Date, time and place under the title (member and public event pages, EN and TR), the venue map with its Google
// Maps buttons, and the date line and badge on the /events cards.
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../../fixtures/roles";
import { LanguageSwitcher } from "../../pages/components/LanguageSwitcher";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { adminClient } from "../../api/SupabaseClient";
import { EventPage } from "../../pages/EventPage";
import { CalendarPage } from "../../pages/CalendarPage";

const VENUE = "E2E Community Hall";
const ADDRESS = "402 Holloway Road, London N7 6PZ";
const QUERY = encodeURIComponent(`${VENUE}, ${ADDRESS}`);
const londonDay = (days: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(Date.now() + days * 86400000));
const fullDate = (day: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long", year: "numeric" })
    .format(new Date(`${day}T12:00:00Z`))
    .replace(/^(\p{L}+),\s/u, "$1 ");

/** The venue with its address on a second line, and a located point (as geocoding on save would store it). */
async function placeVenue(id: string) {
  const { error } = await adminClient()
    .from("events")
    .update({ location: `${VENUE}\n${ADDRESS}`, latitude: 51.5513, longitude: -0.1137 })
    .eq("id", id);
  expect(error).toBeNull();
}

/** The small map is a square of about the given size (160 px on desktop, 120 px on phones), never full width. */
async function expectSmallSquare(map: Locator, size: number) {
  const box = (await map.boundingBox())!;
  expect(Math.abs(box.width - size)).toBeLessThanOrEqual(2);
  expect(Math.abs(box.height - size)).toBeLessThanOrEqual(2);
}

/** The test id of the nearest element carrying one, at the centre of the locator's box: what the user would tap. */
async function topTestIdAt(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  return page.evaluate(
    ([x, y]) => document.elementFromPoint(x!, y!)?.closest("[data-testid]")?.getAttribute("data-testid") ?? null,
    [box.x + box.width / 2, box.y + box.height / 2],
  );
}

test.describe("Event key info and venue map", () => {
  test("public page: date, time and venue under the title in EN and TR, the map and the Google Maps buttons; cards show the date and venue", async ({ page, freshUser, freshEvent, isMobile }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const day = londonDay(9);
    const event = await freshEvent(manager, { label: "key info public", status: "published", startLocal: `${day}T17:30`, durationMinutes: 180, audience: "public" });
    await placeVenue(event.id);
    await page.goto(`/events/${event.id}`);
    const info = page.getByTestId("event-key-info");
    await expect(info).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(info.getByTestId("event-key-date")).toHaveText(fullDate(day, "en-GB"));
    await expect(info.getByTestId("event-key-time")).toContainText("17:30 to 20:30");
    await expect(info.getByTestId("event-key-venue")).toHaveText(VENUE);
    await expect(info.getByTestId("event-key-address")).toHaveText(ADDRESS);
    // One small square map inside the key info card (none further down), loaded lazily with one pin and no zoom
    // buttons; a tap on it opens Google Maps. The buttons sit in the card too and carry the encoded address.
    const map = info.getByTestId("event-venue-map");
    await expect(map.locator(".leaflet-marker-icon")).toHaveCount(1, { timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("event-venue-map")).toHaveCount(1);
    await expect(map.locator(".leaflet-control-zoom")).toHaveCount(0);
    await expectSmallSquare(map, isMobile ? 120 : 160);
    await expect(info.getByTestId("event-venue-map-link")).toHaveAttribute("href", `https://www.google.com/maps/search/?api=1&query=${QUERY}`);
    await expect(info.getByTestId("event-map-open")).toBeVisible();
    await expect(page.getByTestId("event-map-open")).toHaveAttribute("href", `https://www.google.com/maps/search/?api=1&query=${QUERY}`);
    await expect(page.getByTestId("event-map-directions")).toHaveAttribute("href", `https://www.google.com/maps/dir/?api=1&destination=${QUERY}`);
    // Turkish.
    const language = new LanguageSwitcher(page);
    await expect(async () => {
      await language.toggle("tr").click();
      await language.expectLanguage("tr");
    }).toPass({ timeout: APP_LOAD_TIMEOUT });
    await expect(info.getByTestId("event-key-date")).toHaveText(fullDate(day, "tr-TR"));
    await expect(info.getByTestId("event-key-time")).toContainText("17:30 – 20:30");
    await expect(page.getByTestId("event-map-directions")).toContainText("Yol tarifi");
    // The /events card: a date badge, and the date, time and venue name on their own lines.
    await page.goto("/events?branches=medway");
    const card = page.locator(`[data-testid="public-event-card"][data-event-id="${event.id}"]`);
    await expect(card).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(card.getByTestId("event-date-badge")).toBeVisible();
    await expect(card.getByTestId("event-card-when")).toContainText("17:30 – 20:30");
    await expect(card.getByTestId("event-card-location")).toHaveText(VENUE);
  });

  test("public page: online and TBA events have no map and no Google Maps buttons", async ({ page, freshUser, freshEvent }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const online = await freshEvent(manager, { label: "key info online", status: "published", startInMinutes: 6 * 24 * 60, audience: "public", onlineUrl: "https://meet.example.org/e2e-key-info" });
    const tba = await freshEvent(manager, { label: "key info tba", status: "published", startInMinutes: 6 * 24 * 60, audience: "public", locationTba: true });
    await page.goto(`/events/${online.id}`);
    await expect(page.getByTestId("public-event-online")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("event-key-date")).toBeVisible();
    await expect(page.getByTestId("event-location-map")).toHaveCount(0);
    await page.goto(`/events/${tba.id}`);
    await expect(page.getByTestId("public-event-location")).toHaveAttribute("data-tba", "true", { timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("event-location-map")).toHaveCount(0);
    await expect(page.getByTestId("event-map-open")).toHaveCount(0);
  });

  test("member page: key info with Add to calendar next to the date, the map and buttons; Turkish; online and TBA without a map", async ({ pageAs, freshUser, freshEvent, isMobile }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const day = londonDay(8);
    const event = await freshEvent(manager, { label: "key info member", status: "published", startLocal: `${day}T17:30`, durationMinutes: 180 });
    const online = await freshEvent(manager, { label: "key info member online", status: "published", startInMinutes: 6 * 24 * 60, onlineUrl: "https://meet.example.org/e2e-key-info-member" });
    const tba = await freshEvent(manager, { label: "key info member tba", status: "published", startInMinutes: 6 * 24 * 60, locationTba: true });
    await placeVenue(event.id);
    const page = await pageAs("volunteerMedway", { language: "en" });
    await page.goto(`/events/${event.id}`);
    const info = page.getByTestId("event-key-info");
    await expect(info).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(info.getByTestId("event-key-date")).toHaveText(fullDate(day, "en-GB"));
    await expect(info.getByTestId("event-key-time")).toContainText("17:30 to 20:30");
    await expect(info.getByTestId("event-detail-location-link")).toContainText(VENUE);
    await expect(info.getByTestId("event-add-to-calendar-button")).toBeVisible();
    const map = info.getByTestId("event-venue-map");
    await expect(map.locator(".leaflet-marker-icon")).toHaveCount(1, { timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("event-venue-map")).toHaveCount(1);
    await expect(map.locator(".leaflet-control-zoom")).toHaveCount(0);
    await expectSmallSquare(map, isMobile ? 120 : 160);
    await expect(info.getByTestId("event-map-open")).toHaveAttribute("href", `https://www.google.com/maps/search/?api=1&query=${QUERY}`);

    await page.goto(`/events/${online.id}`);
    await expect(page.getByTestId("event-detail-online-link")).toHaveAttribute("href", "https://meet.example.org/e2e-key-info-member", { timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("event-location-map")).toHaveCount(0);
    await page.goto(`/events/${tba.id}`);
    await expect(page.getByTestId("event-detail-location-tba")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("event-location-map")).toHaveCount(0);

    // A member whose saved language is Turkish (the profile language wins over the device).
    const turkish = await pageAs(await freshUser({ language: "tr" }), { language: "tr" });
    await turkish.goto(`/events/${event.id}`);
    await expect(turkish.getByTestId("event-key-date")).toHaveText(fullDate(day, "tr-TR"), { timeout: APP_LOAD_TIMEOUT });
    await expect(turkish.getByTestId("event-key-time")).toContainText("17:30 – 20:30");
    await expect(turkish.getByTestId("event-map-open")).toContainText("Google Haritalar'da aç");
  });

  test("event form: searching finds the venue; picking fills venue, address, postcode and pin; the pages show the full address (EN and TR)", async ({ browser, pageAs, freshUser, freshEvent }) => {
    // The e2e app server answers the search from a fixture (PLACES_PROVIDER=fixture): no calls to Photon.
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "venue search", status: "published", startInMinutes: 7 * 24 * 60, audience: "public" });
    // A located venue, so the page's own map is drawn under the dialog.
    await placeVenue(event.id);
    const page = await pageAs(manager);
    const detail = new EventPage(page);
    await detail.goto(event.id);
    const pageMap = page.getByTestId("event-venue-map");
    await expect(pageMap.locator(".leaflet-marker-icon")).toHaveCount(1, { timeout: APP_LOAD_TIMEOUT });
    await detail.editButton().click();
    const form = detail.form();
    await expect(form.venueSearch()).toBeVisible();
    // The page's map stays under the open dialog.
    expect(await topTestIdAt(page, pageMap)).not.toBe("event-venue-map");
    // No result: a hint, and the fields stay for typing by hand; a failing provider says search is unavailable.
    await form.venueSearch().fill("zznone hall");
    await expect(form.venueSearchNone()).toHaveAttribute("data-reason", "none");
    await form.venueSearch().fill("zzfail hall");
    await expect(form.venueSearchNone()).toHaveAttribute("data-reason", "unavailable");
    await form.venueSearch().fill("cathedral");
    await expect(form.venueSuggestions()).toHaveCount(2);
    await form.venueSuggestions().first().click();
    await expect(form.location()).toHaveValue("Rochester Cathedral");
    await expect(form.address()).toHaveValue("Boley Hill, Rochester, ME1 1SX");
    await expect(form.postcode()).toHaveValue("ME1 1SX");
    await expect(form.pinMap().locator(".leaflet-marker-icon")).toHaveCount(1, { timeout: APP_LOAD_TIMEOUT });
    // The form's map stays inside the dialog's width, and the suggestions open over it.
    await form.pinMap().scrollIntoViewIfNeeded();
    const dialogBox = (await form.root.boundingBox())!;
    const pinBox = (await form.pinMap().boundingBox())!;
    expect(pinBox.x).toBeGreaterThanOrEqual(dialogBox.x - 1);
    expect(pinBox.x + pinBox.width).toBeLessThanOrEqual(dialogBox.x + dialogBox.width + 1);
    await form.venueSearch().scrollIntoViewIfNeeded();
    await form.venueSearch().fill("cathedra");
    await expect(form.venueSuggestions()).toHaveCount(2);
    expect(await topTestIdAt(page, form.venueSuggestions().last())).toBe("event-form-venue-suggestion");
    await form.venueSuggestions().first().click();
    await expect(form.venueSuggestions()).toHaveCount(0);
    await form.publish();
    await expect(page.getByTestId("event-key-venue")).toHaveText("Rochester Cathedral", { timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("event-key-address")).toHaveText("Boley Hill, Rochester, ME1 1SX");
    // The picked point is stored (not the postcode's centre).
    const { data } = await adminClient().from("events").select("location, postcode, latitude, longitude").eq("id", event.id).single();
    expect(data).toEqual({ location: "Rochester Cathedral, Boley Hill, Rochester, ME1 1SX", postcode: "ME1 1SX", latitude: 51.3891, longitude: 0.5034 });

    const context = await browser.newContext();
    const visitor = await context.newPage();
    await visitor.goto(`/events/${event.id}`);
    await expect(visitor.getByTestId("event-key-venue")).toHaveText("Rochester Cathedral", { timeout: APP_LOAD_TIMEOUT });
    await expect(visitor.getByTestId("event-key-address")).toHaveText("Boley Hill, Rochester, ME1 1SX");
    const language = new LanguageSwitcher(visitor);
    await expect(async () => {
      await language.toggle("tr").click();
      await language.expectLanguage("tr");
    }).toPass({ timeout: APP_LOAD_TIMEOUT });
    await expect(visitor.getByTestId("event-map-open")).toContainText("Google Haritalar'da aç");
    await expect(visitor.getByTestId("event-key-address")).toHaveText("Boley Hill, Rochester, ME1 1SX");
    await context.close();
  });

  test("Calendar month entries: a hover tooltip with date, time and venue on desktop; a tap or click opens the event page", async ({ pageAs, freshUser, freshEvent, isMobile }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const day = londonDay(1);
    const event = await freshEvent(manager, { label: "key info month", status: "published", startLocal: `${day}T17:30`, durationMinutes: 180 });
    await placeVenue(event.id);
    const page = await pageAs("volunteerMedway", { language: "en" });
    const calendar = new CalendarPage(page);
    await calendar.goto("month");
    // Tomorrow can be in the next month.
    if (day.slice(0, 7) !== londonDay(0).slice(0, 7)) await page.getByTestId("calendar-month-next").click();
    const entry = calendar.card("month", event.id);
    await expect(entry).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    const tooltip = page.getByTestId("calendar-entry-tooltip");
    if (!isMobile) {
      await entry.hover();
      await expect(tooltip).toBeVisible();
      await expect(tooltip).toContainText(fullDate(day, "en-GB"));
      await expect(tooltip).toContainText("17:30 to 20:30");
      await expect(tooltip).toContainText(VENUE);
      await expect(tooltip).toContainText(ADDRESS);
      await entry.click();
    } else {
      await entry.tap();
    }
    await expect(page).toHaveURL(new RegExp(`/events/${event.id}$`), { timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("event-key-info")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(tooltip).toHaveCount(0);
  });
});
