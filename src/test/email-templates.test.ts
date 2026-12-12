import { describe, expect, it } from "vitest";
import {
  absoluteAppLink,
  digestLines,
  escapeHtml,
  renderEmail,
  type EmailEvent,
  type RenderContext,
} from "@/lib/email/templates";

const ORIGIN = "https://hub.example.org";
const EVENT_ID = "11111111-1111-4111-8111-111111111111";
const REG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const event: EmailEvent = {
  id: EVENT_ID,
  title: "Dinner <script>alert(1)</script> & talk",
  description: "Bring a friend",
  location: "Hall 1",
  location_type: "in_person",
  location_tba: false,
  all_day: false,
  start_at: "2027-06-01T17:00:00Z",
  end_at: "2027-06-01T19:00:00Z",
  start_date: null,
  end_date: null,
  ics_sequence: 0,
  status: "published",
  branch: "Camden",
};
const now = new Date("2027-05-01T10:00:00Z");
const guestCtx = (over: Partial<RenderContext> = {}): RenderContext => ({
  origin: ORIGIN,
  toEmail: "guest@example.org",
  toName: "Ada <b>",
  from: { email: "events@example.org", name: "Dialogue Society" },
  event,
  registration: { id: REG, status: "registered", places: 2, guest: true, waitlist_position: null },
  links: {
    guestConfirm: `${ORIGIN}/e/confirm?t=confirm-token`,
    cancel: `${ORIGIN}/e/cancel?t=cancel-token`,
  },
  now,
  ...over,
});

describe("email templates", () => {
  it("guest_confirm links to /e/confirm and says 48 hours", () => {
    const r = renderEmail(
      "guest_confirm",
      guestCtx({
        registration: {
          id: REG,
          status: "pending",
          places: 1,
          guest: true,
          waitlist_position: null,
        },
      }),
    );
    expect(r.subject).toContain("Confirm your registration");
    expect(r.text).toContain(`${ORIGIN}/e/confirm?t=confirm-token`);
    expect(r.html).toContain(`href="${ORIGIN}/e/confirm?t=confirm-token"`);
    expect(r.text).toContain("48 hours");
    expect(r.attachments).toHaveLength(0);
  });

  it("escapes user text in HTML and keeps it readable in text", () => {
    const r = renderEmail(
      "registration_confirmed",
      guestCtx({ payload: { status: "registered" } }),
    );
    expect(r.html).not.toContain("<script>");
    expect(r.html).toContain(escapeHtml(event.title));
    expect(r.html).toContain("Hello Ada &lt;b&gt;,");
    expect(r.text).toContain(event.title);
    expect(r.html).not.toMatch(/<img/i);
    expect(r.html).toContain("#008AC4");
  });

  it("registered guests get an .ics invite, the cancel link and London times", () => {
    const r = renderEmail(
      "registration_confirmed",
      guestCtx({ payload: { status: "registered" } }),
    );
    expect(r.subject).toMatch(/^You're registered/);
    expect(r.attachments).toHaveLength(1);
    expect(r.attachments[0]!.name).toBe("invite.ics");
    expect(r.attachments[0]!.content).toContain("METHOD:REQUEST");
    expect(r.attachments[0]!.content).toContain(`UID:${REG}@dialoguesociety-hub`);
    expect(r.text).toContain(`${ORIGIN}/e/cancel?t=cancel-token`);
    // 17:00 UTC in June is 18:00 in London.
    expect(r.text).toContain("18:00 – 20:00 (UK time)");
    expect(r.text).toContain("Places: 2");
  });

  it("waitlisted confirmations show the position and carry no .ics", () => {
    const r = renderEmail(
      "registration_confirmed",
      guestCtx({
        registration: {
          id: REG,
          status: "waitlisted",
          places: 1,
          guest: true,
          waitlist_position: 3,
        },
        payload: { status: "waitlisted" },
      }),
    );
    expect(r.subject).toMatch(/waiting list/);
    expect(r.text).toContain("number 3 on the waiting list");
    expect(r.attachments).toHaveLength(0);
  });

  it("promoted and resent variants", () => {
    expect(
      renderEmail("registration_confirmed", guestCtx({ payload: { promoted: true } })).subject,
    ).toMatch(/place is now available/);
    expect(
      renderEmail("registration_confirmed", guestCtx({ payload: { resent: true } })).text,
    ).toContain("details again");
  });

  it('members link to the event in the app and get the "Can\'t make it?" cancel link too', () => {
    const r = renderEmail(
      "registration_confirmed",
      guestCtx({
        registration: {
          id: REG,
          status: "registered",
          places: 1,
          guest: false,
          waitlist_position: null,
        },
      }),
    );
    expect(r.text).toContain(`${ORIGIN}/events/${EVENT_ID}`);
    expect(r.text).toContain("in the Dialogue Society Platform");
    expect(r.text).toContain("Can't make it?");
    expect(r.text).toContain(`Cancel my registration: ${ORIGIN}/e/cancel?t=cancel-token`);
  });

  it("reminders: two days before or today, with the map, Add to Google Calendar, the .ics and the cancel link", () => {
    const two = renderEmail("event_reminder", guestCtx({ payload: { when: "two_days" } }));
    expect(two.subject).toMatch(/^Reminder: /);
    expect(two.text).toContain("takes place in two days");
    const today = renderEmail("event_reminder", guestCtx({ payload: { when: "today" } }));
    expect(today.subject).toMatch(/^Today: /);
    expect(today.text).toContain("takes place today");
    for (const r of [two, today]) {
      expect(r.text).toContain("https://www.google.com/maps/search/?api=1&query=Hall%201");
      expect(r.text).toContain("https://calendar.google.com/calendar/render?action=TEMPLATE&text=");
      expect(r.text).toContain("dates=20270601T170000Z%2F20270601T190000Z");
      expect(r.text).toContain(`${ORIGIN}/e/cancel?t=cancel-token`);
      expect(r.attachments).toHaveLength(1);
      expect(r.attachments[0]!.content).toContain("METHOD:REQUEST");
      expect(r.attachments[0]!.content).toContain(`UID:${REG}@`);
    }
    const online = renderEmail(
      "event_reminder",
      guestCtx({ event: { ...event, location_type: "online", location: "" } }),
    );
    expect(online.text).not.toContain("google.com/maps");
    const tba = renderEmail(
      "event_reminder",
      guestCtx({ event: { ...event, location_tba: true } }),
    );
    expect(tba.text).not.toContain("google.com/maps");
    expect(tba.text).not.toContain("location=");
  });

  it("no cancel link once the event has started", () => {
    const r = renderEmail("event_reminder", guestCtx({ now: new Date("2027-06-01T18:00:00Z") }));
    expect(r.text).not.toContain("/e/cancel");
    expect(renderEmail("event_reminder", guestCtx()).text).toContain("/e/cancel");
  });

  it("TBA and online places, never an online link", () => {
    const tba = renderEmail(
      "registration_confirmed",
      guestCtx({ event: { ...event, location_tba: true, location: "" } }),
    );
    expect(tba.text).toContain("Where: To be announced");
    const online = renderEmail(
      "registration_confirmed",
      guestCtx({ event: { ...event, location_type: "online", location: "" } }),
    );
    expect(online.text).toContain("Where: Online");
    expect(online.text).not.toContain("Join online");
  });

  it("online events: the joining link only when the sender provides it (confirmed place), never in the .ics", () => {
    const link = "https://meet.example.org/room-42";
    const onlineEvent = { ...event, location_type: "online", location: "" };
    const confirmed = renderEmail(
      "registration_confirmed",
      guestCtx({ event: onlineEvent, onlineUrl: link }),
    );
    expect(confirmed.text).toContain(`Join online: ${link}`);
    expect(confirmed.html).toContain(`href="${link}"`);
    expect(confirmed.attachments[0]!.content).not.toContain("meet.example.org");
    const reminder = renderEmail(
      "event_reminder",
      guestCtx({ event: onlineEvent, onlineUrl: link }),
    );
    expect(reminder.text).toContain(`Join online: ${link}`);
    const waitlisted = renderEmail(
      "registration_confirmed",
      guestCtx({
        event: onlineEvent,
        registration: {
          id: REG,
          status: "waitlisted",
          places: 1,
          guest: true,
          waitlist_position: 2,
        },
      }),
    );
    expect(waitlisted.text).not.toContain("meet.example.org");
    expect(waitlisted.text).toContain("joining link when a place becomes available");
    const update = renderEmail("event_update", guestCtx({ event: onlineEvent, onlineUrl: link }));
    expect(update.text).not.toContain("meet.example.org");
  });

  it("event_update: location announced, same UID, current sequence", () => {
    const r = renderEmail(
      "event_update",
      guestCtx({ event: { ...event, ics_sequence: 2 }, payload: { location_announced: true } }),
    );
    expect(r.subject).toMatch(/^Location announced/);
    expect(r.attachments[0]!.content).toContain("SEQUENCE:2");
    expect(r.attachments[0]!.content).toContain(`UID:${REG}@dialoguesociety-hub`);
    const plain = renderEmail("event_update", guestCtx({ payload: { location_announced: false } }));
    expect(plain.subject).toMatch(/^Event update/);
  });

  it("cancellations attach METHOD:CANCEL (the sequence passed in already includes the attendee offset)", () => {
    const own = renderEmail(
      "registration_cancelled",
      guestCtx({
        event: { ...event, ics_sequence: 2 },
        registration: {
          id: REG,
          status: "cancelled",
          places: 1,
          guest: true,
          waitlist_position: null,
        },
      }),
    );
    expect(own.attachments[0]!.content).toContain("METHOD:CANCEL");
    expect(own.attachments[0]!.content).toContain("SEQUENCE:2");
    expect(own.text).not.toContain("/e/cancel");
    const ev = renderEmail(
      "event_cancelled",
      guestCtx({ event: { ...event, status: "cancelled", ics_sequence: 3 } }),
    );
    expect(ev.attachments[0]!.content).toContain("SEQUENCE:3");
    expect(ev.attachments[0]!.content).toContain("STATUS:CANCELLED");
    expect(ev.text).not.toContain("/e/cancel");
  });

  it("event, guest and subscriber emails in Turkish: every template, Turkish labels and dates, no English left", () => {
    const tr = (over: Partial<RenderContext> = {}) => guestCtx({ language: "tr", ...over });
    const member = {
      id: REG,
      status: "registered",
      places: 1,
      guest: false,
      waitlist_position: null,
    };
    const cases: [Parameters<typeof renderEmail>[0], RenderContext, string][] = [
      [
        "guest_confirm",
        tr({ registration: { ...member, guest: true, status: "pending" } }),
        "Kaydınızı onaylayın",
      ],
      ["registration_confirmed", tr(), "Kaydınız tamam"],
      [
        "registration_confirmed",
        tr({ registration: { ...member, status: "waitlisted", waitlist_position: 2 } }),
        "Bekleme listesinde 2. sıradasınız",
      ],
      ["registration_confirmed", tr({ payload: { promoted: true } }), "Sizin için bir yer açıldı"],
      ["event_update", tr(), "Etkinlik güncellemesi"],
      ["event_reminder", tr({ payload: { when: "today" } }), "Bugün:"],
      ["event_reminder", tr({ payload: { when: "two_days" } }), "iki gün sonra"],
      ["registration_cancelled", tr({ registration: member }), "Kayıt iptal edildi"],
      ["event_cancelled", tr(), "Etkinlik iptal edildi"],
      [
        "subscriber_confirm",
        tr({ links: { subscriberConfirm: `${ORIGIN}/updates/confirm?t=x` } }),
        "Aboneliğinizi onaylayın",
      ],
      ["event_announcement", tr({ links: { unsubscribe: `${ORIGIN}/u` } }), "Yeni etkinlik"],
      ["event_announcement_test", tr({ links: { unsubscribe: `${ORIGIN}/u` } }), "[Deneme]"],
    ];
    for (const [template, ctx, phrase] of cases) {
      const r = renderEmail(template, ctx);
      expect(`${r.subject}\n${r.text}`, template).toContain(phrase);
      expect(r.html, template).toContain('<html lang="tr">');
      expect(r.text, template).toContain("Merhaba Ada <b>,");
      expect(r.text, template).not.toMatch(
        /\b(Hello|When:|Where:|Hosted by|Cancel my registration)\b/,
      );
    }
    const reminder = renderEmail("event_reminder", tr());
    expect(reminder.text).toContain("Ne zaman: 1 Haziran 2027");
    expect(reminder.text).toContain("(Birleşik Krallık saati)");
    expect(reminder.text).toContain("Nerede: Hall 1");
    expect(reminder.text).toContain("Düzenleyen: Dialogue Society Camden");
    expect(reminder.text).toContain(`Kaydımı iptal et: ${ORIGIN}/e/cancel?t=cancel-token`);
    expect(reminder.text).toContain("Google Takvim'e ekle");
    const tba = renderEmail("event_update", tr({ event: { ...event, location_tba: true } }));
    expect(tba.text).toContain("Nerede: Duyurulacak");
    // English stays the default for an unknown language.
    expect(renderEmail("event_reminder", guestCtx()).text).toContain("Hello Ada <b>,");
  });

  it("subscriber_confirm and announcements (unsubscribe link + header)", () => {
    const confirm = renderEmail("subscriber_confirm", {
      origin: ORIGIN,
      toEmail: "s@example.org",
      from: { email: "events@example.org" },
      links: { subscriberConfirm: `${ORIGIN}/updates/confirm?t=s-token` },
    });
    expect(confirm.text).toContain(`${ORIGIN}/updates/confirm?t=s-token`);
    const a = renderEmail("event_announcement", {
      origin: ORIGIN,
      toEmail: "s@example.org",
      from: { email: "events@example.org" },
      event,
      links: {
        unsubscribe: `${ORIGIN}/updates/unsubscribe?t=u`,
        unsubscribeOneClick: `${ORIGIN}/api/public/unsubscribe?t=u`,
      },
    });
    expect(a.text).toContain(`${ORIGIN}/events/${EVENT_ID}`);
    expect(a.text).toContain(`${ORIGIN}/updates/unsubscribe?t=u`);
    expect(a.html).toContain(`href="${ORIGIN}/updates/unsubscribe?t=u"`);
    expect(a.listUnsubscribe).toEqual({
      url: `${ORIGIN}/updates/unsubscribe?t=u`,
      oneClick: `${ORIGIN}/api/public/unsubscribe?t=u`,
    });
    expect(a.attachments).toHaveLength(0);
    expect(a.subject).not.toContain("[Test]");
  });

  it("event_announcement_test is the announcement marked [Test]", () => {
    const t = renderEmail("event_announcement_test", {
      origin: ORIGIN,
      toEmail: "bm@example.org",
      toName: "Branch Manager",
      from: { email: "events@example.org" },
      event,
      links: { unsubscribe: `${ORIGIN}/profile` },
    });
    expect(t.subject.startsWith("[Test] New event: ")).toBe(true);
    expect(t.text).toContain("Only you received it");
    expect(t.text).toContain(`${ORIGIN}/events/${EVENT_ID}`);
  });

  it("task_reminder makes the app path absolute", () => {
    const r = renderEmail("task_reminder", {
      origin: ORIGIN,
      toEmail: "v@example.org",
      toName: "Vol",
      from: { email: "events@example.org" },
      payload: {
        task_title: "Book the hall",
        due_date: "2027-06-01",
        link: "/tasks?task=abc",
        reminder: "overdue",
      },
    });
    expect(r.subject).toBe("Overdue task: Book the hall");
    expect(r.text).toContain(`${ORIGIN}/tasks?task=abc`);
    expect(r.text).toMatch(/Tuesday,? 1 June 2027/);
    expect(absoluteAppLink(ORIGIN, "//evil.example")).toBe(`${ORIGIN}/dashboard`);
    expect(absoluteAppLink(ORIGIN, "https://evil.example")).toBe(`${ORIGIN}/dashboard`);
  });

  it("daily_digest lists the counts per kind and links to the app (English)", () => {
    const r = renderEmail("daily_digest", {
      origin: ORIGIN,
      toEmail: "bm@example.org",
      toName: "Ayse <b>",
      from: { email: "events@example.org" },
      payload: {
        count: 4,
        kinds: { task_status_changed: 2, meeting_changed: 1, some_new_kind: 1 },
        day: "2027-01-15",
      },
    });
    expect(r.subject).toBe("Your daily summary: 4 updates");
    expect(r.text).toContain("Hello Ayse <b>,");
    expect(r.html).toContain("Hello Ayse &lt;b&gt;,");
    expect(r.html).toContain('<html lang="en">');
    expect(r.text).toMatch(/summary of Friday,? 15 January/);
    const lines = r.text.split("\n");
    const first = lines.findIndex((l) =>
      l.includes("2 tasks you created were blocked or completed"),
    );
    expect(first).toBeGreaterThan(-1);
    expect(lines[first + 2]).toContain("1 meeting changed");
    expect(r.text).toContain("1 other update");
    expect(r.text).toContain(`${ORIGIN}/notifications`);
    expect(r.html).toContain(`href="${ORIGIN}/notifications"`);
    expect(r.text).toContain(`${ORIGIN}/profile#notifications`);
    expect(r.attachments).toEqual([]);
    expect(r.listUnsubscribe).toBeNull();
    expect(
      renderEmail("daily_digest", {
        origin: ORIGIN,
        toEmail: "bm@example.org",
        from: { email: "events@example.org" },
        payload: { count: 1, kinds: { task_request_accepted: 1 }, day: "2027-01-15" },
      }).subject,
    ).toBe("Your daily summary: 1 update");
  });

  it("daily_digest in Turkish for a member who prefers Turkish", () => {
    const r = renderEmail("daily_digest", {
      origin: ORIGIN,
      toEmail: "bm@example.org",
      toName: "Ayşe",
      from: { email: "events@example.org" },
      language: "tr",
      payload: {
        count: 3,
        kinds: { meeting_cancelled: 1, task_request_declined: 2 },
        day: "2027-01-15",
      },
    });
    expect(r.subject).toBe("Günlük özetiniz: 3 güncelleme");
    expect(r.html).toContain('<html lang="tr">');
    expect(r.text).toContain("Merhaba Ayşe,");
    expect(r.text).toContain("1 toplantı iptal edildi");
    expect(r.text).toContain("2 görev isteğiniz reddedildi");
    expect(r.text).toMatch(/15 Ocak/);
    expect(r.text).toContain("Bildirimlerimi aç: " + `${ORIGIN}/notifications`);
    expect(digestLines({ task_status_changed: 1 }, "tr")).toEqual([
      "Oluşturduğunuz 1 görev engellendi veya tamamlandı",
    ]);
  });

  it("daily_digest has one stop link per notice type in it", () => {
    const r = renderEmail("daily_digest", {
      origin: ORIGIN,
      toEmail: "bm@example.org",
      from: { email: "events@example.org" },
      payload: {
        count: 2,
        kinds: { task_status_changed: 1, task_note_mention: 1 },
        day: "2027-01-15",
      },
      links: {
        typeUnsubscribe: {
          task_status: `${ORIGIN}/e/notices?t=a`,
          mention: `${ORIGIN}/e/notices?t=b`,
        },
      },
    });
    expect(r.text).toContain(
      `Stop emails for “A task I created is blocked or done”: ${ORIGIN}/e/notices?t=a`,
    );
    expect(r.text).toContain(`Stop emails for “I am mentioned in a note”: ${ORIGIN}/e/notices?t=b`);
    expect(r.text).toContain("1 mention of you in a note");
  });

  const noticeCtx = (over: Partial<RenderContext> = {}): RenderContext => ({
    origin: ORIGIN,
    toEmail: "v@example.org",
    toName: "Vol",
    from: { email: "events@example.org" },
    payload: { type: "task_assigned" },
    notice: {
      kind: "task_assigned",
      title: "Book <the> hall",
      link: "/tasks?task=abc",
      payload: {},
      actor_name: "Ayşe",
    },
    links: {
      noticeUnsubscribe: `${ORIGIN}/e/notices?t=tok`,
      noticeUnsubscribeOneClick: `${ORIGIN}/api/public/notice-unsubscribe?t=tok`,
    },
    ...over,
  });

  it("notice: a task assignment links to the task, says why, and has the stop link and List-Unsubscribe", () => {
    const r = renderEmail("notice", noticeCtx());
    expect(r.subject).toBe("New task: Book <the> hall");
    expect(r.html).toContain("Book &lt;the&gt; hall");
    expect(r.html).toContain('<html lang="en">');
    expect(r.html).toContain("<h1");
    expect(r.text).toContain("Ayşe assigned you a task:");
    expect(r.text).toContain(`Open the task: ${ORIGIN}/tasks?task=abc`);
    expect(r.text).toContain("emails for “A task is assigned to me” are on");
    expect(r.text).toContain(`Stop these emails: ${ORIGIN}/e/notices?t=tok`);
    expect(r.text).toContain(`Notification settings: ${ORIGIN}/profile#notifications`);
    expect(r.listUnsubscribe).toEqual({
      url: `${ORIGIN}/e/notices?t=tok`,
      oneClick: `${ORIGIN}/api/public/notice-unsubscribe?t=tok`,
    });
  });

  it("notice in Turkish: meeting invitation with the time, review waiting with the count", () => {
    const meeting = renderEmail(
      "notice",
      noticeCtx({
        language: "tr",
        payload: { type: "meeting" },
        notice: {
          kind: "meeting_invited",
          title: "Şube toplantısı",
          link: "/meetings/m1",
          payload: { starts_at: "2027-02-01T18:00:00Z" },
          actor_name: "Ayşe",
        },
      }),
    );
    expect(meeting.subject).toBe("Toplantı daveti: Şube toplantısı");
    expect(meeting.html).toContain('<html lang="tr">');
    expect(meeting.text).toContain("Merhaba Vol,");
    expect(meeting.text).toContain("Ayşe sizi bir toplantıya davet etti:");
    expect(meeting.text).toMatch(/Ne zaman: .*1 Şubat 2027.*18:00 \(Birleşik Krallık saati\)/);
    expect(meeting.text).toContain(`Toplantıyı aç: ${ORIGIN}/meetings/m1`);
    expect(meeting.text).toContain(`Bu e-postaları durdur: ${ORIGIN}/e/notices?t=tok`);
    expect(meeting.text).toContain("“Davet edildiğim toplantılar");
    const review = renderEmail(
      "notice",
      noticeCtx({
        payload: { type: "review" },
        notice: {
          kind: "review_waiting",
          title: "",
          link: "/requests?tab=review",
          payload: { total: 3, branches: ["Medway", "Brighton"] },
          actor_name: null,
        },
      }),
    );
    expect(review.subject).toBe("3 requests are waiting for your review");
    expect(review.text).toContain(
      "3 requests from Medway and Brighton are waiting for your decision.",
    );
    expect(review.text).toContain(`Open To review: ${ORIGIN}/requests?tab=review`);
  });

  it("task_reminder in Turkish with its stop link", () => {
    const r = renderEmail("task_reminder", {
      origin: ORIGIN,
      toEmail: "v@example.org",
      from: { email: "events@example.org" },
      language: "tr",
      payload: {
        task_title: "Salonu ayırt",
        due_date: "2027-06-01",
        link: "/tasks?task=abc",
        reminder: "overdue",
      },
      links: { noticeUnsubscribe: `${ORIGIN}/e/notices?t=tok` },
    });
    expect(r.subject).toBe("Süresi geçen görev: Salonu ayırt");
    expect(r.text).toMatch(/1 Haziran 2027/);
    expect(r.text).toContain(`Görevi aç: ${ORIGIN}/tasks?task=abc`);
    expect(r.text).toContain(`Bu e-postaları durdur: ${ORIGIN}/e/notices?t=tok`);
  });

  it("notice: a meeting invitation says where, or that the place is still to come (never the link)", () => {
    const invite = (
      place: { online: boolean; location: string | null; link_set: boolean } | null,
      language: "en" | "tr" = "en",
    ) =>
      renderEmail(
        "notice",
        noticeCtx({
          language,
          payload: { type: "meeting" },
          notice: {
            kind: "meeting_invited",
            title: "Committee",
            link: "/meetings/m1",
            payload: {},
            actor_name: null,
            place,
          },
        }),
      ).text;
    expect(invite({ online: false, location: "Community Hall", link_set: false })).toContain(
      "Where: Community Hall",
    );
    expect(invite({ online: false, location: null, link_set: false })).toContain(
      "Where: Location to be confirmed",
    );
    expect(invite({ online: true, location: null, link_set: false })).toContain(
      "Where: Online — link will be shared before the meeting",
    );
    expect(invite({ online: true, location: null, link_set: true })).toContain(
      "Where: Online (the link is on the meeting page)",
    );
    expect(invite({ online: false, location: " ", link_set: false }, "tr")).toContain(
      "Nerede: Yer daha sonra bildirilecek",
    );
    expect(invite(null)).not.toContain("Where:");
  });

  it("notice: a mention links to the note (EN and TR)", () => {
    const mention = (language: "en" | "tr") =>
      renderEmail(
        "notice",
        noticeCtx({
          language,
          payload: { type: "mention" },
          notice: {
            kind: "task_note_mention",
            title: "Book the hall",
            link: "/tasks?task=abc&note=n1",
            payload: {},
            actor_name: "Ayşe",
          },
        }),
      );
    const en = mention("en");
    expect(en.subject).toBe("You were mentioned: Book the hall");
    expect(en.text).toContain("Ayşe mentioned you in a note on this task:");
    expect(en.text).toContain(`Open the note: ${ORIGIN}/tasks?task=abc&note=n1`);
    expect(en.text).toContain("emails for “I am mentioned in a note” are on");
    const tr = mention("tr");
    expect(tr.subject).toBe("Sizden bahsedildi: Book the hall");
    expect(tr.text).toContain(`Notu aç: ${ORIGIN}/tasks?task=abc&note=n1`);
  });

  it("notice: a volunteer's at-once updates use the bell's sentence (meeting change, decision, role; EN and TR)", () => {
    const render = (language: "en" | "tr", type: string, notice: Record<string, unknown>) =>
      renderEmail(
        "notice",
        noticeCtx({
          language,
          payload: { type },
          notice: {
            title: "",
            link: "/dashboard",
            payload: {},
            actor_name: "Ayşe",
            ...notice,
          } as never,
        }),
      );
    const changed = render("en", "meeting", {
      kind: "meeting_changed",
      title: "Monthly",
      link: "/meetings/m1",
      payload: { starts_at: "2027-01-12T18:00:00Z" },
    });
    expect(changed.subject).toBe("Meeting changed: Monthly");
    expect(changed.text).toContain(
      "Ayşe changed “Monthly”, now on Tuesday, 12 January 2027 at 18:00 (UK time)",
    );
    expect(changed.text).toContain(`Open the meeting: ${ORIGIN}/meetings/m1`);
    expect(changed.text).toContain(`Stop these emails: ${ORIGIN}/e/notices?t=tok`);
    const cancelled = render("tr", "meeting", {
      kind: "meeting_cancelled",
      title: "Aylık",
      payload: { starts_at: "2027-01-12T18:00:00Z" },
    });
    expect(cancelled.subject).toBe("Toplantı iptal edildi: Aylık");
    expect(cancelled.text).toContain("Ayşe, “Aylık” toplantısını iptal etti (");
    const declined = render("en", "request_decided", {
      kind: "task_request_declined",
      title: "Hall",
      payload: { reason: "No budget" },
    });
    expect(declined.subject).toBe("Decision on your request: Hall");
    expect(declined.text).toContain("Ayşe declined your task request “Hall”. Reason: No budget");
    expect(declined.text).toContain(`Open in the hub: ${ORIGIN}/dashboard`);
    const role = render("tr", "request_decided", {
      kind: "role_changed",
      title: "Medway",
      payload: { role: "volunteer" },
    });
    expect(role.subject).toBe("Rolünüz değişti");
    expect(role.text).toContain("Medway şubesindeki rolünüz artık Gönüllü.");
    const core = render("en", "request_decided", {
      kind: "core_team_changed",
      title: "Medway",
      payload: { core: true },
    });
    expect(core.text).toContain("You were added to the Core team of Medway.");
    const photos = render("en", "request_decided", {
      kind: "media_upload_approved",
      title: "Iftar",
      payload: { added: 1 },
    });
    expect(photos.text).toContain("Ayşe added 1 of your photos to “Iftar”");
    // Volunteers' tasks (20261230090000): notes and take/join.
    const notes = render("en", "task_note", {
      kind: "task_note_added",
      title: "Posters",
      link: "/tasks?task=t1&note=n1",
      payload: { count: 3 },
    });
    expect(notes.subject).toBe("New note: Posters");
    expect(notes.text).toContain("3 new notes on: “Posters”");
    expect(notes.text).toContain(`Open the task: ${ORIGIN}/tasks?task=t1&note=n1`);
    const one = render("tr", "task_note", {
      kind: "task_note_added",
      title: "Afiş",
      payload: { count: 1 },
    });
    expect(one.subject).toBe("Yeni not: Afiş");
    const taken = render("en", "task_assigned", {
      kind: "task_joined",
      title: "Hall",
      payload: { action: "take" },
    });
    expect(taken.subject).toBe("Task taken: Hall");
    expect(taken.text).toContain("Ayşe took the task “Hall”");
    const joined = render("en", "task_assigned", {
      kind: "task_joined",
      title: "Hall",
      payload: {},
    });
    expect(joined.subject).toBe("Someone joined your task: Hall");
    expect(joined.text).toContain("Ayşe joined your task “Hall”");
    // Kinds without a sentence here (summary-only ones) still refuse.
    expect(() => render("en", "task_status", { kind: "task_status_changed" })).toThrow();
  });

  it("notice refuses a missing notice", () => {
    expect(() => renderEmail("notice", noticeCtx({ notice: null }))).toThrow();
  });

  it("daily_digest refuses an empty summary", () => {
    const ctx = {
      origin: ORIGIN,
      toEmail: "bm@example.org",
      from: { email: "events@example.org" },
    };
    expect(() =>
      renderEmail("daily_digest", { ...ctx, payload: { count: 0, kinds: {} } }),
    ).toThrow();
    expect(() => renderEmail("daily_digest", { ...ctx, payload: {} })).toThrow();
  });

  it("event_thank_you: thanks, the photos link when there are photos, the donate button; no .ics or cancel link", () => {
    const post = {
      donateUrl: "https://donate.example.org/camden",
      photosUrl: `${ORIGIN}/#landing-gallery-title`,
      nextEvents: [],
    };
    const r = renderEmail(
      "event_thank_you",
      guestCtx({
        registration: {
          id: REG,
          status: "attended",
          places: 1,
          guest: true,
          waitlist_position: null,
        },
        postEvent: post,
      }),
    );
    expect(r.subject).toBe("Thank you for coming: Dinner <script>alert(1)</script> & talk");
    expect(r.html).not.toContain("<script>alert");
    expect(r.text).toContain(`See the photos: ${ORIGIN}/#landing-gallery-title`);
    expect(r.html).toContain('href="https://donate.example.org/camden"');
    expect(r.text).toContain("Donate: https://donate.example.org/camden");
    expect(r.text).not.toContain("/e/cancel");
    expect(r.attachments).toHaveLength(0);
    const noPhotos = renderEmail(
      "event_thank_you",
      guestCtx({ postEvent: { ...post, photosUrl: null } }),
    );
    expect(noPhotos.text).not.toContain("See the photos");
    const tr = renderEmail("event_thank_you", guestCtx({ language: "tr", postEvent: post }));
    expect(tr.subject).toContain("Katıldığınız için teşekkürler");
    expect(tr.text).toContain("Bağış yap: https://donate.example.org/camden");
    expect(tr.html).toContain('lang="tr"');
  });

  it("event_thank_you: the feedback button (EN/TR) when there is a feedback link; event_no_show never has it", () => {
    const post = {
      donateUrl: `${ORIGIN}/e/donate`,
      photosUrl: null,
      feedbackUrl: `${ORIGIN}/e/feedback?t=feedback-token`,
      nextEvents: [],
    };
    const r = renderEmail("event_thank_you", guestCtx({ postEvent: post }));
    expect(r.text).toContain(`Give feedback: ${ORIGIN}/e/feedback?t=feedback-token`);
    expect(r.html).toContain(`href="${ORIGIN}/e/feedback?t=feedback-token"`);
    expect(r.text).toContain("open for 14 days");
    const tr = renderEmail("event_thank_you", guestCtx({ language: "tr", postEvent: post }));
    expect(tr.text).toContain(`Geri bildirim ver: ${ORIGIN}/e/feedback?t=feedback-token`);
    const none = renderEmail(
      "event_thank_you",
      guestCtx({ postEvent: { ...post, feedbackUrl: null } }),
    );
    expect(none.text).not.toContain("/e/feedback");
    expect(renderEmail("event_no_show", guestCtx({ postEvent: post })).text).not.toContain(
      "/e/feedback",
    );
  });

  it("event_no_show: sorry we missed you, the next events with their dates, all events and the donate button", () => {
    const next = {
      id: "22222222-2222-4222-8222-222222222222",
      title: "Iftar <dinner>",
      start_at: "2027-06-10T17:30:00Z",
      start_date: null,
      all_day: false,
    };
    const allDay = {
      id: "33333333-3333-4333-8333-333333333333",
      title: "Open day",
      start_at: null,
      start_date: "2027-06-20",
      all_day: true,
    };
    const post = { donateUrl: `${ORIGIN}/e/donate`, photosUrl: null, nextEvents: [next, allDay] };
    const r = renderEmail(
      "event_no_show",
      guestCtx({
        registration: {
          id: REG,
          status: "no_show",
          places: 1,
          guest: false,
          waitlist_position: null,
        },
        postEvent: post,
      }),
    );
    expect(r.subject).toBe("Sorry we missed you: Dinner <script>alert(1)</script> & talk");
    expect(r.text).toContain("Coming up next");
    expect(r.text).toContain(
      `Iftar <dinner> (Thursday, 10 June 2027, 18:30): ${ORIGIN}/events/${next.id}`,
    );
    expect(r.text).toContain(`Open day (Sunday, 20 June 2027): ${ORIGIN}/events/${allDay.id}`);
    expect(r.html).toContain("Iftar &lt;dinner&gt;");
    expect(r.text).toContain(`See all upcoming events: ${ORIGIN}/events`);
    expect(r.text).toContain(`Donate: ${ORIGIN}/e/donate`);
    const none = renderEmail("event_no_show", guestCtx({ postEvent: { ...post, nextEvents: [] } }));
    expect(none.text).not.toContain("Coming up next");
    const tr = renderEmail("event_no_show", guestCtx({ language: "tr", postEvent: post }));
    expect(tr.subject).toContain("Sizi aramızda göremedik");
    expect(tr.text).toContain("Sıradaki etkinlikler");
    expect(tr.text).toContain("10 Haziran 2027 Perşembe");
  });

  it("post-event emails refuse a missing post-event context", () => {
    expect(() => renderEmail("event_thank_you", guestCtx())).toThrow("Email context missing");
    expect(() => renderEmail("event_no_show", guestCtx())).toThrow("Email context missing");
  });

  it("throws when the context is incomplete", () => {
    expect(() => renderEmail("guest_confirm", guestCtx({ links: {} }))).toThrow();
    expect(() => renderEmail("event_reminder", guestCtx({ event: null }))).toThrow();
  });
});
