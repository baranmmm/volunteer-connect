import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  saved: vi.fn(),
  reorder: vi.fn(),
  invalidate: vi.fn(),
  createMeeting: vi.fn(),
  navigate: vi.fn(),
  saveQuestions: vi.fn(),
  saveTickets: vi.fn(),
  savePostcode: vi.fn(),
  previewPostcode: vi.fn(),
  savePin: vi.fn(),
  searchPlaces: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey, enabled }: { queryKey: string[]; enabled?: boolean }) => ({
    data:
      enabled === false
        ? undefined
        : queryKey[0] === "event-branches"
          ? [{ id: "00000000-0000-4000-8000-0000000000b1", name: "Branch" }]
          : queryKey[0] === "event-ticket-settings"
            ? { collect_names: false, max_places: 1, types: [] }
            : queryKey[0] === "meeting-audience-count"
              ? 12
              : [],
    isLoading: false,
    isSuccess: true,
  }),
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    session: { user: { id: "director" } },
    roles: ["regional_director"],
    profile: { branch_id: null },
  }),
}));
vi.mock("@/lib/events.functions", () => ({
  saveEvent: mocks.save,
  eventBranches: vi.fn(),
  reserveEventMedia: vi.fn(),
  deleteEventMedia: vi.fn(),
  reorderEventMedia: mocks.reorder,
  createSeries: vi.fn(),
  updateSeriesEvent: vi.fn(),
  setEventMediaSize: vi.fn(),
  setEventMediaVariants: vi.fn(),
  setEventMediaGallery: vi.fn(),
}));
vi.mock("@/lib/meetings.functions", () => ({
  createMeeting: mocks.createMeeting,
  listMeetingPeople: vi.fn(),
  getMeetingAudienceCount: vi.fn(),
}));
vi.mock("@/lib/event-questions.functions", () => ({
  getEventQuestions: vi.fn(),
  saveEventQuestions: mocks.saveQuestions,
  listQuestionSources: vi.fn(),
}));
vi.mock("@/lib/tickets.functions", () => ({
  getTicketSettings: vi.fn(),
  saveTicketSettings: mocks.saveTickets,
  getTicketOptions: vi.fn(),
}));
vi.mock("@/lib/work-scopes", () => ({ listMyWorkScopes: vi.fn() }));
vi.mock("@/lib/event-location.functions", () => ({
  saveEventPostcode: mocks.savePostcode,
  previewPostcode: mocks.previewPostcode,
  saveEventPin: mocks.savePin,
  searchPlaces: mocks.searchPlaces,
}));
// The pin picker's Leaflet map: a stand-in with a "drag" button that moves the pin.
vi.mock("@/components/events/EventVenueMap", () => ({
  default: ({
    point,
    onMove,
  }: {
    point: { latitude: number; longitude: number };
    onMove?: (p: { latitude: number; longitude: number }) => void;
  }) => (
    <button
      type="button"
      data-testid="pin-map-stub"
      data-point={`${point.latitude},${point.longitude}`}
      onClick={() => onMove?.({ latitude: 51.5501, longitude: -0.1102 })}
    />
  ),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useNavigate: () => mocks.navigate,
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// "Choose from Media" reads the Media server functions; it has its own e2e test (media.spec.ts).
vi.mock("@/components/events/MediaCoverPicker", () => ({ MediaCoverPicker: () => null }));
vi.mock("@/components/events/EventDialog", () => ({
  EventDialog: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));
import "@/lib/i18n";
import { toast } from "@/lib/toast";
import { EventForm } from "@/components/events/EventForm";
import { eventCopy } from "@/lib/event-duplicate";
import type { HubEvent } from "@/lib/event-rules";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.save.mockResolvedValue("saved-draft");
  mocks.createMeeting.mockResolvedValue("new-meeting");
  mocks.savePostcode.mockResolvedValue({ postcode: null, located: true });
  mocks.previewPostcode.mockResolvedValue({ latitude: 51.55, longitude: -0.11 });
  mocks.savePin.mockResolvedValue({ ok: true });
  mocks.searchPlaces.mockResolvedValue({ places: [], unavailable: false });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);
/** Radix Select keeps a hidden native <select> next to its trigger inside a form; changing it selects the option. */
function pickTime(testId: string, value: string) {
  const native = screen.getByTestId(testId).parentElement?.querySelector("select");
  if (!native) throw new Error(`no native select for ${testId}`);
  fireEvent.change(native, { target: { value } });
}
describe("event form actionable validation", () => {
  it("empty Save draft and Publish remain enabled, validate on click and focus the title", async () => {
    render(<EventForm onClose={vi.fn()} onSaved={mocks.saved} />);
    for (const id of ["event-form-save-draft", "event-form-publish"]) {
      const button = screen.getByTestId(id) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      fireEvent.click(button);
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByTestId("event-form-title")),
      );
      expect(screen.getByTestId("event-form-title").getAttribute("aria-invalid")).toBe("true");
      expect(mocks.save).not.toHaveBeenCalled();
    }
  });
  it("a title-only draft saves with no fabricated date, then calls onSaved", async () => {
    render(<EventForm onClose={vi.fn()} onSaved={mocks.saved} />);
    fireEvent.change(screen.getByTestId("event-form-title"), { target: { value: "Only a title" } });
    fireEvent.click(screen.getByTestId("event-form-save-draft"));
    await waitFor(() => expect(mocks.saved).toHaveBeenCalledWith("saved-draft"));
    expect(mocks.save).toHaveBeenCalledWith({
      data: {
        id: null,
        event: expect.objectContaining({
          title: "Only a title",
          start_at: null,
          end_at: null,
          status: "draft",
          scope: "region",
          branch_id: null,
        }),
      },
    });
  });
  it("Publish reports missing location/start/end instead of silently disabling", async () => {
    render(<EventForm onClose={vi.fn()} onSaved={mocks.saved} />);
    fireEvent.change(screen.getByTestId("event-form-title"), { target: { value: "Publish me" } });
    fireEvent.click(screen.getByTestId("event-form-publish"));
    await waitFor(() =>
      expect(screen.getByTestId("event-form-start-date").getAttribute("aria-invalid")).toBe("true"),
    );
    for (const id of ["event-form-start-time", "event-form-end-date", "event-form-end-time"])
      expect(screen.getByTestId(id).getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByTestId("event-form-location").getAttribute("aria-invalid")).toBe("true");
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
describe("A2a form controls", () => {
  it("All day hides time inputs and shows date pickers; End follows Start + 2 hours", () => {
    render(<EventForm onClose={vi.fn()} onSaved={mocks.saved} />);
    fireEvent.change(screen.getByTestId("event-form-start-date"), {
      target: { value: "2027-01-10" },
    });
    pickTime("event-form-start-time", "18:00");
    expect((screen.getByTestId("event-form-end-date") as HTMLInputElement).value).toBe(
      "2027-01-10",
    );
    expect(screen.getByTestId("event-form-end-time").textContent).toBe("20:00");
    // Late start: End moves to the next day.
    pickTime("event-form-start-time", "23:15");
    expect((screen.getByTestId("event-form-end-date") as HTMLInputElement).value).toBe(
      "2027-01-11",
    );
    expect(screen.getByTestId("event-form-end-time").textContent).toBe("01:15");
    fireEvent.click(screen.getByTestId("event-form-all-day"));
    expect(screen.queryByTestId("event-form-start-time")).toBeNull();
    expect(screen.queryByTestId("event-form-end-time")).toBeNull();
    expect((screen.getByTestId("event-form-start-date") as HTMLInputElement).type).toBe("date");
    expect((screen.getByTestId("event-form-end-date") as HTMLInputElement).type).toBe("date");
  });
  it("offers a location type and accepts Word and PowerPoint files", () => {
    render(<EventForm onClose={vi.fn()} onSaved={mocks.saved} />);
    expect(screen.getByTestId("event-form-location-type")).toBeTruthy();
    const accept = (screen.getByTestId("event-form-file-input") as HTMLInputElement).accept;
    expect(accept).toContain(".docx");
    expect(accept).toContain(".pptx");
  });
});
describe("quarter-hour time picker", () => {
  it("lists 00:00..23:45 in 15-minute steps and keeps an off-grid time of an existing event", async () => {
    const { QUARTER_HOURS, timeOptions } = await import("@/lib/time-options");
    expect(QUARTER_HOURS).toHaveLength(96);
    expect(QUARTER_HOURS.slice(0, 3)).toEqual(["00:00", "00:15", "00:30"]);
    expect(QUARTER_HOURS.at(-1)).toBe("23:45");
    const withOdd = timeOptions(["21:51"]);
    expect(withOdd).toHaveLength(97);
    expect(withOdd.slice(withOdd.indexOf("21:45"), withOdd.indexOf("21:45") + 3)).toEqual([
      "21:45",
      "21:51",
      "22:00",
    ]);
    const event = {
      id: "e1",
      title: "Old",
      description: "",
      location: "Hall",
      location_type: "in_person",
      online_url: null,
      organizer: "Dialogue Society",
      category: "dialogue",
      status: "published",
      all_day: false,
      start_date: null,
      end_date: null,
      start_at: "2027-01-10T21:51:00Z",
      end_at: "2027-01-10T23:07:00Z",
      capacity: null,
      scope: "branch",
      branch_id: "b1",
      media: [],
    };
    render(<EventForm event={event as never} onClose={vi.fn()} onSaved={mocks.saved} />);
    expect(screen.getByTestId("event-form-start-time").textContent).toBe("21:51");
    expect(screen.getByTestId("event-form-end-time").textContent).toBe("23:07");
    // Changing to a quarter hour and back: the original 21:51 is still an option.
    pickTime("event-form-start-time", "22:00");
    expect(screen.getByTestId("event-form-start-time").textContent).toBe("22:00");
    pickTime("event-form-start-time", "21:51");
    expect(screen.getByTestId("event-form-start-time").textContent).toBe("21:51");
  });
});

/** Radix Select keeps a hidden native <select>: changing it picks the option. */
function pick(testId: string, value: string) {
  const native = screen.getByTestId(testId).parentElement?.querySelector("select");
  if (!native) throw new Error(`no native select for ${testId}`);
  fireEvent.change(native, { target: { value } });
}
const section = (name: string) => screen.getByTestId(`event-form-section-${name}`);
const toggleOf = (name: string) => screen.getByTestId(`event-form-section-${name}-toggle`);
describe("simpler event form", () => {
  it("shows title, category, date/time and place; every other section starts collapsed", () => {
    render(<EventForm onClose={vi.fn()} onSaved={mocks.saved} />);
    for (const id of [
      "event-form-title",
      "event-form-category",
      "event-form-start-date",
      "event-form-location-type",
      "event-form-location",
    ])
      expect(screen.getByTestId(id)).toBeTruthy();
    for (const name of ["description", "registration", "audience", "files", "repeat"]) {
      expect(toggleOf(name).getAttribute("aria-expanded")).toBe("false");
      expect(section(name).getAttribute("data-open")).toBe("false");
    }
    expect(screen.getByTestId("event-form-capacity").closest("[hidden]")).not.toBeNull();
    fireEvent.click(toggleOf("registration"));
    expect(toggleOf("registration").getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("event-form-capacity").closest("[hidden]")).toBeNull();
  });
  it("online: the link field sits with the place, outside every section", () => {
    render(<EventForm onClose={vi.fn()} onSaved={mocks.saved} />);
    pick("event-form-location-type", "online");
    const url = screen.getByTestId("event-form-online-url");
    expect(url.closest('[data-testid^="event-form-section-"]')).toBeNull();
  });
  it("an invalid value in a collapsed section opens it on save", async () => {
    render(<EventForm onClose={vi.fn()} onSaved={mocks.saved} />);
    fireEvent.change(screen.getByTestId("event-form-title"), { target: { value: "Draft" } });
    fireEvent.click(toggleOf("registration"));
    fireEvent.change(screen.getByTestId("event-form-capacity"), { target: { value: "0" } });
    fireEvent.click(toggleOf("registration"));
    expect(section("registration").getAttribute("data-open")).toBe("false");
    fireEvent.click(screen.getByTestId("event-form-save-draft"));
    await waitFor(() => expect(section("registration").getAttribute("data-open")).toBe("true"));
    expect(screen.getByTestId("event-form-capacity").getAttribute("aria-invalid")).toBe("true");
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("a ticket type with an invalid price opens Tickets; a valid one saves after the event", async () => {
    mocks.saveTickets.mockResolvedValue({ collect_names: true, max_places: 1, types: [] });
    render(<EventForm onClose={vi.fn()} onSaved={mocks.saved} />);
    fireEvent.change(screen.getByTestId("event-form-title"), { target: { value: "Dinner" } });
    fireEvent.click(screen.getByTestId("ticket-types-add"));
    fireEvent.change(screen.getByTestId("ticket-types-name"), { target: { value: "Adult" } });
    fireEvent.change(screen.getByTestId("ticket-types-price"), { target: { value: "ten" } });
    fireEvent.click(screen.getByTestId("event-form-save-draft"));
    await waitFor(() => expect(section("tickets").getAttribute("data-open")).toBe("true"));
    expect(screen.getByTestId("ticket-types-error")).toBeTruthy();
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId("ticket-types-price"), { target: { value: "12.50" } });
    fireEvent.click(screen.getByTestId("ticket-types-collect-names"));
    fireEvent.click(screen.getByTestId("event-form-save-draft"));
    await waitFor(() => expect(mocks.saved).toHaveBeenCalledWith("saved-draft"));
    expect(mocks.saveTickets).toHaveBeenCalledWith({
      data: {
        eventId: "saved-draft",
        collectNames: true,
        types: [expect.objectContaining({ id: null, name: "Adult", price_pence: 1250 })],
        scope: "event",
        loadedFrom: null,
      },
    });
  });
  it("a new recurring event offers ticket types for every date, without sales windows", () => {
    render(<EventForm onClose={vi.fn()} onSaved={mocks.saved} />);
    fireEvent.click(screen.getByTestId("ticket-types-add"));
    expect(screen.getByTestId("ticket-types-sales-start")).toBeTruthy();
    expect(screen.queryByTestId("ticket-types-series-note")).toBeNull();
    pick("event-form-repeat", "weekly");
    expect(screen.getByTestId("ticket-types-series-note")).toBeTruthy();
    expect(screen.queryByTestId("ticket-types-sales-start")).toBeNull();
  });
  it("a question without a label stops the save and opens Registration questions", async () => {
    render(<EventForm onClose={vi.fn()} onSaved={mocks.saved} />);
    fireEvent.change(screen.getByTestId("event-form-title"), { target: { value: "Dinner" } });
    fireEvent.click(screen.getByTestId("event-questions-add"));
    fireEvent.click(screen.getByTestId("event-form-save-draft"));
    await waitFor(() => expect(section("questions").getAttribute("data-open")).toBe("true"));
    expect(screen.getByTestId("event-questions-error")).toBeTruthy();
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("editing an event never offers the Meeting category", () => {
    const event = {
      id: "e1",
      title: "Old",
      description: "",
      location: "Hall",
      location_type: "in_person",
      online_url: null,
      organizer: "Dialogue Society",
      category: "dialogue",
      status: "published",
      all_day: false,
      start_date: null,
      end_date: null,
      start_at: "2027-01-10T18:00:00Z",
      end_at: "2027-01-10T20:00:00Z",
      capacity: null,
      scope: "branch",
      branch_id: "b1",
      media: [],
    };
    render(<EventForm event={event as never} onClose={vi.fn()} onSaved={mocks.saved} />);
    const native = screen.getByTestId("event-form-category").parentElement?.querySelector("select");
    expect([...(native?.options ?? [])].map((o) => o.value)).not.toContain("meeting");
  });
});
describe("Meeting category", () => {
  it("turns the form into a meeting form: invitees and meeting repeat, no registration, audience, files or draft", async () => {
    render(<EventForm onClose={vi.fn()} onSaved={mocks.saved} />);
    pick("event-form-category", "meeting");
    expect(screen.getByTestId("event-form").getAttribute("data-mode")).toBe("meeting");
    // All volunteers (the default of a branch meeting): no picker; the form says how many will be invited.
    expect(screen.queryByTestId("event-form-invitees")).toBeNull();
    pick("event-form-branch", "00000000-0000-4000-8000-0000000000b1");
    const reach = await screen.findByTestId("event-form-meeting-reach");
    expect(reach.getAttribute("data-count")).toBe("12");
    expect(reach.getAttribute("data-audience")).toBe("all");
    // Only me: the picker is back.
    fireEvent.click(screen.getByTestId("event-form-meeting-audience-private"));
    expect(screen.getByTestId("event-form-invitees")).toBeTruthy();
    expect(screen.queryByTestId("event-form-meeting-reach")).toBeNull();
    expect(screen.getByTestId("event-form-meeting-repeat-freq")).toBeTruthy();
    expect(screen.queryByTestId("event-form-repeat")).toBeNull();
    for (const name of ["registration", "audience", "files"])
      expect(screen.queryByTestId(`event-form-section-${name}`)).toBeNull();
    expect(screen.queryByTestId("event-form-all-day")).toBeNull();
    expect(screen.queryByTestId("event-form-save-draft")).toBeNull();
  });
  it("saves through createMeeting with the form values and opens the meeting page", async () => {
    const onClose = vi.fn();
    render(<EventForm onClose={onClose} onSaved={mocks.saved} />);
    pick("event-form-category", "meeting");
    pick("event-form-scope", "region");
    fireEvent.change(screen.getByTestId("event-form-title"), { target: { value: "Team meeting" } });
    fireEvent.change(screen.getByTestId("event-form-start-date"), {
      target: { value: "2027-01-10" },
    });
    pickTime("event-form-start-time", "18:00");
    fireEvent.change(screen.getByTestId("event-form-location"), { target: { value: "Office" } });
    pick("event-form-meeting-repeat-freq", "weekly");
    pick("event-form-meeting-repeat-interval", "2");
    fireEvent.change(screen.getByTestId("event-form-meeting-repeat-count"), {
      target: { value: "60" },
    });
    fireEvent.click(screen.getByTestId("event-form-publish"));
    // The region of a director comes from the work scopes (none in this mock): the scope is reported, nothing is saved.
    await waitFor(() =>
      expect(screen.getByTestId("event-form-section-repeat").getAttribute("data-open")).toBe(
        "true",
      ),
    );
    expect(screen.getByTestId("event-form-meeting-repeat-count").getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect(mocks.createMeeting).not.toHaveBeenCalled();
    pick("event-form-scope", "branch");
    pick("event-form-branch", "00000000-0000-4000-8000-0000000000b1");
    fireEvent.change(screen.getByTestId("event-form-meeting-repeat-count"), {
      target: { value: "6" },
    });
    fireEvent.click(screen.getByTestId("event-form-publish"));
    await waitFor(() => expect(mocks.createMeeting).toHaveBeenCalled());
    expect(mocks.createMeeting).toHaveBeenCalledWith({
      data: expect.objectContaining({
        scope: "branch",
        branch_id: "00000000-0000-4000-8000-0000000000b1",
        region_id: null,
        title: "Team meeting",
        starts_at: "2027-01-10T18:00:00.000Z",
        ends_at: "2027-01-10T20:00:00.000Z",
        location_type: "in_person",
        location: "Office",
        online_url: null,
        invitee_ids: [],
        recurrence: { freq: "weekly", interval: 2, count: 6 },
      }),
    });
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: "/meetings/$id",
        params: { id: "new-meeting" },
      }),
    );
    expect(onClose).toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
describe("Duplicate", () => {
  it("fills the form from the event without its dates, and saves a new draft with new questions and ticket types", async () => {
    mocks.saveTickets.mockResolvedValue({ collect_names: true, max_places: 4, types: [] });
    mocks.saveQuestions.mockResolvedValue([]);
    const original = {
      id: "00000000-0000-4000-8000-000000000001",
      title: "Dialogue dinner",
      description: "An evening of conversation.",
      location: "Dialogue House",
      organizer: "DS Medway",
      category: "dinner",
      status: "published",
      scope: "region",
      audience: "public",
      capacity: 40,
      max_places: 4,
      registration_enabled: true,
      all_day: false,
      start_at: "2027-01-10T18:00:00Z",
      end_at: "2027-01-10T20:00:00Z",
      location_type: "in_person",
      media: [],
    } as unknown as HubEvent;
    const copy = eventCopy(
      original,
      [
        {
          id: "00000000-0000-4000-8000-0000000000d1",
          position: 0,
          type: "short_text",
          label: "Diet",
          help: null,
          required: true,
          options: [],
          allow_other: false,
          per_person: false,
        },
      ],
      {
        collect_names: true,
        max_places: 4,
        types: [
          {
            id: "00000000-0000-4000-8000-0000000000e1",
            position: 0,
            name: "Adult",
            description: null,
            price_pence: 1000,
            capacity: null,
            counts_toward_capacity: true,
            members_only: false,
            max_per_booking: 4,
            sales_start: null,
            sales_end: null,
            archived: false,
            spots_left: null,
            on_sale: true,
          },
        ],
      },
      { file: null, failed: true },
    );
    render(<EventForm copy={copy} onClose={vi.fn()} onSaved={mocks.saved} />);
    const value = (id: string) => (screen.getByTestId(id) as HTMLInputElement).value;
    expect(screen.getByTestId("event-form-duplicate-note")).toBeTruthy();
    expect(value("event-form-title")).toBe("Dialogue dinner");
    expect(value("event-form-start-date")).toBe("");
    expect(value("event-form-end-date")).toBe("");
    // The cover could not be read: the form says so instead of dropping it silently.
    expect(screen.getByText(/cover image could not be copied/i)).toBeTruthy();
    fireEvent.click(screen.getByTestId("event-form-save-draft"));
    await waitFor(() => expect(mocks.saved).toHaveBeenCalledWith("saved-draft"));
    expect(mocks.save).toHaveBeenCalledWith({
      data: {
        id: null,
        event: expect.objectContaining({
          title: "Dialogue dinner",
          description: "An evening of conversation.",
          location: "Dialogue House",
          organizer: "DS Medway",
          category: "dinner",
          scope: "region",
          audience: "public",
          capacity: 40,
          max_places: 4,
          start_at: null,
          end_at: null,
          status: "draft",
        }),
      },
    });
    expect(mocks.saveTickets.mock.calls[0]![0].data).toMatchObject({
      eventId: "saved-draft",
      collectNames: true,
      types: [{ id: null, name: "Adult", price_pence: 1000 }],
    });
    expect(mocks.saveQuestions.mock.calls[0]![0].data).toMatchObject({
      eventId: "saved-draft",
      questions: [{ id: null, label: "Diet", required: true }],
    });
  });
});

describe("venue pin", () => {
  const saved = {
    id: "e1",
    title: "Dinner",
    description: "",
    location: "Dialogue House, 402 Holloway Road, London N7 6PZ",
    location_type: "in_person",
    location_tba: false,
    online_url: null,
    organizer: "Dialogue Society",
    category: "dinner",
    status: "draft",
    all_day: false,
    start_date: null,
    end_date: null,
    start_at: null,
    end_at: null,
    capacity: null,
    scope: "branch",
    branch_id: "b1",
    media: [],
    postcode: null,
    latitude: null,
    longitude: null,
  };
  it("uses the postcode in the address, shows the pin, and stores a dragged pin after the postcode", async () => {
    mocks.save.mockResolvedValue("e1");
    render(<EventForm event={saved as never} onClose={vi.fn()} onSaved={mocks.saved} />);
    fireEvent.click(screen.getByTestId("event-form-section-location-toggle"));
    expect(screen.getByTestId("event-form-pin-from-address").textContent).toContain("N7 6PZ");
    await waitFor(() =>
      expect(mocks.previewPostcode).toHaveBeenCalledWith({ data: { postcode: "N7 6PZ" } }),
    );
    const pin = await screen.findByTestId("pin-map-stub");
    expect(pin.dataset["point"]).toBe("51.55,-0.11");
    fireEvent.click(pin);
    expect(screen.getByTestId("event-form-pin-map").dataset["moved"]).toBe("true");
    fireEvent.click(screen.getByTestId("event-form-save-draft"));
    await waitFor(() => expect(mocks.saved).toHaveBeenCalledWith("e1"));
    expect(mocks.savePostcode).toHaveBeenCalledWith({
      data: { eventId: "e1", postcode: "N7 6PZ" },
    });
    expect(mocks.savePin).toHaveBeenCalledWith({
      data: { eventId: "e1", latitude: 51.5501, longitude: -0.1102 },
    });
    expect(mocks.savePostcode.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.savePin.mock.invocationCallOrder[0]!,
    );
  });
  it("keeps a saved pin without looking it up again, and stores nothing when it was not moved", async () => {
    mocks.save.mockResolvedValue("e1");
    const located = { ...saved, postcode: "N7 6PZ", latitude: 51.56, longitude: -0.12 };
    render(<EventForm event={located as never} onClose={vi.fn()} onSaved={mocks.saved} />);
    fireEvent.click(screen.getByTestId("event-form-section-location-toggle"));
    expect((await screen.findByTestId("pin-map-stub")).dataset["point"]).toBe("51.56,-0.12");
    fireEvent.click(screen.getByTestId("event-form-save-draft"));
    await waitFor(() => expect(mocks.saved).toHaveBeenCalledWith("e1"));
    expect(mocks.previewPostcode).not.toHaveBeenCalled();
    expect(mocks.savePostcode).not.toHaveBeenCalled();
    expect(mocks.savePin).not.toHaveBeenCalled();
  });
  it("shows no pin when the postcode cannot be found, and none for online events", async () => {
    mocks.previewPostcode.mockResolvedValue(null);
    const { unmount } = render(
      <EventForm event={saved as never} onClose={vi.fn()} onSaved={mocks.saved} />,
    );
    fireEvent.click(screen.getByTestId("event-form-section-location-toggle"));
    expect(await screen.findByTestId("event-form-pin-not-found")).toBeTruthy();
    expect(screen.queryByTestId("pin-map-stub")).toBeNull();
    unmount();
    mocks.previewPostcode.mockClear();
    render(
      <EventForm
        event={
          {
            ...saved,
            location_type: "online",
            location: "",
            online_url: "https://meet.example.org/x",
          } as never
        }
        onClose={vi.fn()}
        onSaved={mocks.saved}
      />,
    );
    expect(screen.queryByTestId("event-form-section-location-toggle")).toBeNull();
    expect(mocks.previewPostcode).not.toHaveBeenCalled();
  });
});

describe("venue and address search", () => {
  const draft = {
    id: "e2",
    title: "Talk",
    description: "",
    location: "",
    location_type: "in_person",
    location_tba: false,
    online_url: null,
    organizer: "Dialogue Society",
    category: "dialogue",
    status: "draft",
    all_day: false,
    start_date: null,
    end_date: null,
    start_at: null,
    end_at: null,
    capacity: null,
    scope: "branch",
    branch_id: "00000000-0000-4000-8000-0000000000b1",
    media: [],
    postcode: null,
    latitude: null,
    longitude: null,
  };
  const cathedral = {
    id: "W1",
    venue: "Rochester Cathedral",
    address: "Boley Hill, Rochester, ME1 1SX",
    postcode: "ME1 1SX",
    latitude: 51.3891,
    longitude: 0.5034,
  };
  const value = (id: string) => (screen.getByTestId(id) as HTMLInputElement).value;

  it("suggests places as you type; picking one fills venue, address, postcode and pin, saved in that order", async () => {
    mocks.save.mockResolvedValue("e2");
    mocks.searchPlaces.mockResolvedValue({ places: [cathedral], unavailable: false });
    render(<EventForm event={draft as never} onClose={vi.fn()} onSaved={mocks.saved} />);
    const search = screen.getByTestId("event-form-venue-search");
    fireEvent.change(search, { target: { value: "ro" } });
    fireEvent.change(search, { target: { value: "roch" } });
    const option = await screen.findByTestId("event-form-venue-suggestion");
    // One call for the last text only (debounced; nothing under three characters).
    expect(mocks.searchPlaces).toHaveBeenCalledTimes(1);
    expect(mocks.searchPlaces).toHaveBeenCalledWith({
      data: { query: "roch", branchId: expect.any(String) },
    });
    expect(option.textContent).toContain("Rochester Cathedral");
    fireEvent.mouseDown(option);
    expect(value("event-form-location")).toBe("Rochester Cathedral");
    expect(value("event-form-address")).toBe("Boley Hill, Rochester, ME1 1SX");
    expect(value("event-form-postcode")).toBe("ME1 1SX");
    // The location section opens on the picked pin; no postcode lookup replaces it.
    expect((await screen.findByTestId("pin-map-stub")).dataset["point"]).toBe("51.3891,0.5034");
    // Everything stays editable.
    fireEvent.change(screen.getByTestId("event-form-location"), {
      target: { value: "Rochester Cathedral (Crypt)" },
    });
    fireEvent.click(screen.getByTestId("event-form-save-draft"));
    await waitFor(() => expect(mocks.saved).toHaveBeenCalledWith("e2"));
    expect(mocks.save).toHaveBeenCalledWith({
      data: expect.objectContaining({
        event: expect.objectContaining({
          location: "Rochester Cathedral (Crypt), Boley Hill, Rochester, ME1 1SX",
        }),
      }),
    });
    expect(mocks.previewPostcode).not.toHaveBeenCalled();
    expect(mocks.savePostcode).toHaveBeenCalledWith({
      data: { eventId: "e2", postcode: "ME1 1SX" },
    });
    expect(mocks.savePin).toHaveBeenCalledWith({
      data: { eventId: "e2", latitude: 51.3891, longitude: 0.5034 },
    });
    expect(mocks.savePostcode.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.savePin.mock.invocationCallOrder[0]!,
    );
  });
  it("without results (or a failing provider) the venue is typed by hand and the postcode places the pin", async () => {
    mocks.save.mockResolvedValue("e2");
    mocks.searchPlaces.mockRejectedValueOnce(new Error("down"));
    render(<EventForm event={draft as never} onClose={vi.fn()} onSaved={mocks.saved} />);
    fireEvent.change(screen.getByTestId("event-form-venue-search"), {
      target: { value: "Nowhere Hall" },
    });
    // A failure says search is unavailable; an empty answer says nothing was found.
    expect((await screen.findByTestId("event-form-venue-search-none")).dataset["reason"]).toBe(
      "unavailable",
    );
    expect(screen.queryByTestId("event-form-venue-suggestion")).toBeNull();
    fireEvent.change(screen.getByTestId("event-form-venue-search"), {
      target: { value: "Nowhere Hall Rochester" },
    });
    await waitFor(() =>
      expect(screen.getByTestId("event-form-venue-search-none").dataset["reason"]).toBe("none"),
    );
    fireEvent.change(screen.getByTestId("event-form-location"), { target: { value: "Town Hall" } });
    fireEvent.change(screen.getByTestId("event-form-address"), {
      target: { value: "Eastgate, Rochester ME1 1EW" },
    });
    await waitFor(() =>
      expect(mocks.previewPostcode).toHaveBeenCalledWith({ data: { postcode: "ME1 1EW" } }),
    );
    fireEvent.click(screen.getByTestId("event-form-save-draft"));
    await waitFor(() => expect(mocks.saved).toHaveBeenCalledWith("e2"));
    expect(mocks.save).toHaveBeenCalledWith({
      data: expect.objectContaining({
        event: expect.objectContaining({ location: "Town Hall, Eastgate, Rochester ME1 1EW" }),
      }),
    });
    expect(mocks.savePostcode).toHaveBeenCalledWith({
      data: { eventId: "e2", postcode: "ME1 1EW" },
    });
    expect(mocks.savePin).not.toHaveBeenCalled();
  });
  it("splits an older event's location into venue and address", () => {
    render(
      <EventForm
        event={{ ...draft, location: "Dialogue House, 402 Holloway Road, London N7 6PZ" } as never}
        onClose={vi.fn()}
        onSaved={mocks.saved}
      />,
    );
    expect(value("event-form-location")).toBe("Dialogue House");
    expect(value("event-form-address")).toBe("402 Holloway Road, London N7 6PZ");
  });
});

describe("public gallery ticks", () => {
  const image = (n: number, inGallery: boolean) => ({
    id: `m${n}`,
    event_id: "e3",
    kind: "image",
    storage_path: `e3/${n}.jpg`,
    original_name: `${n}.jpg`,
    position: n,
    in_gallery: inGallery,
    url: null,
  });
  const event = {
    id: "e3",
    title: "Gallery",
    description: "",
    location: "Dialogue House, 402 Holloway Road, London N7 6PZ",
    location_type: "in_person",
    location_tba: false,
    online_url: null,
    organizer: "Dialogue Society",
    category: "dinner",
    status: "draft",
    audience: "public",
    all_day: false,
    start_date: null,
    end_date: null,
    start_at: null,
    end_at: null,
    capacity: null,
    scope: "branch",
    branch_id: "b1",
    postcode: null,
    latitude: null,
    longitude: null,
    // The cover (ticked, not counted), six ticked photos and two more.
    media: [
      image(0, true),
      ...[1, 2, 3, 4, 5, 6].map((n) => image(n, true)),
      image(7, false),
      image(8, false),
    ],
  };
  it("allows six ticked photos besides the cover: a 7th shows the limit and stays unticked; unticking one makes room", () => {
    render(<EventForm event={event as never} onClose={vi.fn()} onSaved={mocks.saved} />);
    fireEvent.click(screen.getByTestId("event-form-section-files-toggle"));
    const boxes = () => screen.getAllByTestId("event-form-file-gallery");
    expect(boxes()).toHaveLength(9);
    fireEvent.click(boxes()[7]!);
    expect(toast.error).toHaveBeenCalledWith(
      "Up to 6 gallery photos can be shown publicly. Untick one first.",
    );
    expect(boxes()[7]!.getAttribute("aria-checked")).toBe("false");
    // Unticking the cover makes no room (it never counts); unticking a photo does.
    fireEvent.click(boxes()[1]!);
    expect(boxes()[1]!.getAttribute("aria-checked")).toBe("false");
    vi.mocked(toast.error).mockClear();
    fireEvent.click(boxes()[7]!);
    expect(toast.error).not.toHaveBeenCalled();
    expect(boxes()[7]!.getAttribute("aria-checked")).toBe("true");
    // The cover can always be ticked again.
    fireEvent.click(boxes()[0]!);
    fireEvent.click(boxes()[0]!);
    expect(boxes()[0]!.getAttribute("aria-checked")).toBe("true");
  });
});
