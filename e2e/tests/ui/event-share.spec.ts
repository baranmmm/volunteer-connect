// Sharing public events: the Share menu on the member and the public event page (links, Copy link, the phone's share
// sheet), the "Your event is live" dialog after publishing (Calendar, /events, a draft), and the link-preview tags with
// and without `?src=`. Fresh managers in a temporary branch; events go with their creator at teardown.
import type { Page } from "@playwright/test";
import { test, expect } from "../../fixtures/roles";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { adminClient } from "../../api/SupabaseClient";
import { EVENT_TITLE_PREFIX, TINY_PNG } from "../../api/events";
import { EventPage } from "../../pages/EventPage";
import { EventFormDialog } from "../../pages/components/EventFormDialog";

const DAY = 24 * 60;
const londonDay = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(Date.now() + days * 86400000));
const HOSTS = { whatsapp: "wa.me", facebook: "www.facebook.com", x: "x.com", linkedin: "www.linkedin.com", email: "" } as const;

type ShareWindow = Window & { __shared?: ShareData[]; __copied?: string[] };
/** Records what the page copies and shares; `sheet`: whether this browser has a share sheet. */
async function stubSharing(page: Page, sheet: boolean) {
  await page.addInitScript((hasSheet) => {
    const w = window as unknown as { __shared: ShareData[]; __copied: string[] };
    w.__shared = [];
    w.__copied = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void w.__copied.push(text) } });
    Object.defineProperty(navigator, "share", { configurable: true, value: hasSheet ? async (data: ShareData) => void w.__shared.push(data) : undefined });
  }, sheet);
}
const shared = (page: Page) => page.evaluate(() => (window as ShareWindow).__shared ?? []);
const copied = (page: Page) => page.evaluate(() => (window as ShareWindow).__copied ?? []);

/** The five links inside `root` carry the guest page with their own `src`; WhatsApp, X and email also the title. */
async function expectShareLinks(root: ReturnType<Page["getByTestId"]>, event: { id: string; title: string }) {
  for (const [target, host] of Object.entries(HOSTS)) {
    const href = (await root.getByTestId(`event-share-${target}`).getAttribute("href"))!;
    const decoded = decodeURIComponent(href);
    expect(decoded, target).toMatch(new RegExp(`https?://[^/]+/events/${event.id}\\?src=${target}`));
    if (host) expect(new URL(href).host).toBe(host);
    else expect(href).toMatch(/^mailto:\?subject=/);
    if (target === "whatsapp" || target === "x" || target === "email") {
      expect(decoded, target).toContain(event.title);
      expect(decoded, target).toMatch(/\d{2}:\d{2}/);
    }
  }
}

async function fillPublicEvent(page: Page, title: string) {
  const form = new EventFormDialog(page);
  await form.title().fill(title);
  await form.location().fill("E2E Share Hall");
  await form.setStart(`${londonDay(6)}T18:00`);
  await form.choosePublic();
  await form.attachImage("cover.png", TINY_PNG);
  return form;
}
async function eventByTitle(title: string) {
  const { data, error } = await adminClient().from("events").select("id, title, status, audience").eq("title", title).single();
  if (error) throw new Error(`event "${title}": ${error.message}`);
  return data as { id: string; title: string; status: string; audience: string };
}

test.describe("Share a public event", () => {
  test("the Share menu on the member and the public page: five links, Copy link; not on drafts, members-only or cancelled events", { tag: "@smoke" }, async ({ browser, freshUser, freshBranch, freshEvent, pageAs }) => {
    test.setTimeout(120_000);
    const branch = await freshBranch("share");
    const manager = await freshUser({ role: "branch_manager", branch });
    const open = await freshEvent(manager, { label: "share public", status: "published", startInMinutes: 3 * DAY, audience: "public" });
    const members = await freshEvent(manager, { label: "share members", status: "published", startInMinutes: 3 * DAY });
    const draft = await freshEvent(manager, { label: "share draft", status: "draft", startInMinutes: 3 * DAY, audience: "public" });
    const cancelled = await freshEvent(manager, { label: "share cancelled", status: "published", startInMinutes: 3 * DAY, audience: "public", cancelled: true });

    const page = await pageAs(manager);
    await stubSharing(page, false);
    const context = await browser.newContext();
    const visitor = await context.newPage();
    await stubSharing(visitor, false);
    for (const [p, ready] of [[page, "event-detail"], [visitor, "public-event-detail"]] as const) {
      await p.goto(`/events/${open.id}`);
      await expect(p.getByTestId(ready)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
      const menu = p.getByTestId("event-share-menu");
      // The public page is server-rendered: the button answers once the page is interactive.
      await expect(async () => {
        if (!(await menu.isVisible())) await p.getByTestId("event-share-button").click();
        await expect(menu).toBeVisible({ timeout: 1000 });
      }).toPass();
      await expectShareLinks(menu, open);
      await menu.getByTestId("event-share-copy").click();
      await expect(p.getByTestId("toast-success").last()).toHaveText(/Link copied|Bağlantı kopyalandı/);
      expect(await copied(p)).toEqual([expect.stringMatching(new RegExp(`^https?://[^/]+/events/${open.id}\\?src=copy$`))]);
    }
    // The shared link opens the page, whatever its src.
    for (const src of ["whatsapp", "facebook", "%3Cscript%3E"]) {
      await visitor.goto(`/events/${open.id}?src=${src}`);
      await expect(visitor.getByTestId("public-event-detail")).toHaveAttribute("data-event-id", open.id);
    }
    await visitor.goto(`/events/${cancelled.id}`);
    await expect(visitor.getByTestId("public-event-cancelled").or(visitor.getByTestId("public-event-not-found"))).toBeVisible();
    await expect(visitor.getByTestId("event-share-button")).toHaveCount(0);
    await context.close();
    for (const event of [members, draft, cancelled]) {
      await page.goto(`/events/${event.id}`);
      await expect(page.getByTestId("event-detail")).toHaveAttribute("data-event-id", event.id, { timeout: APP_LOAD_TIMEOUT });
      await expect(page.getByTestId("event-share-button")).toHaveCount(0);
    }
  });

  test("phones: the Share button opens the phone's share sheet, not the menu", async ({ isMobile, freshUser, freshBranch, freshEvent, pageAs }) => {
    test.skip(!isMobile, "the share sheet is for phones");
    const branch = await freshBranch("share-phone");
    const manager = await freshUser({ role: "branch_manager", branch });
    const open = await freshEvent(manager, { label: "share sheet", status: "published", startInMinutes: 3 * DAY, audience: "public" });
    const page = await pageAs(manager);
    await stubSharing(page, true);
    await page.goto(`/events/${open.id}`);
    const button = page.getByTestId("event-share-button");
    await expect(button).toHaveAttribute("data-native", "true", { timeout: APP_LOAD_TIMEOUT });
    await button.tap();
    await expect.poll(() => shared(page)).toHaveLength(1);
    const [data] = await shared(page);
    expect(data!.title).toBe(open.title);
    expect(data!.text).toContain(open.title);
    expect(data!.url).toMatch(new RegExp(`/events/${open.id}\\?src=share$`));
    await expect(page.getByTestId("event-share-menu")).toHaveCount(0);
  });

  test("'Your event is live' after publishing a public event from the Calendar, from /events and from a draft; not for drafts", async ({ freshUser, freshBranch, pageAs }) => {
    test.setTimeout(150_000);
    const branch = await freshBranch("share-live");
    const manager = await freshUser({ role: "branch_manager", branch });
    const page = await pageAs(manager);
    await stubSharing(page, false);
    const dialog = page.getByTestId("event-live-dialog");
    const stamp = Date.now();

    // Calendar: the page moves on to the event; the dialog stays.
    await page.goto("/calendar?view=list");
    await page.getByTestId("calendar-create-event-button").click({ timeout: APP_LOAD_TIMEOUT });
    const first = `${EVENT_TITLE_PREFIX}live-calendar-${stamp}`;
    await (await fillPublicEvent(page, first)).publish({ keepLiveDialog: true });
    const event = await eventByTitle(first);
    await expect(page).toHaveURL(new RegExp(`/events/${event.id}$`));
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("event-live-title")).toHaveText(first);
    await expectShareLinks(dialog, event);
    await dialog.getByTestId("event-share-copy").click();
    await expect.poll(() => copied(page)).toEqual([expect.stringMatching(new RegExp(`/events/${event.id}\\?src=copy$`))]);
    await dialog.getByTestId("event-live-close").click();
    await expect(dialog).toHaveCount(0);
    // Editing an event that is already live does not ask again.
    const detail = new EventPage(page);
    await detail.editButton().click();
    await expect(detail.form().root).toBeVisible();
    await detail.form().publish({ keepLiveDialog: true });
    await expect(page.getByTestId("toast-success").last()).toBeVisible();
    await expect(dialog).toHaveCount(0);

    // /events: a draft shows no dialog; publishing it does.
    await page.goto("/events");
    await page.getByTestId("events-create-event-button").click({ timeout: APP_LOAD_TIMEOUT });
    const second = `${EVENT_TITLE_PREFIX}live-events-${stamp}`;
    const form = await fillPublicEvent(page, second);
    await form.saveDraft();
    const draft = await eventByTitle(second);
    expect(draft).toMatchObject({ status: "draft", audience: "public" });
    await expect(page.getByTestId("events-manage-drafts")).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await page.goto(`/events/${draft.id}?edit=true`);
    await expect(detail.form().root).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await detail.form().publish({ keepLiveDialog: true });
    await expect(dialog.getByTestId("event-live-title")).toHaveText(second);
    await dialog.getByTestId("event-live-close").click();

    // /events: a public event published there at once.
    await page.goto("/events");
    await page.getByTestId("events-create-event-button").click({ timeout: APP_LOAD_TIMEOUT });
    const third = `${EVENT_TITLE_PREFIX}live-direct-${stamp}`;
    await (await fillPublicEvent(page, third)).publish({ keepLiveDialog: true });
    await expect(dialog.getByTestId("event-live-title")).toHaveText(third);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    const listed = await eventByTitle(third);
    await expect(page.locator(`[data-testid="public-event-card"][data-event-id="${listed.id}"]`)).toBeVisible();
  });

  test("link previews: the same tags with and without ?src=, the cover, and the default photo as a JPEG", async ({ request, isMobile, freshUser, freshEvent }) => {
    test.skip(isMobile, "the HTML is the same for every device");
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "share preview", status: "published", startInMinutes: 3 * DAY, audience: "public" });
    const meta = (html: string, key: string) => new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`).exec(html)?.[1];
    const agents = ["WhatsApp/2.23.20.0", "facebookexternalhit/1.1", "Twitterbot/1.0", "LinkedInBot/1.0"];
    for (const agent of agents) {
      const res = await request.get(`/events/${event.id}?src=whatsapp`, { headers: { "User-Agent": agent }, maxRedirects: 0 });
      expect(res.status(), agent).toBe(200);
      const html = await res.text();
      expect(meta(html, "og:title"), agent).toContain("share preview");
      expect(meta(html, "og:description"), agent).toMatch(/\d{4}, \d{2}:\d{2}/);
      expect(meta(html, "og:url"), agent).toMatch(new RegExp(`/events/${event.id}$`));
      expect(meta(html, "og:image"), agent).toMatch(new RegExp(`/api/public/event-image/${event.id}\\.jpg$`));
      expect(meta(html, "twitter:card"), agent).toBe("summary_large_image");
      // The whole page is in the HTML, Share included (nothing on it needs the browser to render).
      expect(html, agent).toContain('data-testid="event-share-button"');
      expect(html, agent).toContain(`data-event-id="${event.id}"`);
    }
    // Without a cover (removed behind the app's back; the form asks for one): the default photo.
    const removed = await adminClient().from("event_media").delete().eq("event_id", event.id);
    expect(removed.error).toBeNull();
    const html = await (await request.get(`/events/${event.id}`)).text();
    const image = meta(html, "og:image")!;
    expect(image).toMatch(/^https?:\/\/[^/]+\/auth\/join-preview\.jpg$/);
    expect(meta(html, "og:image:width")).toBe("1200");
    expect(meta(html, "og:image:height")).toBe("630");
    for (const path of [new URL(image).pathname, "/auth/signin-preview.jpg"]) {
      const photo = await request.get(path);
      expect(photo.status(), path).toBe(200);
      expect(photo.headers()["content-type"], path).toContain("image/jpeg");
      expect((await photo.body()).length, path).toBeLessThan(300_000);
    }
  });
});
