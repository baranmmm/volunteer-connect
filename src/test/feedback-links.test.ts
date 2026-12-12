import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkInToken,
  emailLink,
  signLinkToken,
  verifyCheckInToken,
  verifyLinkToken,
  type LinkPurpose,
} from "@/lib/email/links.server";

// The thank-you email's feedback link is signed with its own purpose ("feedback"): a feedback link is never a cancel,
// confirm, subscriber or check-in token, and none of those opens the feedback form.
const REG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_PURPOSES: LinkPurpose[] = [
  "guest-confirm",
  "guest-cancel",
  "subscriber-confirm",
  "subscriber-unsubscribe",
];

let saved: string | undefined;
beforeEach(() => {
  saved = process.env["EMAIL_LINK_SECRET"];
  process.env["EMAIL_LINK_SECRET"] = "test-secret";
});
afterEach(() => {
  if (saved === undefined) delete process.env["EMAIL_LINK_SECRET"];
  else process.env["EMAIL_LINK_SECRET"] = saved;
});

describe("feedback links", () => {
  it("a feedback token opens the feedback form only", async () => {
    const token = await signLinkToken("feedback", REG);
    expect(await verifyLinkToken("feedback", token)).toBe(REG);
    for (const purpose of OTHER_PURPOSES) expect(await verifyLinkToken(purpose, token)).toBeNull();
    expect(await verifyCheckInToken(token)).toBeNull();
  });

  it("cancel, confirm, subscriber and check-in tokens are not feedback tokens", async () => {
    for (const purpose of OTHER_PURPOSES) {
      const token = await signLinkToken(purpose, REG);
      expect(await verifyLinkToken(purpose, token)).toBe(REG);
      expect(await verifyLinkToken("feedback", token)).toBeNull();
    }
    const code = await checkInToken(REG);
    expect(await verifyCheckInToken(code)).toBe(REG);
    expect(await verifyLinkToken("feedback", code)).toBeNull();
  });

  it("rejects forged, tampered and malformed tokens", async () => {
    const token = await signLinkToken("feedback", REG);
    const [, sig] = token.split(".");
    expect(await verifyLinkToken("feedback", `${REG}.${"A".repeat(32)}`)).toBeNull();
    expect(
      await verifyLinkToken("feedback", `bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.${sig}`),
    ).toBeNull();
    expect(await verifyLinkToken("feedback", `${token}.extra`)).toBeNull();
    expect(await verifyLinkToken("feedback", "")).toBeNull();
    expect(await verifyLinkToken("feedback", null)).toBeNull();
  });

  it("the email link goes to /e/feedback", async () => {
    const url = new URL(await emailLink("feedback", REG, "https://hub.example.org"));
    expect(url.origin + url.pathname).toBe("https://hub.example.org/e/feedback");
    expect(await verifyLinkToken("feedback", url.searchParams.get("t"))).toBe(REG);
  });
});
