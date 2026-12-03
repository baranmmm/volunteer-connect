import { describe, expect, it } from "vitest";
import { meetingPlacePending, validateMeetingForm } from "@/lib/meetings";

// Optional meeting place (20261227090000_meeting_place_optional.sql): the form no longer requires a location or a
// link, a given link must still be https, and an empty place shows the "to be confirmed" text instead.
describe("optional meeting place", () => {
  const base = {
    title: "Weekly",
    start: new Date("2027-01-04T18:00:00Z"),
    end: new Date("2027-01-04T19:00:00Z"),
    needsAudience: false,
    audience: null,
  };

  it("saves without a location or a link; a given link must be https", () => {
    expect(
      validateMeetingForm({ ...base, location_type: "in_person", location: "", online_url: "" }),
    ).toEqual({});
    expect(
      validateMeetingForm({ ...base, location_type: "online", location: "", online_url: "  " }),
    ).toEqual({});
    expect(
      validateMeetingForm({
        ...base,
        location_type: "online",
        location: "",
        online_url: "http://x.org",
      }),
    ).not.toEqual({});
    expect(
      validateMeetingForm({
        ...base,
        location_type: "online",
        location: "",
        online_url: "https://x.org/m",
      }),
    ).toEqual({});
  });

  it("says which part of the place is still to come", () => {
    expect(meetingPlacePending({ location_type: "in_person", location: null })).toBe("location");
    expect(meetingPlacePending({ location_type: "in_person", location: "  " })).toBe("location");
    expect(meetingPlacePending({ location_type: "in_person", location: "Hall" })).toBeNull();
    expect(meetingPlacePending({ location_type: "online", online_url: null })).toBe("link");
    expect(
      meetingPlacePending({ location_type: "online", online_url: "https://x.org" }),
    ).toBeNull();
  });
});
