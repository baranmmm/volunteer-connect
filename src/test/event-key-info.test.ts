import { describe, expect, it } from "vitest";
import i18n from "@/lib/i18n";
import {
  cardWhen,
  dateBadge,
  findPostcode,
  fullDate,
  googleMapsLinks,
  keyInfoText,
  splitVenue,
  addressWithoutVenue,
  venuePoint,
} from "@/lib/event-key-info";

// Sunday 14 February 2027 (GMT), 17:30 to 20:30 London time.
const timed = {
  all_day: false,
  start_at: "2027-02-14T17:30:00Z",
  end_at: "2027-02-14T20:30:00Z",
  start_date: null,
  end_date: null,
};
const en = i18n.getFixedT("en");
const tr = i18n.getFixedT("tr");

describe("event key info text", () => {
  it("writes the full weekday and date in each language", () => {
    expect(fullDate("2027-02-14T17:30:00Z", "en-GB")).toBe("Sunday 14 February 2027");
    expect(fullDate("2027-02-14T17:30:00Z", "tr-TR")).toBe("14 Şubat 2027 Pazar");
  });
  it("gives the date and the start and end time (London time, also in summer)", () => {
    expect(keyInfoText(timed, "en-GB", en)).toEqual({
      date: "Sunday 14 February 2027",
      time: "17:30 to 20:30",
    });
    expect(keyInfoText(timed, "tr-TR", tr)).toEqual({
      date: "14 Şubat 2027 Pazar",
      time: "17:30 – 20:30",
    });
    // BST: 16:30 UTC is 17:30 in London.
    expect(
      keyInfoText(
        { ...timed, start_at: "2027-06-13T16:30:00Z", end_at: "2027-06-13T19:30:00Z" },
        "en-GB",
        en,
      )?.time,
    ).toBe("17:30 to 20:30");
  });
  it("shows both dates for multi-day events, and All day for date-only events", () => {
    expect(keyInfoText({ ...timed, end_at: "2027-02-15T11:00:00Z" }, "en-GB", en)).toEqual({
      date: "Sunday 14 February 2027 to Monday 15 February 2027",
      time: "Starts 17:30, ends 11:00",
    });
    const allDay = {
      all_day: true,
      start_at: null,
      end_at: null,
      start_date: "2027-02-14",
      end_date: "2027-02-15",
    };
    expect(keyInfoText(allDay, "en-GB", en)).toEqual({
      date: "Sunday 14 February 2027 to Monday 15 February 2027",
      time: "All day",
    });
    expect(keyInfoText({ ...allDay, end_date: null }, "tr-TR", tr)).toEqual({
      date: "14 Şubat 2027 Pazar",
      time: "Tüm gün",
    });
    expect(keyInfoText({ ...timed, start_at: null, end_at: null }, "en-GB", en)).toBeNull();
  });
  it("gives cards a compact line and a day/month badge", () => {
    const now = new Date("2027-01-01T12:00:00Z");
    expect(cardWhen(timed, "en-GB", en, now)).toBe("Sun 14 Feb · 17:30 – 20:30");
    expect(cardWhen(timed, "en-GB", en, new Date("2026-12-01T12:00:00Z"))).toBe(
      "Sun 14 Feb 2027 · 17:30 – 20:30",
    );
    expect(dateBadge(timed, "en-GB")).toEqual({ day: "14", month: "Feb" });
    expect(dateBadge(timed, "tr-TR")).toEqual({ day: "14", month: "Şub" });
  });
});

describe("venue and map links", () => {
  it("splits the venue name from the address (first line, else first comma)", () => {
    expect(splitVenue("Dialogue House\n402 Holloway Road\nLondon N7 6PZ")).toEqual({
      venue: "Dialogue House",
      address: "402 Holloway Road, London N7 6PZ",
    });
    expect(splitVenue("Dialogue House, 402 Holloway Road, London N7 6PZ")).toEqual({
      venue: "Dialogue House",
      address: "402 Holloway Road, London N7 6PZ",
    });
    expect(splitVenue("Town Hall")).toEqual({ venue: "Town Hall", address: null });
  });
  it("never repeats the venue name as the address", () => {
    expect(splitVenue("St.John's Church, St.John's Church")).toEqual({
      venue: "St.John's Church",
      address: null,
    });
    expect(
      splitVenue("St John's Church\nSt Johns Church, Railway Street, Chatham ME4 4JT"),
    ).toEqual({
      venue: "St John's Church",
      address: "Railway Street, Chatham ME4 4JT",
    });
    expect(addressWithoutVenue("Town Hall", "  town hall ")).toBeNull();
    expect(addressWithoutVenue("Town Hall", "")).toBeNull();
    expect(addressWithoutVenue("Town Hall", "Eastgate, Rochester")).toBe("Eastgate, Rochester");
  });
  it("builds the Google Maps search and directions links with the encoded address", () => {
    const links = googleMapsLinks("Dialogue House\n402 Holloway Road, London N7 6PZ & Co");
    expect(links.search).toBe(
      "https://www.google.com/maps/search/?api=1&query=Dialogue%20House%2C%20402%20Holloway%20Road%2C%20London%20N7%206PZ%20%26%20Co",
    );
    expect(links.directions).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=Dialogue%20House%2C%20402%20Holloway%20Road%2C%20London%20N7%206PZ%20%26%20Co",
    );
  });
  it("finds a UK postcode in an address", () => {
    expect(findPostcode("402 Holloway Road, London n76pz")).toBe("N7 6PZ");
    expect(findPostcode("10 Downing St, SW1A 2AA")).toBe("SW1A 2AA");
    expect(findPostcode("Town Hall, Rochester")).toBeNull();
  });
  it("accepts only full coordinates", () => {
    expect(venuePoint(51.5, -0.1)).toEqual({ latitude: 51.5, longitude: -0.1 });
    expect(venuePoint(null, -0.1)).toBeNull();
    expect(venuePoint(undefined, undefined)).toBeNull();
  });
});
