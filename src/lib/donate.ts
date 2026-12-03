import { DONATE_URL } from "@/lib/config";

/**
 * The in-app Donate page mirrors the choices of the Dialogue Society donation form (dialoguesociety.org/donation,
 * Gravity Forms + Stripe): donation type, amount and cause. "Continue to secure payment" opens that form with the
 * choices as query parameters (donation_type, amount, cause); Gift Aid, the donor's details and the card payment are
 * completed there, so the app never handles payment or donor data. The site pre-selects the cause from `cause`;
 * `donation_type` and `amount` are read once the site enables them for its fields.
 */
export const DONATION_TYPES = ["Monthly", "One-Time"] as const;
export type DonationType = (typeof DONATION_TYPES)[number];

/** The preset amounts in pounds (the form's £5, £10, £25), then "Other". */
export const DONATION_AMOUNTS = [5, 10, 25] as const;

/** The form's cause options (its option values). */
export const DONATION_CAUSES = [
  "general",
  "the-life-of-a-chickpea",
  "open-doors",
  "talking-bubble",
  "youth-leaders-in-dialogue",
  "dialogue-in-islam-course",
  "christmas-dinners",
  "dialogue-iftars",
] as const;
export type DonationCause = (typeof DONATION_CAUSES)[number];

/** A custom ("Other") amount: pounds with at most two decimals, £1 to £100,000. */
export const MIN_OTHER_AMOUNT = 1;
export const MAX_OTHER_AMOUNT = 100_000;

/** The amount typed into "Other" in pounds, or null when it is not a valid amount. */
export function parseOtherAmount(input: string): number | null {
  const v = input.trim().replace(/^£\s*/, "").replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  const n = Number(v);
  return n >= MIN_OTHER_AMOUNT && n <= MAX_OTHER_AMOUNT ? n : null;
}

/** The donation form's address with the choices (amount in pounds, e.g. 10 or 12.5). */
export function donationUrl(choice: { type: DonationType; amount: number; cause: DonationCause }) {
  const url = new URL(DONATE_URL);
  url.searchParams.set("donation_type", choice.type);
  url.searchParams.set("amount", String(choice.amount));
  url.searchParams.set("cause", choice.cause);
  return url.toString();
}
