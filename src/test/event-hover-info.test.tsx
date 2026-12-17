import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/lib/i18n";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EventHoverInfo } from "@/components/events/EventHoverInfo";

// The Calendar month entries' tooltip: the key info wording from the entry's own fields; never on touch.
const base = {
  all_day: false,
  start_at: "2099-02-15T17:30:00Z",
  end_at: "2099-02-15T20:30:00Z",
  start_date: null,
  end_date: null,
  location: "Dialogue House\n402 Holloway Road, London N7 6PZ",
  location_tba: false,
  is_online: false,
};
function entry(event = base) {
  return render(
    <TooltipProvider delayDuration={0}>
      <EventHoverInfo event={event}>
        <a data-testid="entry" href="/events/e1">
          Iftar
        </a>
      </EventHoverInfo>
    </TooltipProvider>,
  );
}
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
});

describe("month entry tooltip", () => {
  it("shows the date, time, venue and address on keyboard focus (EN and TR)", async () => {
    const { unmount } = entry();
    fireEvent.focus(screen.getByTestId("entry"));
    const tip = await screen.findByTestId("calendar-entry-tooltip");
    expect(tip.textContent).toContain("Sunday 15 February 2099");
    expect(tip.textContent).toContain("17:30 to 20:30");
    expect(tip.textContent).toContain("Dialogue House");
    expect(tip.textContent).toContain("402 Holloway Road, London N7 6PZ");
    unmount();
    await act(() => i18n.changeLanguage("tr"));
    entry();
    fireEvent.focus(screen.getByTestId("entry"));
    const tr = await screen.findByTestId("calendar-entry-tooltip");
    expect(tr.textContent).toContain("15 Şubat 2099 Pazar");
    expect(tr.textContent).toContain("17:30 – 20:30");
  });
  it("says Online or Venue to be confirmed", async () => {
    const { unmount } = entry({ ...base, location: "", is_online: true });
    fireEvent.focus(screen.getByTestId("entry"));
    expect((await screen.findByTestId("calendar-entry-tooltip")).textContent).toContain("Online");
    unmount();
    entry({ ...base, location: "", location_tba: true });
    fireEvent.focus(screen.getByTestId("entry"));
    expect((await screen.findByTestId("calendar-entry-tooltip")).textContent).toContain(
      "Venue to be confirmed",
    );
  });
  it("stays closed for a touch tap", () => {
    entry();
    const link = screen.getByTestId("entry");
    fireEvent.pointerDown(link, { pointerType: "touch" });
    fireEvent.focus(link);
    fireEvent.pointerMove(link, { pointerType: "touch" });
    expect(screen.queryByTestId("calendar-entry-tooltip")).toBeNull();
  });
});
