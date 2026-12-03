import { describe, expect, it } from "vitest";
import i18next, { type TFunction } from "i18next";
import en from "@/locales/en.json";
import tr from "@/locales/tr.json";
import {
  MESSAGE_LIMITS,
  conversationTitle,
  personName,
  validateMessage,
  validateNote,
  type ConversationItem,
} from "@/lib/messages";
import { approvalWaitingTotal, requestViewSearch } from "@/lib/request-view";
import { notification, type Notification } from "@/lib/notifications";
import { notificationText } from "@/lib/notification-text";
import { buildPushMessage } from "@/lib/push/payload";
import { digestLines, renderEmail, type RenderContext } from "@/lib/email/templates";
import { errorKey } from "@/lib/i18n";

// Messages (20261228090000_messages.sql): the client rules, titles, notice texts, push and emails. The database
// enforces who may write to whom, visibility, blocks and limits (src/test/messages-db.test.ts).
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
const C = "11111111-1111-4111-8111-111111111111";
const ORIGIN = "https://hub.example.org";

const item = (over: Partial<ConversationItem>): ConversationItem => ({
  id: C,
  kind: "direct",
  is_group: false,
  subject: null,
  branch: null,
  branch_id: null,
  status: null,
  waiting_on: null,
  side: null,
  can_add: false,
  can_leave: false,
  muted: false,
  members: [],
  last: null,
  last_at: "2027-01-04T10:00:00Z",
  unread: 0,
  ...over,
});

describe("Messages rules and titles", () => {
  it("a message is 1 to 2,000 characters; a report note 1 to 1,000", () => {
    expect(validateMessage("Hi")).toBeNull();
    expect(validateMessage("  \n ")).toBe("messages.errors.body");
    expect(validateMessage("x".repeat(MESSAGE_LIMITS.body))).toBeNull();
    expect(validateMessage("x".repeat(2001))).toBe("messages.errors.body");
    expect(validateNote("Abusive")).toBeNull();
    expect(validateNote("x".repeat(1001))).toBe("messages.errors.note");
  });

  it("titles: the other people's names (a deleted account as Deleted user), or the Contact us subject", () => {
    const member = (name: string | null) => ({ id: C, name, role: "volunteer", blocked: false });
    expect(conversationTitle(item({ members: [member("Ayşe")] }), "Deleted user")).toBe("Ayşe");
    expect(
      conversationTitle(
        item({ is_group: true, members: [member("Ayşe"), member(null)] }),
        "Deleted user",
      ),
    ).toBe("Ayşe, Deleted user");
    expect(conversationTitle(item({ kind: "contact", subject: "Hall" }), "Deleted user")).toBe(
      "Hall",
    );
    expect(personName("  ", "Silinmiş kullanıcı")).toBe("Silinmiş kullanıcı");
  });

  it("maps the database's messages to texts in both languages", async () => {
    const [tEn, tTr] = [await translator("en"), await translator("tr")];
    for (const [message, key] of [
      ["Choose who to message", "messages.errors.choose"],
      ["A conversation can have up to 20 people", "messages.errors.tooMany"],
      ["You cannot message one of these people", "messages.errors.notAllowed"],
      ["You can start up to 10 conversations a day", "messages.errors.dailyLimit"],
      ["You can send up to 60 messages an hour", "messages.errors.hourlyLimit"],
      ["Add a note (up to 1,000 characters)", "messages.errors.note"],
      ["You have already reported this message", "messages.errors.alreadyReported"],
      ["You can send up to 10 reports a day", "messages.errors.reportLimit"],
    ] as const) {
      expect(errorKey(new Error(message))).toBe(key);
      expect(tEn(key)).not.toBe(key);
      expect(tTr(key)).not.toBe(tEn(key));
    }
  });

  it("every Messages text exists in both languages", () => {
    const keys = (tree: Tree, prefix = ""): string[] =>
      Object.entries(tree).flatMap(([k, v]) =>
        typeof v === "string" ? [`${prefix}${k}`] : keys(v, `${prefix}${k}.`),
      );
    const messages = (lang: unknown) => (lang as { messages: Tree }).messages;
    expect(keys(messages(tr)).sort()).toEqual(keys(messages(en)).sort());
  });
});

describe("Requests links and counts", () => {
  it("accepts ?report= (a valid id only) and keeps ?message= for older Contact us links", () => {
    expect(requestViewSearch({ tab: "review", report: C })).toEqual({ tab: "review", report: C });
    expect(requestViewSearch({ report: "x" })).toEqual({});
    expect(requestViewSearch({ message: C })).toEqual({ message: C });
  });
  it("counts open reports with everything else waiting", () => {
    expect(approvalWaitingTotal({ shared: 1, messageReports: 2 })).toBe(3);
  });
});

describe("Messages notices", () => {
  const base = {
    id: "22222222-2222-4222-8222-222222222222",
    entity_id: C,
    title: "",
    created_at: "2027-01-04T10:00:00Z",
    read_at: null,
    actor_name: "Ayşe",
  };
  const parse = (over: Partial<Notification>) =>
    notification.parse({
      ...base,
      kind: "message_received",
      entity_type: "conversation",
      link: `/messages/${C}`,
      payload: { count: 1 },
      ...over,
    });

  it("texts name the sender and the count, never the message", async () => {
    const t = await translator("en");
    expect(notificationText(parse({}), t, "en")).toBe("Ayşe sent you a new message");
    expect(notificationText(parse({ payload: { count: 3 } }), t, "en")).toBe(
      "Ayşe: 3 new messages",
    );
    expect(notificationText(parse({ actor_name: null }), t, "en")).toBe(
      "Deleted user sent you a new message",
    );
    const report = parse({
      kind: "message_reported",
      entity_type: "message_report",
      link: `/requests?tab=review&report=${C}`,
      payload: { branch: "Medway" },
    });
    expect(notificationText(report, await translator("tr"), "tr")).toBe(
      "Ayşe, Medway şubesinde bir mesajı şikâyet etti",
    );
  });

  it("push: a generic title and the sender's name, never the text", () => {
    const m = buildPushMessage({
      kind: "message_received",
      payload: { count: 2 },
      link: `/messages/${C}`,
      notificationId: base.id,
      language: "en",
      actorName: "Ayşe",
    });
    expect(m).toMatchObject({ title: "New message", body: "From Ayşe", url: `/messages/${C}` });
    const tr = buildPushMessage({
      kind: "message_received",
      payload: {},
      link: `/messages/${C}`,
      notificationId: base.id,
      language: "tr",
      actorName: null,
    });
    expect(tr.title).toBe("Yeni mesaj");
    expect(tr.body).not.toContain("null");
    // Other kinds never carry a name.
    expect(
      buildPushMessage({
        kind: "task_assigned",
        link: "/tasks",
        notificationId: base.id,
        actorName: "Ayşe",
      }).body,
    ).not.toContain("Ayşe");
  });

  it("email: the daily summary counts conversations; a report email names the reporter and branch only", () => {
    expect(digestLines({ message_received: 2 }, "en")).toEqual([
      "2 conversations with new messages",
    ]);
    expect(digestLines({ message_received: 1 }, "tr")).toEqual(["Yeni mesaj olan 1 konuşma"]);
    const ctx = {
      origin: ORIGIN,
      toEmail: "m@example.org",
      toName: "Sam",
      language: "en",
      from: { email: "events@example.org" },
      payload: { type: "review" },
      notice: {
        kind: "message_reported",
        title: "",
        link: `/requests?tab=review&report=${C}`,
        payload: { branch: "Medway" },
        actor_name: "Ayşe",
      },
      links: { noticeUnsubscribe: `${ORIGIN}/e/notices?t=tok` },
    } as RenderContext;
    const email = renderEmail("notice", ctx);
    expect(email.subject).toBe("A reported message is waiting for your review");
    expect(email.text).toContain("Ayşe reported a message (Medway).");
    expect(email.text).toContain(`${ORIGIN}/requests?tab=review&report=${C}`);
  });
});
