// Date, time and place under the title (member and public event pages, EN and TR), the venue map with its Google
// Maps buttons, and the date line and badge on the /events cards.
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../../fixtures/roles";
import { LanguageSwitcher } from "../../pages/components/LanguageSwitcher";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { adminClient } from "../../api/SupabaseClient";
import { copyNames, solidPng } from "../../api/images";
import { randomUUID } from "node:crypto";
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

/** The small map is a square of about the given size (240 px on desktop, 160 px on phones), never full width. */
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

/** `upper` ends above where `lower` starts on the page. */
async function expectAbove(upper: Locator, lower: Locator) {
  const a = (await upper.boundingBox())!;
  const b = (await lower.boundingBox())!;
  expect(a.y + a.height).toBeLessThanOrEqual(b.y + 1);
}

/** Every row of the photos runs from the grid's left edge to its right edge: no empty slot. */
async function expectFullRows(grid: Locator, photos: Locator, label: string) {
  const box = (await grid.boundingBox())!;
  const rows = new Map<number, { left: number; right: number }>();
  for (const p of await photos.all()) {
    const b = (await p.boundingBox())!;
    const key = Math.round(b.y);
    const row = rows.get(key) ?? { left: Infinity, right: -Infinity };
    rows.set(key, { left: Math.min(row.left, b.x), right: Math.max(row.right, b.x + b.width) });
  }
  for (const row of rows.values()) {
    expect(Math.abs(row.left - box.x), label).toBeLessThanOrEqual(2);
    expect(Math.abs(row.right - (box.x + box.width)), label).toBeLessThanOrEqual(2);
  }
}

/** A gallery photo of the event (service role) with its copies, ticked "Show in public gallery". */
async function addGalleryPhoto(eventId: string, position: number) {
  const db = adminClient(), name = `${randomUUID()}.png`;
  for (const file of [name, ...copyNames(name)]) {
    const up = await db.storage.from("event-media").upload(`${eventId}/${file}`, solidPng(160, 120, [40 * position, 109, 156]), {
      contentType: file.endsWith(".webp") ? "image/webp" : "image/png",
    });
    expect(up.error).toBeNull();
  }
  const { error } = await db
    .from("event_media")
    .insert({ event_id: eventId, storage_path: `${eventId}/${name}`, kind: "image", position, in_gallery: true, has_variants: true, width: 1600, height: 1200 });
  expect(error).toBeNull();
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
    await expectSmallSquare(map, isMobile ? 160 : 240);
    // Order: title, cover, key info card, then the rest (the description below the card).
    await expect(page.getByTestId("public-event-image")).toBeVisible();
    await expectAbove(page.getByRole("heading", { level: 1 }), page.getByTestId("public-event-image"));
    await expectAbove(page.getByTestId("public-event-image"), info);
    await expect(info.getByTestId("event-venue-map-link")).toHaveAttribute("href", `https://www.google.com/maps/search/?api=1&query=${QUERY}`);
    await expect(info.getByTestId("event-map-open")).toBeVisible();
    // No ArcGIS key in e2e: no Map / Satellite toggle, the map tiles and their credit.
    await expect(map.getByTestId("event-venue-map-layer")).toHaveCount(0);
    await expect(map).toHaveAttribute("data-layer", "map");
    // The branch line and Share are in the card, under the venue and its buttons.
    await expect(info.getByTestId("public-event-branch")).toContainText("Medway");
    await expect(info.getByTestId("event-share-button")).toBeVisible();
    await expect(page.getByTestId("event-share-button")).toHaveCount(1);
    await expectAbove(info.getByTestId("event-map-directions"), info.getByTestId("public-event-branch"));
    await expectAbove(info.getByTestId("public-event-branch"), info.getByTestId("event-share-button"));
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
    await expectSmallSquare(map, isMobile ? 160 : 240);
    // No cover or photos: the card sits directly under the title block.
    await expect(page.getByTestId("event-detail-gallery")).toHaveCount(0);
    expect(await info.evaluate((el) => el.previousElementSibling?.tagName)).toBe("HEADER");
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
    // With a cover, the member page shows the photos first, then the key info card.
    await expectAbove(page.getByTestId("event-detail-gallery"), page.getByTestId("event-key-info"));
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

  test("order with a cover and gallery photos: title, cover, photos, key info card, then the rest (public and member pages)", async ({ page, pageAs, freshUser, freshEvent }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "key info order", status: "published", startInMinutes: 7 * 24 * 60, audience: "public" });
    await placeVenue(event.id);
    for (const position of [1, 2, 3]) await addGalleryPhoto(event.id, position);

    await page.goto(`/events/${event.id}`);
    const info = page.getByTestId("event-key-info");
    await expect(info).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("public-event-photo")).toHaveCount(3);
    await expectAbove(page.getByRole("heading", { level: 1 }), page.getByTestId("public-event-image"));
    await expectAbove(page.getByTestId("public-event-image"), page.getByTestId("public-event-photos"));
    await expectAbove(page.getByTestId("public-event-photos"), info);
    await expect(info.getByTestId("public-event-branch")).toBeVisible();
    await expect(info.getByTestId("event-share-button")).toBeVisible();
    await expectAbove(info, page.getByTestId("public-event-sign-in"));

    const member = await pageAs(manager);
    await member.goto(`/events/${event.id}`);
    const card = member.getByTestId("event-key-info");
    await expect(card).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    // The cover and the three photos, all in the gallery above the card.
    await expect(member.getByTestId("event-detail-image")).toHaveCount(4);
    await expectAbove(member.getByRole("heading", { level: 1 }), member.getByTestId("event-detail-gallery"));
    await expectAbove(member.getByTestId("event-detail-image").last(), card);
    // Branch and Share in the member page's card too, nowhere else.
    await expect(card.getByTestId("event-detail-branch")).toContainText("Medway");
    await expect(card.getByTestId("event-share-actions")).toBeVisible();
    await expect(member.getByTestId("event-share-button")).toHaveCount(1);
  });

  test("gallery grid: 1 to 6 photos fill their rows with no empty slot (public gallery and the member page)", async ({ page, pageAs, freshUser, freshEvent }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "gallery grid", status: "published", startInMinutes: 7 * 24 * 60, audience: "public" });
    const member = await pageAs(manager);
    for (let count = 1; count <= 6; count++) {
      await addGalleryPhoto(event.id, count);
      await page.goto(`/events/${event.id}`);
      const photos = page.getByTestId("public-event-photo");
      await expect(photos).toHaveCount(count, { timeout: APP_LOAD_TIMEOUT });
      await expectFullRows(page.getByTestId("public-event-photos").locator("ul"), photos, `public ${count}`);
      // The member page: the cover on top, then the same layout.
      await member.goto(`/events/${event.id}`);
      const images = member.getByTestId("event-detail-image");
      await expect(images).toHaveCount(count + 1, { timeout: APP_LOAD_TIMEOUT });
      await expectFullRows(member.getByTestId("event-detail-gallery").locator("> div"), images, `member ${count}`);
    }
  });

  test("event form: at most 6 photos ticked for the public gallery besides the cover", async ({ pageAs, freshUser, freshEvent }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "gallery limit", status: "published", startInMinutes: 7 * 24 * 60, audience: "public" });
    for (const position of [1, 2, 3, 4, 5, 6]) await addGalleryPhoto(event.id, position);
    const { error } = await adminClient().from("event_media").update({ in_gallery: false }).eq("event_id", event.id).eq("position", 6);
    expect(error).toBeNull();
    await addGalleryPhoto(event.id, 7);
    // Now: the cover, photos 1-5 and 7 ticked (6 besides the cover), photo 6 not.
    const page = await pageAs(manager);
    const detail = new EventPage(page);
    await detail.goto(event.id);
    await detail.editButton().click();
    const form = detail.form();
    await form.openSection("files");
    await expect(form.fileItems()).toHaveCount(8);
    const sixth = form.galleryTick(6);
    await sixth.click();
    await expect(page.getByTestId("toast-error")).toBeVisible();
    await expect(sixth).toHaveAttribute("aria-checked", "false");
    await form.galleryTick(1).click();
    await expect(form.galleryTick(1)).toHaveAttribute("aria-checked", "false");
    await sixth.click();
    await expect(sixth).toHaveAttribute("aria-checked", "true");
  });
});
