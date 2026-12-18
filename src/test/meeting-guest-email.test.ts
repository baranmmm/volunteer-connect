// Meeting guests (20270115090000): the invitation, "Updated" and cancellation emails, and the form helpers that decide
// what a save sends.
import { describe, expect, it } from "vitest";
import { renderEmail, type EmailMeetingGuest, type RenderContext } from "@/lib/email/templates";
import {
  guestsInput,
  guestStillInvited,
  initialGuests,
  type GuestDraft,
} from "@/components/meetings/MeetingGuestsField";
import { validateMeetingGuest } from "@/lib/meetings";

const ORIGIN = "https://hub.example.org";
const GUEST = "22222222-2222-4222-8222-222222222222";
const guest: EmailMeetingGuest = {
  guestId: GUEST,
  name: "Ada Guest",
  updated: false,
  title: "Partners <b>meeting</b>",
  startsAt: "2027-06-01T17:00:00Z",
  endsAt: "2027-06-01T18:00:00Z",
  locationType: "in_person",
  location: "Hall 1",
  onlineUrl: null,
  host: "Camden",
  sequence: 0,
};
const ctx = (g: Partial<EmailMeetingGuest> = {}): RenderContext => ({
  origin: ORIGIN,
  toEmail: "ada@example.org",
  from: { email: "hub@example.org", name: "Dialogue Society" },
  meetingGuest: { ...guest, ...g },
  now: new Date("2027-05-01T10:00:00Z"),
});

describe("meeting guest emails", () => {
  it("an invitation: subject, host, place, a REQUEST calendar file with the guest's UID, the privacy link", () => {
    const mail = renderEmail("meeting_guest_invite", ctx());
    expect(mail.subject).toBe("Invitation: Partners <b>meeting</b>");
    expect(mail.text).toContain("Dialogue Society Camden");
    expect(mail.text).toContain("Hall 1");
    expect(mail.text).toContain(`${ORIGIN}/privacy/attendees`);
    expect(mail.html).not.toContain("<b>meeting</b>");
    expect(mail.attachments.map((a) => a.name)).toEqual(["invite.ics"]);
    const ics = mail.attachments[0]!.content;
    expect(ics).toContain("METHOD:REQUEST");
    expect(ics).toContain(`meeting-guest-${GUEST}`);
    expect(ics).toContain("SEQUENCE:0");
  });

  it("'Updated' after a change; the online link only in the body, never in the calendar file", () => {
    const url = "https://meet.example.org/abc";
    const mail = renderEmail(
      "meeting_guest_invite",
      ctx({ updated: true, locationType: "online", location: null, onlineUrl: url, sequence: 2 }),
    );
    expect(mail.subject).toBe("Updated: Partners <b>meeting</b>");
    expect(mail.text).toContain(url);
    expect(mail.attachments[0]!.content).not.toContain(url);
    expect(mail.attachments[0]!.content).toContain("SEQUENCE:2");
  });

  it("a cancellation: CANCEL calendar file", () => {
    const mail = renderEmail("meeting_guest_cancelled", ctx({ sequence: 1 }));
    expect(mail.subject).toBe("Cancelled: Partners <b>meeting</b>");
    expect(mail.attachments.map((a) => a.name)).toEqual(["cancelled.ics"]);
    expect(mail.attachments[0]!.content).toContain("METHOD:CANCEL");
    expect(mail.attachments[0]!.content).toContain(`meeting-guest-${GUEST}`);
  });
});

describe("meeting guest form helpers", () => {
  const draft = (g: Partial<GuestDraft>): GuestDraft => ({
    key: "k",
    name: "Ada",
    organisation: "",
    email: "",
    sendInvite: false,
    invited: false,
    sentEmail: null,
    ...g,
  });

  it("validates the name and the email", () => {
    expect(validateMeetingGuest({ name: "  " })).toBe("meetings.guests.errors.name");
    expect(validateMeetingGuest({ name: "x".repeat(121) })).toBe("meetings.guests.errors.tooLong");
    expect(validateMeetingGuest({ name: "Ada", email: "nope" })).toBe(
      "meetings.guests.errors.email",
    );
    expect(validateMeetingGuest({ name: "Ada", email: "ada@example.org" })).toBeNull();
    expect(validateMeetingGuest({ name: "Ada" })).toBeNull();
  });

  it("asks for an invitation only with an email, a ticked box, and not again for the same address", () => {
    expect(
      guestsInput([
        draft({ name: " Ada ", organisation: " ", email: " ADA@Example.org ", sendInvite: true }),
      ]),
    ).toEqual([{ name: "Ada", organisation: null, email: "ada@example.org", send_invite: true }]);
    expect(guestsInput([draft({ sendInvite: true })])).toEqual([
      { name: "Ada", organisation: null, email: null },
    ]);
    expect(guestsInput([draft({ email: "a@example.org" })])[0]).not.toHaveProperty("send_invite");

    const [saved] = initialGuests([
      { id: "g1", name: "Ada", organisation: "Org", email: "a@example.org", invited: true },
    ]);
    expect(saved!.sendInvite).toBe(false);
    expect(guestStillInvited(saved!)).toBe(true);
    expect(guestsInput([{ ...saved!, sendInvite: true }])).toEqual([
      { id: "g1", name: "Ada", organisation: "Org", email: "a@example.org" },
    ]);
    // A new address can be invited again.
    const moved = { ...saved!, email: "new@example.org", sendInvite: true };
    expect(guestStillInvited(moved)).toBe(false);
    expect(guestsInput([moved])[0]).toMatchObject({
      id: "g1",
      email: "new@example.org",
      send_invite: true,
    });
  });
});
