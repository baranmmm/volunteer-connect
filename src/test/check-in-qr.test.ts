import { afterEach, beforeEach, describe, expect, it } from "vitest";
import qrcode from "qrcode-generator";
import jsQR from "jsqr";
import { checkInQrGif, checkInQrSvg, extractCheckInCode } from "@/lib/check-in-qr";
import {
  checkInQrUrl,
  checkInToken,
  signLinkToken,
  verifyCheckInToken,
  verifyLinkToken,
} from "@/lib/email/links.server";
import { renderEmail, type EmailEvent, type RenderContext } from "@/lib/email/templates";

const REG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SIG = "abcdefghijklmnopqrstuvwxyzABCD-_";

let saved: string | undefined;
beforeEach(() => {
  saved = process.env["EMAIL_LINK_SECRET"];
  process.env["EMAIL_LINK_SECRET"] = "test-secret";
});
afterEach(() => {
  if (saved === undefined) delete process.env["EMAIL_LINK_SECRET"];
  else process.env["EMAIL_LINK_SECRET"] = saved;
});

describe("check-in codes", () => {
  it("signs a registration id for check-in only", async () => {
    const code = await checkInToken(REG);
    expect(code.startsWith(`${REG}.`)).toBe(true);
    expect(await verifyCheckInToken(code)).toBe(REG);
    // Not usable as an email link, and an email link is not a check-in code.
    expect(await verifyLinkToken("guest-cancel", code)).toBeNull();
    expect(await verifyLinkToken("guest-confirm", code)).toBeNull();
    const cancel = await signLinkToken("guest-cancel", REG);
    expect(await verifyLinkToken("guest-cancel", cancel)).toBe(REG);
    expect(await verifyCheckInToken(cancel)).toBeNull();
    expect(await verifyCheckInToken(`${REG}.${"A".repeat(32)}`)).toBeNull();
    expect(await verifyCheckInToken(null)).toBeNull();
    expect(await checkInQrUrl(REG, "https://hub.example.org")).toBe(
      `https://hub.example.org/api/public/ticket-qr?t=${encodeURIComponent(code)}`,
    );
  });

  it("finds the code in scanned or typed text", () => {
    expect(extractCheckInCode(`${REG}.${SIG}`)).toBe(`${REG}.${SIG}`);
    expect(extractCheckInCode(` ${REG.toUpperCase()}.${SIG}\n`)).toBe(`${REG}.${SIG}`);
    expect(extractCheckInCode(`https://x.org/api/public/ticket-qr?t=${REG}.${SIG}`)).toBe(
      `${REG}.${SIG}`,
    );
    expect(extractCheckInCode("hello")).toBeNull();
    expect(extractCheckInCode(`${REG}.short`)).toBeNull();
    expect(extractCheckInCode("")).toBeNull();
  });

  it("draws an SVG and a GIF, and the drawn code reads back", () => {
    const code = `${REG}.${SIG}`;
    expect(checkInQrSvg(code)).toMatch(/^<svg/);
    const gif = checkInQrGif(code);
    expect(String.fromCharCode(...gif.slice(0, 6))).toBe("GIF87a");
    // The same matrix as pixels: a camera library reads the code back.
    const qr = qrcode(0, "M");
    qr.addData(code);
    qr.make();
    const cell = 4,
      margin = 4,
      n = qr.getModuleCount(),
      size = (n + margin * 2) * cell;
    const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const r = Math.floor(y / cell) - margin,
          c = Math.floor(x / cell) - margin;
        if (r >= 0 && c >= 0 && r < n && c < n && qr.isDark(r, c)) {
          const i = (y * size + x) * 4;
          pixels[i] = pixels[i + 1] = pixels[i + 2] = 0;
        }
      }
    expect(jsQR(pixels, size, size)?.data).toBe(code);
  });
});

describe("QR code in emails", () => {
  const event: EmailEvent = {
    id: "11111111-1111-4111-8111-111111111111",
    title: "Iftar",
    description: "",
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
  const qr = "https://hub.example.org/api/public/ticket-qr?t=code";
  const ctx = (over: Partial<RenderContext> = {}): RenderContext => ({
    origin: "https://hub.example.org",
    toEmail: "guest@example.org",
    toName: "Ada",
    from: { email: "events@example.org", name: "Dialogue Society" },
    event,
    registration: {
      id: REG,
      status: "registered",
      places: 1,
      guest: true,
      waitlist_position: null,
    },
    links: { cancel: "https://hub.example.org/e/cancel?t=x", checkInQr: qr },
    now: new Date("2027-05-01T10:00:00Z"),
    ...over,
  });

  it("confirmations and reminders show it for a place at an in-person event, in EN and TR", () => {
    const confirmed = renderEmail("registration_confirmed", ctx());
    expect(confirmed.html).toContain(`<img src="${qr.replace(/&/g, "&amp;")}"`);
    expect(confirmed.text).toContain(`Your check-in QR code: ${qr}`);
    const reminder = renderEmail("event_reminder", ctx({ payload: { when: "today" } }));
    expect(reminder.html).toContain("Show this QR code at the entrance");
    const tr = renderEmail("registration_confirmed", ctx({ language: "tr" }));
    expect(tr.html).toContain("Girişte bu QR kodunu");
  });

  it("not for the waitlist or online events", () => {
    const waitlisted = renderEmail(
      "registration_confirmed",
      ctx({
        registration: {
          id: REG,
          status: "waitlisted",
          places: 1,
          guest: true,
          waitlist_position: 2,
        },
      }),
    );
    expect(waitlisted.html).not.toContain("ticket-qr");
    const online = renderEmail(
      "registration_confirmed",
      ctx({ event: { ...event, location_type: "online", location: "" } }),
    );
    expect(online.html).not.toContain("ticket-qr");
  });
});
