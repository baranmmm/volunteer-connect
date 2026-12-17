import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/toast", () => ({ toast: toasts }));
import "@/lib/i18n";
import { ShareEventMenu } from "@/components/events/ShareEvent";
import { EventLiveDialog } from "@/components/events/EventLiveDialog";
import { setLiveEvent } from "@/lib/live-event";
import {
  eventShareContent,
  eventShareUrl,
  isShareable,
  shareHref,
  shareSourceParam,
} from "@/lib/event-share";
import { eventsHome, rememberEventsHome } from "@/lib/events-home";

const event = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Tea & talk: 100% open",
  start_at: "2099-07-01T17:30:00Z",
  end_at: "2099-07-01T19:30:00Z",
  all_day: false,
  start_date: null,
  end_date: null,
};
const content = eventShareContent(event, "en-GB", "All day");
const param = (href: string, key: string) => new URL(href).searchParams.get(key);

/** A phone (coarse pointer) with or without the share sheet. */
function phone(share?: (data: ShareData) => Promise<void>) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: true,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  Object.defineProperty(navigator, "share", { value: share, configurable: true });
}
beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
  act(() => setLiveEvent(null));
});

describe("event share links", () => {
  it("shares the guest page with where it was shared, the title and the London date and time", () => {
    const url = eventShareUrl("https://hub.test", event.id, "whatsapp");
    expect(url).toBe(`https://hub.test/events/${event.id}?src=whatsapp`);
    expect(content.when).toContain("18:30");
    const text = param(shareHref("whatsapp", content, url), "text")!;
    expect(text.split("\n")).toEqual([event.title, content.when, url]);
    const mail = shareHref("email", content, url);
    expect(mail).toMatch(/^mailto:\?subject=Tea%20%26%20talk%3A%20100%25%20open&body=/);
    expect(decodeURIComponent(mail)).toContain(url);
    const x = shareHref("x", { ...content, title: "T".repeat(300) }, url);
    expect(param(x, "url")).toBe(url);
    expect(param(x, "text")!.length + 24).toBeLessThanOrEqual(280);
    expect(param(shareHref("facebook", content, url), "u")).toBe(url);
    expect(param(shareHref("linkedin", content, url), "url")).toBe(url);
  });
  it("is offered for published public events only", () => {
    const open = { status: "published", audience: "public", category: "dialogue" };
    expect(isShareable(open)).toBe(true);
    expect(isShareable({ ...open, status: "draft" })).toBe(false);
    expect(isShareable({ ...open, status: "cancelled" })).toBe(false);
    expect(isShareable({ ...open, audience: "members" })).toBe(false);
    expect(isShareable({ ...open, category: "meeting" })).toBe(false);
    expect(isShareable({ ...open, past_record: true })).toBe(false);
  });
  it("keeps only a plain word as src", () => {
    expect(shareSourceParam("whatsapp")).toBe("whatsapp");
    for (const bad of ["<script>", "", "A", "x".repeat(21), 1, undefined])
      expect(shareSourceParam(bad)).toBeUndefined();
  });
});

describe("Share button", () => {
  it("phones: opens the share sheet; closing it opens nothing; a failure opens the menu", async () => {
    const share = vi.fn<(data: ShareData) => Promise<void>>().mockResolvedValue(undefined);
    phone(share);
    render(<ShareEventMenu event={event} />);
    const button = await screen.findByTestId("event-share-button");
    await waitFor(() => expect(button.dataset["native"]).toBe("true"));
    fireEvent.pointerDown(button, { button: 0 });
    expect(share).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0]![0].url).toMatch(/\?src=share$/);
    expect(screen.queryByTestId("event-share-menu")).toBeNull();

    share.mockRejectedValueOnce(Object.assign(new Error("closed"), { name: "AbortError" }));
    await act(async () => void fireEvent.click(button));
    expect(screen.queryByTestId("event-share-menu")).toBeNull();

    share.mockRejectedValueOnce(Object.assign(new Error("no"), { name: "NotAllowedError" }));
    await act(async () => void fireEvent.click(button));
    expect(await screen.findByTestId("event-share-menu")).toBeTruthy();
  });
  it("phones without a share sheet, and computers: the menu", async () => {
    phone(undefined);
    render(<ShareEventMenu event={event} />);
    const button = screen.getByTestId("event-share-button");
    expect(button.dataset["native"]).toBe("false");
    fireEvent.keyDown(button, { key: "Enter" });
    expect(await screen.findByTestId("event-share-menu")).toBeTruthy();
    expect(screen.getByTestId("event-share-linkedin").getAttribute("href")).toContain("linkedin");
  });
});

describe("Your event is live", () => {
  it("opens for the announced event, copies the link and closes", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<EventLiveDialog />);
    expect(screen.queryByTestId("event-live-dialog")).toBeNull();
    act(() => setLiveEvent(event));
    expect(screen.getByTestId("event-live-title").textContent).toBe(event.title);
    fireEvent.click(screen.getByTestId("event-share-copy"));
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Link copied"));
    expect(writeText.mock.calls[0]![0]).toMatch(/\/events\/[0-9a-f-]+\?src=copy$/);
    fireEvent.click(screen.getByTestId("event-live-close"));
    expect(screen.queryByTestId("event-live-dialog")).toBeNull();
  });
});

describe("the events page an event goes back to", () => {
  it("is the Calendar unless /events was open last", () => {
    window.sessionStorage.clear();
    expect(eventsHome()).toBe("/calendar");
    rememberEventsHome("/events");
    expect(eventsHome()).toBe("/events");
    rememberEventsHome("/calendar");
    expect(eventsHome()).toBe("/calendar");
  });
});
