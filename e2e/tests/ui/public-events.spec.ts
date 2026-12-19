// Public events without signing in (/events, /events/:id) and the event audience in the form.
import { test, expect, runId } from "../../fixtures/roles";
import { TINY_PNG, createTempBranch, deleteTempBranch } from "../../api/eventRequests";
import { AuthPage } from "../../pages/AuthPage";
import { LanguageSwitcher } from "../../pages/components/LanguageSwitcher";
import { BranchFilter } from "../../pages/components/BranchFilter";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { userPassword } from "../../setup/env";
import { EventFormDialog } from "../../pages/components/EventFormDialog";
import { EVENT_TITLE_PREFIX, deleteEvents } from "../../api/events";
import { MEETING_TITLE_PREFIX, createMeetingAs, inDays } from "../../api/work";
import { adminClient } from "../../api/SupabaseClient";
import { copyNames, jpegSize, solidPng, storedEventObjects } from "../../api/images";

const londonDay = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(Date.now() + days * 86400000));

test.describe("Public events (signed out)", () => {
  test("the list shows public events only; branch filter in the URL; detail without the online link; Register leads to sign-in and back", { tag: "@smoke" }, async ({ browser, freshUser, freshEvent, seed }) => {
    // A long flow (list, filter, subscribe, detail, sign-in and back): 45 s was too short on phones under CI load.
    test.setTimeout(120_000);
    const manager = await freshUser({ role: "branch_manager" });
    const online = await freshEvent(manager, { label: "public online", status: "published", startInMinutes: 4 * 24 * 60, audience: "public", onlineUrl: "https://meet.example.org/e2e-public-room" });
    const members = await freshEvent(manager, { label: "public members", status: "published", startInMinutes: 4 * 24 * 60 });
    const context = await browser.newContext(); // no session
    const page = await context.newPage();
    await page.goto("/events");
    await expect(page.getByTestId("public-events-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    const card = page.locator(`[data-testid="public-event-card"][data-event-id="${online.id}"]`);
    await expect(card).toBeVisible();
    await expect(page.locator(`[data-testid="public-event-card"][data-event-id="${members.id}"]`)).toHaveCount(0);
    // Branch filter: one button (All branches by default); Brighton only hides the Medway event; the choice is in the
    // URL and remembered on this device; All branches brings it back.
    const filter = new BranchFilter(page);
    await expect(filter.summary()).toHaveText("All branches");
    await filter.choose([{ id: seed.branches.Brighton, name: "Brighton" }]);
    await expect(page).toHaveURL(/[?&]branches=brighton(&|$)/);
    await expect(filter.summary()).toHaveText("Brighton");
    await expect(card).toHaveCount(0);
    await page.goto("/events");
    await expect(page).toHaveURL(/[?&]branches=brighton(&|$)/, { timeout: APP_LOAD_TIMEOUT });
    await expect(card).toHaveCount(0);
    // Older links (?branch=) still work.
    await page.goto("/events?branch=medway");
    await expect(filter.summary()).toHaveText("Medway", { timeout: APP_LOAD_TIMEOUT });
    await expect(card).toBeVisible();
    await filter.open();
    await filter.all().click();
    await filter.apply();
    await expect(filter.summary()).toHaveText("All branches");
    await expect(page).not.toHaveURL(/branches=/);
    await expect(card).toBeVisible();
    // Subscribe: webcal link with the same filter.
    await page.getByTestId("public-events-subscribe").click();
    await expect(page.getByTestId("public-events-subscribe-webcal")).toHaveAttribute("href", /^webcal:\/\/.+\/api\/ics/);
    // The subscribe popover covers the list on phones: close it before opening an event.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("public-events-subscribe-webcal")).toBeHidden();
    // Detail: only public fields; the online link never appears.
    await card.getByRole("link").click();
    const detail = page.getByTestId("public-event-detail");
    await expect(detail).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("public-event-online")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("e2e-public-room");
    await page.getByTestId("public-event-sign-in").click();
    await expect(page).toHaveURL(new RegExp(`/sign-in\\?redirect=%2Fevents%2F${online.id}`));
    await new AuthPage(page).signIn(seed.users.volunteerMedway.email, userPassword());
    await expect(page).toHaveURL(new RegExp(`/events/${online.id}$`), { timeout: APP_LOAD_TIMEOUT });
    await expect(page.getByTestId("event-public-badge")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await context.close();
  });

  test("the member box says Sign in / Giriş yap like Create account; the guest form has the only Register button", async ({ page, freshUser, freshEvent }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const event = await freshEvent(manager, { label: "public sign in", status: "published", startInMinutes: 4 * 24 * 60, audience: "public" });
    await page.goto(`/events/${event.id}`);
    const language = new LanguageSwitcher(page);
    const signIn = page.getByTestId("public-event-sign-in"), create = page.getByTestId("public-event-create-account");
    const detail = page.getByTestId("public-event-detail");
    for (const [lang, signInText, registerText] of [["en", "Sign in", "Register"], ["tr", "Giriş yap", "Kaydol"]] as const) {
      // Server-rendered: the switch answers once the page is interactive.
      await expect(async () => {
        await language.toggle(lang).click();
        await language.expectLanguage(lang);
      }).toPass({ timeout: APP_LOAD_TIMEOUT });
      await expect(signIn).toHaveText(signInText);
      expect(await signIn.getAttribute("class")).toBe(await create.getAttribute("class"));
      await expect(page.getByTestId("guest-form-submit")).toHaveText(registerText);
      await expect(detail.getByRole("button", { name: registerText, exact: true })).toHaveCount(1);
      await expect(detail.getByRole("link", { name: registerText, exact: true })).toHaveCount(0);
    }
    await signIn.click();
    await expect(page).toHaveURL(new RegExp(`/sign-in\\?redirect=%2Fevents%2F${event.id}`));
  });

  test("server-rendered HTML (no JavaScript) has the content and link previews, never the online link", async ({ request, freshUser, freshEvent }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const link = `https://meet.example.org/e2e-ssr-room-${runId}`;
    const event = await freshEvent(manager, { label: "ssr preview", status: "published", startInMinutes: 5 * 24 * 60, audience: "public", onlineUrl: link });
    const members = await freshEvent(manager, { label: "ssr members", status: "published", startInMinutes: 5 * 24 * 60 });
    const meta = (html: string, key: string) => new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`).exec(html)?.[1];

    const res = await request.get(`/events/${event.id}`);
    expect(res.status()).toBe(200);
    // Signed image links in the page: never stored by a cache.
    expect(res.headers()["cache-control"]).toMatch(/no-store/);
    const html = await res.text();
    expect(html).toContain(`data-event-id="${event.id}"`);
    expect(meta(html, "og:title")).toContain("ssr preview");
    expect(meta(html, "og:description")).toBeTruthy();
    expect(meta(html, "twitter:card")).toBe("summary_large_image");
    const image = meta(html, "og:image");
    expect(image).toMatch(new RegExp(`^https?://[^/]+/api/public/event-image/${event.id}\\.jpg$`));
    expect(html).toMatch(/<link rel="canonical" href="[^"]+\/events\//);
    expect(html).toMatch(/<script type="application\/ld\+json">\{[^<]*"@type":"Event"/);
    expect(html, "the online link never reaches the HTML").not.toContain("e2e-ssr-room");

    // The preview image is served through the app (stable URL), only for a public event.
    const cover = await request.get(new URL(image!).pathname);
    expect(cover.status()).toBe(200);
    expect(cover.headers()["content-type"]).toMatch(/^image\//);
    expect(cover.headers()["cache-control"]).toMatch(/public, max-age=\d+/);
    for (const path of [members.id, `${members.id}.jpg`, "not-an-id.jpg"])
      expect((await request.get(`/api/public/event-image/${path}`)).status(), path).toBe(404);

    // /events: the list, the hero and the landing sections in the HTML, its own preview; signed links, so no-store.
    const list = await request.get("/events");
    expect(list.headers()["cache-control"]).toMatch(/no-store/);
    const listHtml = await list.text();
    expect(listHtml).toContain('data-testid="landing-page"');
    expect(listHtml).toContain('data-testid="landing-hero"');
    expect(listHtml).toContain('data-testid="public-events-list"');
    expect(meta(listHtml, "og:title")).toContain("Events");
    expect(meta(listHtml, "og:image")).toMatch(/^https?:\/\//);
    expect(listHtml).toMatch(/<link rel="canonical" href="[^"]+\/events"/);
    expect(listHtml).not.toContain("e2e-ssr-room");

    // The home page: its own title, fixed preview image and canonical address (its own hero, not the events one).
    const home = await (await request.get("/")).text();
    expect(meta(home, "og:title")).toContain("Dialogue Society");
    expect(meta(home, "og:image")).toMatch(/^https?:\/\/[^"]+\/auth\/join-preview\.jpg$/);
    expect(home).toMatch(/<link rel="canonical" href="https?:\/\/[^/"]+\/"/);
    expect(home).toContain('data-testid="home-hero"');
    expect(home).not.toContain('data-testid="landing-hero"');
  });

  test("a very long branch name does not make the page scroll sideways (phones: taps would miss)", async ({ browser, seed }) => {
    // The QA database is shared with parallel shards, so the branch lives only for this check and is deleted at once.
    const id = await createTempBranch(seed.regionId, runId, "Averyverylongbranchnamewithoutanyspacesthatmustnotwidenthepublicevents page");
    try {
      const context = await browser.newContext(); // no session
      const page = await context.newPage();
      await page.goto("/events");
      // In the branch list (found by search), and as the button's summary once chosen.
      const filter = new BranchFilter(page);
      await filter.open();
      await filter.search().fill("Averyverylong");
      await expect(filter.branch(id)).toBeVisible();
      await expect(filter.panel().getByTestId("events-branch-filter-option")).toHaveCount(1);
      const panelBox = (await filter.panel().boundingBox())!;
      expect(panelBox.x + panelBox.width, "the list stays on the screen").toBeLessThanOrEqual(page.viewportSize()!.width + 1);
      await filter.branch(id).click();
      await filter.apply();
      await expect(filter.summary()).toContainText("Averyverylong");
      const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(sideways, "no sideways scrolling").toBeLessThanOrEqual(0);
      await context.close();
    } finally {
      await deleteTempBranch(id, seed.branches.Medway);
    }
  });

  test("a meeting's calendar entry is never public: not on /events, not by id, not in the ICS feed", async ({ browser, freshUser, request }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const meetingId = await createMeetingAs(manager, { scope: "branch", branch_id: manager.branchId, title: `${MEETING_TITLE_PREFIX}${runId} public-${Date.now()}`, starts_at: inDays(4), ends_at: inDays(4, 1) });
    const { data } = await adminClient().from("meetings").select("event_id").eq("id", meetingId).single();
    const eventId = data!.event_id as string;
    const context = await browser.newContext(); // no session
    const page = await context.newPage();
    await page.goto("/events");
    await expect(page.getByTestId("public-events-page")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(page.locator(`[data-event-id="${eventId}"]`)).toHaveCount(0);
    await page.goto(`/events/${eventId}`);
    await expect(page.getByTestId("public-event-not-found")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await context.close();
    const ics = await request.get("/api/ics");
    expect(ics.status()).toBe(200);
    expect(await ics.text()).not.toContain(eventId);
  });

  test("a members-only event is not shown publicly by id", async ({ browser, freshUser, freshEvent }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const members = await freshEvent(manager, { label: "hidden", status: "published", startInMinutes: 4 * 24 * 60 });
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`/events/${members.id}`);
    await expect(page.getByTestId("public-event-not-found")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await context.close();
  });
});

test.describe("Event audience", () => {
  test("a manager publishes a public event from the form: Public badge for members, listed on the public page", async ({ browser, freshUser, pageAs }) => {
    const manager = await freshUser({ role: "branch_manager" });
    const page = await pageAs(manager);
    await page.goto("/calendar?view=list");
    await page.getByTestId("calendar-create-event-button").click({ timeout: APP_LOAD_TIMEOUT });
    const form = new EventFormDialog(page);
    const title = `${EVENT_TITLE_PREFIX}public-form-${Date.now()}`;
    await form.title().fill(title);
    await form.location().fill("E2E Public Hall");
    await form.setStart(`${londonDay(5)}T18:00`);
    await form.openSection("audience");
    await page.getByTestId("event-form-audience").click();
    await page.getByTestId("event-form-audience-option-public").click();
    // A public event needs a cover image to be published. Large enough for both resized copies (640 and 1280 px).
    await form.attachImage("cover.png", solidPng(1600, 900));
    await form.publish();
    await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
    const id = new URL(page.url()).pathname.split("/").pop()!;
    try {
      // The detail header (the calendar list behind the closing form can briefly show the event's card too).
      await expect(page.getByTestId("event-detail-title")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
      await expect(page.getByTestId("event-public-badge").first()).toBeVisible();
      // The upload stored both copies next to the cover and flagged the row.
      const media = await adminClient().from("event_media").select("storage_path, has_variants, width, height").eq("event_id", id);
      expect(media.data).toHaveLength(1);
      const cover = media.data![0]!;
      expect(cover).toMatchObject({ has_variants: true, width: 1600, height: 900 });
      const name = cover.storage_path.split("/").pop()!;
      expect(await storedEventObjects(id)).toEqual([name, ...copyNames(name)].sort());
      const context = await browser.newContext();
      const anon = await context.newPage();
      await anon.goto(`/events/${id}`);
      await expect(anon.getByTestId("public-event-detail")).toHaveAttribute("data-event-id", id, { timeout: APP_LOAD_TIMEOUT });
      // The cover offers the copies through srcset (5-minute signed links, as for the original).
      const image = anon.getByTestId("public-event-image");
      await expect(image).toHaveAttribute("srcset", / 640w, .+ 1280w, .+ 1600w$/);
      await expect(image).toHaveAttribute("sizes", /.+/);
      const srcset = (await image.getAttribute("srcset"))!;
      expect(srcset).toContain("/storage/v1/object/sign/event-media/");
      expect(srcset).toContain(".w640.webp?token=");
      // Link previews get that cover as a JPEG of the stated size; addresses shared before still serve the stored WebP.
      const html = await (await anon.request.get(`/events/${id}`)).text();
      const meta = (key: string) => new RegExp(`<meta property="${key}" content="([^"]*)"`).exec(html)?.[1];
      expect([meta("og:image:width"), meta("og:image:height")]).toEqual(["1280", "720"]);
      const preview = await anon.request.get(new URL(meta("og:image")!).pathname);
      expect(preview.headers()["content-type"]).toBe("image/jpeg");
      expect(preview.headers()["cache-control"]).toContain("max-age=86400");
      expect(jpegSize(await preview.body())).toEqual({ width: 1280, height: 720 });
      const stored = await anon.request.get(`/api/public/event-image/${id}`);
      expect(stored.headers()["content-type"]).toBe("image/webp");
      await context.close();
    } finally {
      await deleteEvents([id]);
    }
  });
});
