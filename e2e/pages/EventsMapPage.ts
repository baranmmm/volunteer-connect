import { expect, type Locator, type Page } from "@playwright/test";
import { APP_LOAD_TIMEOUT } from "./app";

/**
 * The public events map story on /events: the fixed dotted map of the United Kingdom (branch dots), the active
 * event's card, the timeline (one tick per event, cursor, Today) and Play.
 */
export class EventsMapPage {
  constructor(private readonly page: Page) {}

  /** The tall scroll section; data-active is the event index, data-mode "story" or "static" (reduced motion). */
  story(): Locator {
    return this.page.getByTestId("events-map");
  }

  /** The map's fixed box (its data-frame is the SVG frame). */
  canvas(): Locator {
    return this.page.getByTestId("events-map-canvas");
  }

  branch(branchId: string): Locator {
    return this.page.locator(`[data-testid="events-map-branch"][data-branch-id="${branchId}"]`);
  }

  activeBranches(): Locator {
    return this.page.locator('[data-testid="events-map-branch"][data-active="true"]');
  }

  /** The visible card (desktop: next to the dot; phones: below the map). */
  card(): Locator {
    return this.page.locator('[data-testid="events-map-card"]:visible');
  }

  ticks(): Locator {
    return this.page.getByTestId("events-map-timeline-tick");
  }

  tick(eventId: string): Locator {
    return this.page.locator(`[data-testid="events-map-timeline-tick"][data-event-id="${eventId}"]`);
  }

  slider(): Locator {
    return this.page.getByTestId("events-map-timeline-slider");
  }

  play(): Locator {
    return this.page.getByTestId("events-map-timeline-play");
  }

  async waitReady(mode: "story" | "static" = "story") {
    await expect(this.story()).toHaveAttribute("data-mode", mode, { timeout: APP_LOAD_TIMEOUT });
    // The timeline and the card are drawn (the story has its events).
    if (mode === "story") {
      await expect(this.ticks().first()).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
      await expect(this.card()).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    }
  }

  /** The active step index (data-active). */
  async active(): Promise<number> {
    return Number(await this.story().getAttribute("data-active"));
  }

  /**
   * Waits until the page stops scrolling (a smooth wheel scroll can still be moving): the scroll position is the same
   * for 10 animation frames in a row. Bounded by the expect timeout; no fixed sleep.
   */
  async waitScrollIdle() {
    await this.page.waitForFunction(
      () =>
        new Promise<boolean>((resolve) => {
          let last = window.scrollY;
          let same = 0;
          let frames = 0;
          const step = () => {
            frames += 1;
            same = window.scrollY === last ? same + 1 : 0;
            last = window.scrollY;
            if (same >= 10) resolve(true);
            else if (frames > 120) resolve(false);
            else requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        }),
      undefined,
      { timeout: APP_LOAD_TIMEOUT },
    );
  }

  /** Scrolls down in steps until the active step is at least `min` (at most `attempts` wheel steps). */
  async scrollUntilActiveAtLeast(min: number, attempts = 10) {
    for (let i = 0; i < attempts && (await this.active()) < min; i++) {
      await this.page.mouse.wheel(0, 600);
      await this.waitScrollIdle();
    }
    expect(await this.active(), `the active step after ${attempts} scroll steps`).toBeGreaterThanOrEqual(min);
  }

  /** Clicks an event's tick once the page is still, and waits until its card is the visible one. */
  async selectTick(eventId: string) {
    await this.waitScrollIdle();
    await this.tick(eventId).click();
    await expect(this.card()).toHaveAttribute("data-event-id", eventId);
  }

  /** The step index of an event (its tick's position). */
  async indexOf(eventId: string): Promise<number> {
    return Number(await this.tick(eventId).getAttribute("data-index"));
  }

  /** Selects an event with the keyboard on the timeline (exact even when ticks crowd on a phone). */
  async selectByKeyboard(eventId: string) {
    const target = await this.indexOf(eventId);
    await this.slider().focus();
    await this.page.keyboard.press("Home");
    for (let i = 0; i < target; i++) await this.page.keyboard.press("ArrowRight");
    await expect(this.story()).toHaveAttribute("data-active", String(target));
  }
}
