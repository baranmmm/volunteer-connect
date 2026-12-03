import { describe, expect, it } from "vitest";
import en from "@/locales/en.json";
import tr from "@/locales/tr.json";
import { DONATION_CAUSES, donationUrl, parseOtherAmount } from "@/lib/donate";

// The in-app Donate page: the Dialogue Society form's choices and the link to its secure payment.
describe("donate", () => {
  it("links to the Dialogue Society form with donation_type, amount and cause", () => {
    const url = new URL(donationUrl({ type: "One-Time", amount: 12.5, cause: "open-doors" }));
    expect(url.origin + url.pathname).toBe("https://www.dialoguesociety.org/donation/");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      donation_type: "One-Time",
      amount: "12.5",
      cause: "open-doors",
    });
    expect(donationUrl({ type: "Monthly", amount: 10, cause: "general" })).toBe(
      "https://www.dialoguesociety.org/donation/?donation_type=Monthly&amount=10&cause=general",
    );
  });
  it("accepts pounds with up to two decimals from £1 to £100,000", () => {
    expect(parseOtherAmount("40")).toBe(40);
    expect(parseOtherAmount(" £7.50 ")).toBe(7.5);
    expect(parseOtherAmount("1,000")).toBe(1000);
    for (const bad of ["", "0", "0.99", "-5", "abc", "1.234", "100000.01", "5e3"])
      expect(parseOtherAmount(bad), bad).toBeNull();
  });
  it("names every cause in both languages", () => {
    for (const lang of [en, tr]) {
      const causes = (lang as { donatePage: { causes: Record<string, string> } }).donatePage.causes;
      expect(Object.keys(causes).sort()).toEqual([...DONATION_CAUSES].sort());
    }
  });
});
