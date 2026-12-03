import { describe, expect, it } from "vitest";
import i18next, { type TFunction } from "i18next";
import en from "@/locales/en.json";
import tr from "@/locales/tr.json";
import { CONTACT_LIMITS, validateContact, validateReply } from "@/lib/contact-messages";
import { approvalWaitingTotal, requestViewSearch } from "@/lib/request-view";
import { notification, type Notification } from "@/lib/notifications";
import { notificationText } from "@/lib/notification-text";
import { buildPushMessage } from "@/lib/push/payload";
import { renderEmail, type RenderContext } from "@/lib/email/templates";
import { errorKey } from "@/lib/i18n";

// Contact us (20261227090100_contact_messages.sql): the client rules, links, counts and notice texts. The database
// enforces the rules, limits and visibility (src/test/contact-messages-db.test.ts).
type Tree = { [key: string]: string | Tree };
async function translator(lang: "en" | "tr"): Promise<TFunction> {
  const instance = i18next.createInstance();
  await instance.init({
    lng: lang,
    fallbackLng: "en",
    interpolation: { escapeValue: false },
    resources: { en: { translation: en as Tree }, tr: { translation: tr as Tree } },
  });
  return instance.t;
}
const MESSAGE = "11111111-1111-4111-8111-111111111111";
const ORIGIN = "https://hub.example.org";

describe("Contact us form", () => {
  const ok = { branch_id: MESSAGE, subject: "Room booking", body: "Can we use the hall?" };
  it("needs a branch, a subject up to 120 and a message up to 2,000 characters", () => {
    expect(validateContact(ok)).toEqual({});
    expect(validateContact({ branch_id: "", subject: " ", body: "\n" })).toEqual({
      branch_id: "contact.errors.branch",
      subject: "contact.errors.subject",
      body: "contact.errors.body",
    });
    expect(validateContact({ ...ok, subject: "x".repeat(CONTACT_LIMITS.subject) })).toEqual({});
    expect(validateContact({ ...ok, subject: "x".repeat(121) }).subject).toBe(
      "contact.errors.subject",
    );
    expect(validateContact({ ...ok, body: "x".repeat(2001) }).body).toBe("contact.errors.body");
    expect(validateReply("  ")).toBe("contact.errors.body");
    expect(validateReply("Thanks")).toBeNull();
  });

  it("maps the database's messages to texts in both languages", async () => {
    const [tEn, tTr] = [await translator("en"), await translator("tr")];
    for (const [message, key] of [
      ["You can send up to 5 messages a day", "contact.errors.dailyLimit"],
      ["You can send up to 30 replies a day", "contact.errors.replyLimit"],
      ["Choose one of your branches", "contact.errors.branch"],
      ["Subject is required (up to 120 characters)", "contact.errors.subject"],
      ["Message is required (up to 2,000 characters)", "contact.errors.body"],
    ] as const) {
      expect(errorKey(new Error(message))).toBe(key);
      expect(tEn(key)).not.toBe(key);
      expect(tTr(key)).not.toBe(tEn(key));
    }
  });
});

describe("Requests links and counts", () => {
  it("opens a message thread from ?message= (a valid id only)", () => {
    expect(requestViewSearch({ tab: "review", message: MESSAGE })).toEqual({
      tab: "review",
      message: MESSAGE,
    });
    expect(requestViewSearch({ message: "../x" })).toEqual({});
    expect(requestViewSearch({ tab: "other" })).toEqual({});
  });

  it("counts messages waiting for the branch team with everything else waiting", () => {
    expect(approvalWaitingTotal({ shared: 2, contactMessages: 3 })).toBe(5);
    expect(approvalWaitingTotal({ shared: 1, contactMessages: undefined })).toBe(1);
  });
});

describe("Contact us notices", () => {
  const base = {
    id: "22222222-2222-4222-8222-222222222222",
    entity_type: "contact_message",
    entity_id: MESSAGE,
    title: "Room booking",
    link: `/requests?tab=review&message=${MESSAGE}`,
    created_at: "2027-01-04T10:00:00Z",
    read_at: null,
    actor_name: "Ayşe",
  };
  const parse = (over: Partial<Notification>) =>
    notification.parse({ ...base, kind: "contact_message_received", payload: {}, ...over });

  it("reads the new kinds and says who wrote, to which branch, or that the team replied", async () => {
    const t = await translator("en");
    expect(notificationText(parse({ payload: { branch: "Medway" } }), t, "en")).toBe(
      "Ayşe sent a message to Medway: “Room booking”",
    );
    expect(notificationText(parse({ payload: { branch: "Medway", reply: true } }), t, "en")).toBe(
      "Ayşe replied to their message to Medway: “Room booking”",
    );
    const reply = parse({ kind: "contact_message_reply", payload: { branch: "Medway" } });
    expect(notificationText(reply, t, "en")).toBe(
      "The Medway team replied to your message “Room booking”",
    );
    expect(notificationText(reply, await translator("tr"), "tr")).toBe(
      "Medway ekibi “Room booking” mesajınızı yanıtladı",
    );
  });

  it("push shows a generic title, never the subject or the message", () => {
    for (const kind of ["contact_message_received", "contact_message_reply"]) {
      const m = buildPushMessage({
        kind,
        payload: { branch: "Medway" },
        link: `/requests?message=${MESSAGE}`,
        notificationId: base.id,
        language: "en",
      });
      expect(m.title).toBe(
        kind === "contact_message_reply"
          ? "Your message has a reply"
          : "New message for your branch",
      );
      expect(`${m.title} ${m.body}`).not.toContain("Room booking");
      expect(m.url).toBe(`/requests?message=${MESSAGE}`);
    }
  });

  it("emails name the branch and subject and link to the thread (not the message text)", () => {
    const ctx = (kind: string, payload: Record<string, unknown>, language: "en" | "tr" = "en") =>
      ({
        origin: ORIGIN,
        toEmail: "m@example.org",
        toName: "Sam",
        language,
        from: { email: "events@example.org" },
        payload: { type: kind === "contact_message_reply" ? "request_decided" : "review" },
        notice: {
          kind,
          title: "Room booking",
          link: `/requests?message=${MESSAGE}`,
          payload,
          actor_name: "Ayşe",
        },
        links: { noticeUnsubscribe: `${ORIGIN}/e/notices?t=tok` },
      }) as RenderContext;
    const received = renderEmail("notice", ctx("contact_message_received", { branch: "Medway" }));
    expect(received.subject).toBe("New message: Room booking");
    expect(received.text).toContain("Ayşe sent a message to Medway:");
    expect(received.text).toContain(`Open the message: ${ORIGIN}/requests?message=${MESSAGE}`);
    const again = renderEmail(
      "notice",
      ctx("contact_message_received", { branch: "Medway", reply: true }),
    );
    expect(again.subject).toBe("Reply to a message: Room booking");
    const reply = renderEmail("notice", ctx("contact_message_reply", { branch: "Medway" }, "tr"));
    expect(reply.subject).toBe("Mesajınıza yanıt: Room booking");
    expect(reply.text).toContain("Medway ekibi mesajınızı yanıtladı:");
  });
});
