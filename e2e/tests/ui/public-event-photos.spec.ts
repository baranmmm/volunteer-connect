// Photos on the public event page (signed out): the ones the organiser ticked "Show in public gallery", under the
// description, as their 640/1280 px copies; lightbox with arrows, Escape and swipe. What the database function returns
// for drafts, members-only, cancelled and deleted events is covered by public-event-photos-db.test.ts.
import { randomUUID } from "node:crypto";
import { test, expect } from "../../fixtures/roles";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { adminClient } from "../../api/SupabaseClient";
import { copyNames, solidPng } from "../../api/images";
import { EventPage } from "../../pages/EventPage";

const IN_FOUR_DAYS = 4 * 24 * 60;

/** A photo of the event (service role), with its copies unless `copies` is false; returns its id. */
async function addPhoto(eventId: string, position: number, { ticked = true, copies = true } = {}) {
  const db = adminClient(), name = `${randomUUID()}.png`;
  const files = [name, ...(copies ? copyNames(name) : [])];
  for (const file of files) {
    const up = await db.storage.from("event-media").upload(`${eventId}/${file}`, solidPng(160, 120, [40 * position, 109, 156]), {
      contentType: file.endsWith(".webp") ? "image/webp" : "image/png",
    });
    if (up.error) throw new Error(`upload ${file}: ${up.error.message}`);
  }
  const { data, error } = await db
    .from("event_media")
    .insert({ event_id: eventId, storage_path: `${eventId}/${name}`, kind: "image", position, in_gallery: ticked, has_variants: copies, width: 1600, height: 1200 })
    .select("id")
    .single();
  if (error) throw new Error(`event_media: ${error.message}`);
  return data.id as string;
}

test.describe("Photos on the public event page", () => {
  test("only the ticked photos, as copies, under the description; lightbox with arrows, swipe and Escape", async ({ page, request, isMobile, freshUser, freshEvent, pageAs }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "public photos", status: "published", startInMinutes: IN_FOUR_DAYS, audience: "public" });
    // Position 1 is not ticked; position 4 has no copies, so only its original could be shown.
    const hidden = await addPhoto(event.id, 1, { ticked: false });
    const first = await addPhoto(event.id, 2);
    const second = await addPhoto(event.id, 3);
    const original = await addPhoto(event.id, 4, { copies: false });

    // In the HTML already, without any link to an original of these photos.
    const html = await (await request.get(`/events/${event.id}`)).text();
    expect(html).toContain(`data-photo-id="${first}"`);
    for (const id of [hidden, original]) expect(html).not.toContain(id);

    await page.goto(`/events/${event.id}`);
    const photos = page.getByTestId("public-event-photo");
    await expect(photos).toHaveCount(2, { timeout: APP_LOAD_TIMEOUT });
    expect(await photos.evaluateAll((list) => list.map((p) => p.getAttribute("data-photo-id")))).toEqual([first, second]);
    const thumb = photos.first().getByRole("img");
    await expect(thumb).toHaveAttribute("loading", "lazy");
    await expect(thumb).toHaveAttribute("src", /\/object\/sign\/event-media\/.+\.w640\.webp\?token=/);
    await photos.first().scrollIntoViewIfNeeded();
    await expect.poll(() => thumb.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

    const lightbox = page.getByTestId("public-event-lightbox");
    // The thumbnails are server-rendered: they answer once the page is interactive.
    await expect(async () => {
      await photos.first().click({ timeout: 1000 });
      await expect(lightbox).toBeVisible({ timeout: 1000 });
    }).toPass();
    await expect(lightbox).toHaveAttribute("data-photo-id", first);
    const large = lightbox.getByRole("img");
    await expect(large).toHaveAttribute("src", /\.w1280\.webp\?token=/);
    await expect(large).toHaveAttribute("srcset", /^\S+\.w640\.webp\?\S+ 640w, \S+\.w1280\.webp\?\S+ 1280w$/);
    await page.getByTestId("public-event-lightbox-next").click();
    await expect(lightbox).toHaveAttribute("data-photo-id", second);
    await page.keyboard.press("ArrowLeft");
    await expect(lightbox).toHaveAttribute("data-photo-id", first);
    if (isMobile) {
      // A real touch swipe to the left.
      const size = page.viewportSize()!, y = size.height / 2;
      const touch = await page.context().newCDPSession(page);
      const at = (x: number) => [{ x, y }];
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(size.width * 0.75) });
      for (const part of [0.6, 0.45, 0.3]) await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(size.width * part) });
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect(lightbox).toHaveAttribute("data-photo-id", second);
    }
    await page.keyboard.press("Escape");
    await expect(lightbox).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Members see every photo of the event, ticked or not.
    const member = new EventPage(await pageAs(manager));
    await member.goto(event.id);
    await expect(member.page.getByTestId("event-detail-image")).toHaveCount(5);

    // Unticked photos leave the page; without any there is no gallery.
    const off = await adminClient().from("event_media").update({ in_gallery: false }).eq("event_id", event.id);
    expect(off.error).toBeNull();
    await page.reload();
    await expect(page.getByTestId("public-event-detail")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("public-event-photos")).toHaveCount(0);
  });
});
