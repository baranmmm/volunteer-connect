import { render, screen, cleanup, act, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

// The key info block (date, time, place) and the venue map on the member and public event pages, EN and TR.
const mocks = vi.hoisted(() => ({
  data: {} as Record<string, unknown>,
  publicData: null as Record<string, unknown> | null,
  arcgis: null as string | null,
}));
vi.mock("@/lib/map-keys.functions", () => ({ getMapKeys: async () => ({ arcgis: mocks.arcgis }) }));
vi.mock("@tanstack/react-router", () => ({
  getRouteApi: () => ({
    useParams: () => ({ id: "event-id" }),
    useSearch: () => ({}),
  }),
  Link: ({
    children,
    to: _to,
    params: _params,
    search: _search,
    ...props
  }: {
    children: ReactNode;
    to?: string;
    params?: unknown;
    search?: unknown;
  }) => <a {...props}>{children}</a>,
  useNavigate: () => vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) => ({
    data:
      queryKey[0] === "public-event"
        ? mocks.publicData
        : queryKey[0] === "meeting"
          ? null
          : mocks.data,
  }),
  useQueryClient: () => ({ invalidateQueries: vi.fn(), removeQueries: vi.fn() }),
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    session: { user: { id: "user-id" } },
    profile: { status: "active" },
    roles: ["volunteer"],
  }),
}));
vi.mock("@/lib/events.functions", () => ({ getEvent: vi.fn(), cancelEvent: vi.fn() }));
vi.mock("@/lib/public-events.functions", () => ({ getPublicEvent: vi.fn() }));
vi.mock("@/lib/delete-event.functions", () => ({ deleteEvent: vi.fn(), deleteSeries: vi.fn() }));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/components/events/EventForm", () => ({ EventForm: () => null }));
vi.mock("@/components/events/DuplicateEventDialog", () => ({ DuplicateEventDialog: () => null }));
vi.mock("@/components/events/PastEventDialog", () => ({ PastEventDialog: () => null }));
vi.mock("@/components/events/AnnounceDialog", () => ({ AnnounceButton: () => null }));
vi.mock("@/components/events/EventVideos", () => ({ EventVideos: () => null }));
vi.mock("@/components/feedback/MyEventFeedback", () => ({ MyEventFeedback: () => null }));
vi.mock("@/components/tasks/EventLinkedTasks", () => ({ EventLinkedTasks: () => null }));
vi.mock("@/lib/meetings.functions", () => ({
  getMeeting: vi.fn(),
  setMeetingStatus: vi.fn(),
  deleteMeeting: vi.fn(),
  deleteMeetingSeries: vi.fn(),
}));
vi.mock("@/components/meetings/MeetingFormDialog", () => ({ MeetingFormDialog: () => null }));
vi.mock("@/components/events/EventRegistration", () => ({
  RegistrationPanel: () => null,
  ManagerRegistrations: () => null,
  CapacityWarning: () => null,
}));
vi.mock("@/components/public/GuestRegistrationForm", () => ({ GuestRegistrationForm: () => null }));
vi.mock("@/components/public/PublicEventPhotos", () => ({
  PublicEventPhotos: ({ photos }: { photos: unknown[] }) =>
    photos.length ? <div data-testid="public-event-photos-stub" /> : null,
}));
// Leaflet itself never loads in jsdom: the lazy map module is a stand-in that shows its point.
vi.mock("@/components/events/EventVenueMap", () => ({
  default: ({
    point,
    satellite,
    onSatelliteError,
  }: {
    point: { latitude: number; longitude: number };
    satellite?: string | null;
    onSatelliteError?: () => void;
  }) => (
    <div
      data-testid="venue-map-stub"
      data-point={`${point.latitude},${point.longitude}`}
      data-satellite={satellite ?? ""}
    >
      <button
        type="button"
        data-testid="venue-map-stub-refuse"
        onClick={() => onSatelliteError?.()}
      />
    </div>
  ),
}));
vi.mock("@/components/events/ShareEvent", () => ({
  ShareEventMenu: () => <button type="button" data-testid="event-share-button" />,
}));
import i18n from "@/lib/i18n";
import { resetSatelliteForTests } from "@/lib/satellite-tiles";
import { MemberEventDetail } from "@/components/events/MemberEventDetail";
import { PublicEventDetail } from "@/components/public/PublicEventDetail";

const venue = "Dialogue House\n402 Holloway Road, London N7 6PZ";
const memberEvent = (over: Record<string, unknown> = {}) => ({
  id: "event-id",
  title: "Iftar dinner",
  organizer: "Dialogue Society",
  category: "dinner",
  status: "published",
  audience: "members",
  scope: "branch",
  all_day: false,
  start_at: "2099-02-15T17:30:00Z",
  end_at: "2099-02-15T20:30:00Z",
  start_date: null,
  end_date: null,
  location_type: "in_person",
  location: venue,
  location_tba: false,
  online_url: null,
  latitude: 51.55,
  longitude: -0.11,
  media: [],
  ...over,
});
const publicEvent = (over: Record<string, unknown> = {}) => ({
  id: "event-id",
  title: "Iftar dinner",
  description: "",
  status: "published",
  scope: "branch",
  all_day: false,
  start_at: "2099-02-15T17:30:00Z",
  end_at: "2099-02-15T20:30:00Z",
  start_date: null,
  end_date: null,
  branch_id: null,
  branch: "Islington",
  region_id: null,
  region: "London",
  category: "dinner",
  location: venue,
  is_online: false,
  location_tba: false,
  organizer: null,
  registration: "closed",
  has_image: false,
  map: { latitude: 51.55, longitude: -0.11, precision: "venue" },
  ...over,
});
function setPublic(over: Record<string, unknown> = {}) {
  mocks.publicData = { event: publicEvent(over), image: null, photos: [], signedAt: 0 };
  return mocks.publicData as never;
}
const text = (id: string) => screen.getByTestId(id).textContent;

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.data = { event: memberEvent(), canManage: false, deletion: { canDelete: false } };
});
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
});

describe("member event page key info", () => {
  it("shows the date, time and venue under the title, with the map and both Google Maps buttons (EN)", async () => {
    render(<MemberEventDetail />);
    expect(text("event-key-date")).toBe("Sunday 15 February 2099");
    expect(text("event-key-time")).toContain("17:30 to 20:30");
    expect(text("event-key-venue")).toBe("Dialogue House");
    expect(text("event-key-address")).toBe("402 Holloway Road, London N7 6PZ");
    // Add to calendar sits in the block, next to the date.
    expect(
      screen.getByTestId("event-key-info").contains(screen.getByTestId("event-add-to-calendar")),
    ).toBe(true);
    expect(await screen.findByTestId("venue-map-stub")).toHaveProperty(
      "dataset.point",
      "51.55,-0.11",
    );
    expect(screen.getByTestId("event-map-open").getAttribute("href")).toBe(
      "https://www.google.com/maps/search/?api=1&query=Dialogue%20House%2C%20402%20Holloway%20Road%2C%20London%20N7%206PZ",
    );
    expect(screen.getByTestId("event-map-directions").getAttribute("href")).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=Dialogue%20House%2C%20402%20Holloway%20Road%2C%20London%20N7%206PZ",
    );
    // One small map inside the key info card (no second map further down), the buttons in the card too, and a tap on
    // the map opens Google Maps.
    const card = screen.getByTestId("event-key-info");
    expect(screen.getAllByTestId("event-venue-map")).toHaveLength(1);
    expect(card.contains(screen.getByTestId("event-venue-map"))).toBe(true);
    expect(card.contains(screen.getByTestId("event-map-open"))).toBe(true);
    expect(screen.getByTestId("event-venue-map-link").getAttribute("href")).toBe(
      screen.getByTestId("event-map-open").getAttribute("href"),
    );
  });
  it("speaks Turkish", async () => {
    await act(() => i18n.changeLanguage("tr"));
    render(<MemberEventDetail />);
    expect(text("event-key-date")).toBe("15 Şubat 2099 Pazar");
    expect(text("event-key-time")).toContain("17:30 – 20:30");
    expect(text("event-key-venue")).toBe("Dialogue House");
    expect(text("event-key-address")).toBe("402 Holloway Road, London N7 6PZ");
    expect(screen.getByTestId("event-map-open").textContent).toContain("Google Haritalar'da aç");
    expect(screen.getByTestId("event-map-directions").textContent).toContain("Yol tarifi");
  });
  it("keeps the buttons without a map when the venue was not located", () => {
    mocks.data = { ...mocks.data, event: memberEvent({ latitude: null, longitude: null }) };
    render(<MemberEventDetail />);
    expect(screen.queryByTestId("event-venue-map")).toBeNull();
    expect(screen.getByTestId("event-map-open")).toBeTruthy();
  });
  it("shows Online with the join link and no map for online events", () => {
    mocks.data = {
      ...mocks.data,
      event: memberEvent({
        location_type: "online",
        location: "",
        online_url: "https://meet.example.org/x",
      }),
    };
    render(<MemberEventDetail />);
    expect(screen.getByTestId("event-detail-online-link").getAttribute("href")).toBe(
      "https://meet.example.org/x",
    );
    expect(screen.queryByTestId("event-location-map")).toBeNull();
  });
  it("shows Venue to be confirmed and no map for TBA events", () => {
    mocks.data = { ...mocks.data, event: memberEvent({ location: "", location_tba: true }) };
    render(<MemberEventDetail />);
    expect(text("event-detail-location-tba")).toContain("Venue to be confirmed");
    expect(screen.queryByTestId("event-location-map")).toBeNull();
  });
});

describe("public event page key info", () => {
  it("shows the date, time and venue, the map and the buttons (EN and TR)", async () => {
    const { unmount } = render(<PublicEventDetail id="event-id" initial={setPublic()} />);
    expect(text("event-key-date")).toBe("Sunday 15 February 2099");
    expect(text("event-key-time")).toContain("17:30 to 20:30");
    expect(text("event-key-venue")).toBe("Dialogue House");
    expect(await screen.findByTestId("venue-map-stub")).toBeTruthy();
    expect(screen.getAllByTestId("event-venue-map")).toHaveLength(1);
    expect(
      screen.getByTestId("event-key-info").contains(screen.getByTestId("event-venue-map")),
    ).toBe(true);
    expect(screen.getByTestId("event-map-directions").getAttribute("href")).toContain(
      "destination=Dialogue%20House%2C%20402%20Holloway%20Road",
    );
    unmount();
    await act(() => i18n.changeLanguage("tr"));
    render(<PublicEventDetail id="event-id" initial={setPublic()} />);
    expect(text("event-key-date")).toBe("15 Şubat 2099 Pazar");
    expect(text("event-key-address")).toBe("402 Holloway Road, London N7 6PZ");
    expect(text("event-key-time")).toContain("17:30 – 20:30");
  });
  it("draws no map for a branch-level point, only the buttons", () => {
    render(
      <PublicEventDetail
        id="event-id"
        initial={setPublic({ map: { latitude: 51.5, longitude: -0.1, precision: "branch" } })}
      />,
    );
    expect(screen.queryByTestId("event-venue-map")).toBeNull();
    expect(screen.getByTestId("event-map-open")).toBeTruthy();
  });
  it("has no map or buttons for online and TBA events", () => {
    const { unmount } = render(
      <PublicEventDetail
        id="event-id"
        initial={setPublic({ is_online: true, location: null, map: null })}
      />,
    );
    expect(text("public-event-online")).toContain("Online");
    expect(screen.queryByTestId("event-location-map")).toBeNull();
    unmount();
    render(
      <PublicEventDetail
        id="event-id"
        initial={setPublic({ location: null, location_tba: true })}
      />,
    );
    expect(text("public-event-location")).toContain("Venue to be confirmed");
    expect(screen.queryByTestId("event-location-map")).toBeNull();
  });
});

describe("key info card position", () => {
  const before = (a: HTMLElement, b: HTMLElement) =>
    !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const image = {
    src: "https://img.example/c.jpg",
    small: "https://img.example/c.jpg",
    srcSet: null,
    width: 1280,
    height: 720,
  };
  it("member page: title, photos, key info card, then the rest; directly under the title without photos", () => {
    mocks.data = {
      ...mocks.data,
      event: memberEvent({
        media: [
          {
            id: "m1",
            kind: "image",
            url: "https://img.example/1.jpg",
            position: 0,
            original_name: "1.jpg",
            storage_path: "e/1.jpg",
          },
          {
            id: "m2",
            kind: "document",
            url: "https://img.example/a.docx",
            position: 1,
            original_name: "a.docx",
            storage_path: "e/a.docx",
          },
        ],
      }),
    };
    const { unmount } = render(<MemberEventDetail />);
    const card = screen.getByTestId("event-key-info");
    expect(
      before(screen.getByRole("heading", { level: 1 }), screen.getByTestId("event-detail-gallery")),
    ).toBe(true);
    expect(before(screen.getByTestId("event-detail-gallery"), card)).toBe(true);
    expect(before(card, screen.getByTestId("event-media-document"))).toBe(true);
    unmount();
    mocks.data = { ...mocks.data, event: memberEvent({ media: [] }) };
    render(<MemberEventDetail />);
    expect(screen.queryByTestId("event-detail-gallery")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).closest("header")?.nextElementSibling).toBe(
      screen.getByTestId("event-key-info"),
    );
  });
  it("public page: title, cover and photos, key info card; directly under the title without them", () => {
    mocks.publicData = {
      event: publicEvent({ has_image: true }),
      image,
      photos: [{ id: "p1" }],
      signedAt: 0,
    };
    const { unmount } = render(
      <PublicEventDetail id="event-id" initial={mocks.publicData as never} />,
    );
    const card = screen.getByTestId("event-key-info");
    expect(
      before(screen.getByRole("heading", { level: 1 }), screen.getByTestId("public-event-image")),
    ).toBe(true);
    expect(
      before(
        screen.getByTestId("public-event-image"),
        screen.getByTestId("public-event-photos-stub"),
      ),
    ).toBe(true);
    expect(before(screen.getByTestId("public-event-photos-stub"), card)).toBe(true);
    unmount();
    render(<PublicEventDetail id="event-id" initial={setPublic()} />);
    expect(screen.getByRole("heading", { level: 1 }).closest("header")?.nextElementSibling).toBe(
      screen.getByTestId("event-key-info"),
    );
  });
});

describe("branch and Share in the key info card", () => {
  it("member page: the branch line and Share sit in the card, under the venue and its buttons; none outside", () => {
    mocks.data = {
      ...mocks.data,
      event: memberEvent({ audience: "public" }),
      branchName: "Medway",
      regionName: "South of England",
    };
    render(<MemberEventDetail />);
    const card = screen.getByTestId("event-key-info");
    expect(card.contains(screen.getByTestId("event-detail-branch"))).toBe(true);
    expect(text("event-detail-branch")).toContain("Medway, South of England");
    expect(card.contains(screen.getByTestId("event-share-actions"))).toBe(true);
    const before = (a: Element, b: Element) =>
      !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(
      before(screen.getByTestId("event-map-directions"), screen.getByTestId("event-detail-branch")),
    ).toBe(true);
    expect(
      before(screen.getByTestId("event-detail-branch"), screen.getByTestId("event-share-actions")),
    ).toBe(true);
    expect(screen.getAllByTestId("event-share-button")).toHaveLength(1);
    // The details list keeps scope and capacity only.
    expect(screen.queryByText("South of England", { selector: "dd" })).toBeNull();
  });
  it("public page: the branch line and Share sit in the card", () => {
    render(<PublicEventDetail id="event-id" initial={setPublic()} />);
    const card = screen.getByTestId("event-key-info");
    expect(card.contains(screen.getByTestId("public-event-branch"))).toBe(true);
    expect(text("public-event-branch")).toContain("Islington, London");
    expect(card.contains(screen.getByTestId("event-share-button"))).toBe(true);
    expect(screen.getAllByTestId("event-share-button")).toHaveLength(1);
  });
});

describe("Map / Satellite toggle", () => {
  beforeEach(() => {
    resetSatelliteForTests();
    sessionStorage.clear();
  });
  afterEach(() => {
    mocks.arcgis = null;
  });
  it("is hidden without the ArcGIS key", async () => {
    render(<PublicEventDetail id="event-id" initial={setPublic()} />);
    expect((await screen.findByTestId("venue-map-stub")).dataset["satellite"]).toBe("");
    await act(async () => {});
    expect(screen.queryByTestId("event-venue-map-layer")).toBeNull();
    expect(screen.getByTestId("event-venue-map-credit").textContent).toContain("OpenStreetMap");
  });
  it("with a key: Map by default, Satellite switches the layer and the credit, and the choice lasts for the session", async () => {
    mocks.arcgis = "test-key";
    const { unmount } = render(<PublicEventDetail id="event-id" initial={setPublic()} />);
    const satellite = await screen.findByTestId("event-venue-map-layer-satellite");
    expect(screen.getByTestId("event-venue-map-layer-map").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByTestId("venue-map-stub").dataset["satellite"]).toBe("");
    fireEvent.click(satellite);
    expect(satellite.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("venue-map-stub").dataset["satellite"]).toBe("test-key");
    expect(screen.getByTestId("event-venue-map").dataset["layer"]).toBe("satellite");
    expect(screen.getByTestId("event-venue-map-credit").textContent).toContain("Powered by Esri");
    // The toggle is above the Google Maps link, so a click on it does not open Google Maps; the link stays.
    expect(screen.getByTestId("event-venue-map-link").getAttribute("href")).toContain(
      "google.com/maps",
    );
    unmount();
    // Another event page in the same session opens on Satellite.
    render(<MemberEventDetail />);
    expect(
      (await screen.findByTestId("event-venue-map-layer-satellite")).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.getByTestId("venue-map-stub").dataset["satellite"]).toBe("test-key");
  });
  it("a refused key hides the toggle and goes back to the map, quietly", async () => {
    mocks.arcgis = "bad-key";
    render(<PublicEventDetail id="event-id" initial={setPublic()} />);
    fireEvent.click(await screen.findByTestId("event-venue-map-layer-satellite"));
    fireEvent.click(screen.getByTestId("venue-map-stub-refuse"));
    expect(screen.queryByTestId("event-venue-map-layer")).toBeNull();
    expect(screen.getByTestId("venue-map-stub").dataset["satellite"]).toBe("");
    expect(screen.getByTestId("event-venue-map-credit").textContent).not.toContain("Esri");
  });
});
