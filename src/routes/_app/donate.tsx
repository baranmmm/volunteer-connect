import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink, HeartHandshake, Lock } from "lucide-react";
import { pageHead } from "@/components/app/head";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  DONATION_AMOUNTS,
  DONATION_CAUSES,
  DONATION_TYPES,
  MAX_OTHER_AMOUNT,
  MIN_OTHER_AMOUNT,
  donationUrl,
  parseOtherAmount,
  type DonationCause,
  type DonationType,
} from "@/lib/donate";

export const Route = createFileRoute("/_app/donate")({
  head: () =>
    pageHead(
      "Donate",
      "Support the Dialogue Society: choose a donation type, amount and cause, then pay securely on the Dialogue Society website.",
    ),
  component: DonatePage,
});

type AmountChoice = (typeof DONATION_AMOUNTS)[number] | "other";

const choiceClass = (on: boolean) =>
  cn(
    "flex min-h-11 cursor-pointer items-center justify-center rounded-xl border px-4 text-sm font-medium transition-colors",
    "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
    on ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted",
  );

/**
 * Donate (every role): the Dialogue Society donation form's choices (type, amount, cause). "Continue to secure
 * payment" opens the Dialogue Society form in a new tab with the choices; Gift Aid, the donor's details and the card
 * payment are completed there (the app never handles payment or donor data).
 */
function DonatePage() {
  const { t } = useTranslation();
  const [type, setType] = useState<DonationType | null>(null);
  const [amount, setAmount] = useState<AmountChoice | null>(null);
  const [other, setOther] = useState("");
  const [cause, setCause] = useState<DonationCause>("general");
  const [tried, setTried] = useState(false);
  const otherAmount = amount === "other" ? parseOtherAmount(other) : null;
  const pounds = amount === "other" ? otherAmount : amount;
  const ready = !!type && pounds !== null;
  const href = ready ? donationUrl({ type, amount: pounds, cause }) : undefined;
  const otherError = tried && amount === "other" && otherAmount === null;

  return (
    <div className="max-w-2xl space-y-6">
      <header className="space-y-2">
        <h1 className="flex items-center gap-3 text-3xl font-bold">
          <HeartHandshake className="size-8 text-primary" aria-hidden />
          {t("donatePage.title")}
        </h1>
        <p className="text-muted-foreground">{t("donatePage.intro")}</p>
      </header>

      <form
        data-testid="donate-form"
        noValidate
        className="space-y-6 rounded-2xl border bg-card p-6 shadow-soft"
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (href) window.open(href, "_blank", "noopener,noreferrer");
        }}
      >
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-semibold">
            {t("donatePage.type")} <span aria-hidden>*</span>
          </legend>
          <div className="grid grid-cols-2 gap-2" data-testid="donate-type">
            {DONATION_TYPES.map((v) => (
              <label key={v} className={choiceClass(type === v)}>
                <input
                  type="radio"
                  name="donation_type"
                  value={v}
                  required
                  className="sr-only"
                  data-testid="donate-type-option"
                  data-value={v}
                  checked={type === v}
                  onChange={() => setType(v)}
                />
                {t(v === "Monthly" ? "donatePage.monthly" : "donatePage.oneTime")}
              </label>
            ))}
          </div>
          {tried && !type && (
            <p role="alert" data-testid="donate-type-error" className="text-sm text-destructive">
              {t("donatePage.typeRequired")}
            </p>
          )}
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-semibold">
            {t("donatePage.amount")} <span aria-hidden>*</span>
          </legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="donate-amount">
            {[...DONATION_AMOUNTS, "other" as const].map((v) => (
              <label key={v} className={choiceClass(amount === v)}>
                <input
                  type="radio"
                  name="amount"
                  value={String(v)}
                  required
                  className="sr-only"
                  data-testid="donate-amount-option"
                  data-value={v}
                  checked={amount === v}
                  onChange={() => setAmount(v)}
                />
                {v === "other" ? t("donatePage.other") : `£${v}`}
              </label>
            ))}
          </div>
          {amount === "other" && (
            <div className="space-y-1 pt-2">
              <Label htmlFor="donate-other">{t("donatePage.otherAmount")}</Label>
              <div className="relative max-w-48">
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground"
                >
                  £
                </span>
                <Input
                  id="donate-other"
                  data-testid="donate-other-amount"
                  inputMode="decimal"
                  autoComplete="off"
                  className="h-11 pl-7"
                  value={other}
                  aria-invalid={otherError}
                  aria-describedby="donate-other-hint"
                  onChange={(e) => setOther(e.target.value)}
                />
              </div>
              <p
                id="donate-other-hint"
                data-testid={otherError ? "donate-other-error" : undefined}
                role={otherError ? "alert" : undefined}
                className={cn("text-sm", otherError ? "text-destructive" : "text-muted-foreground")}
              >
                {t("donatePage.otherHint", {
                  min: MIN_OTHER_AMOUNT,
                  max: MAX_OTHER_AMOUNT.toLocaleString("en-GB"),
                })}
              </p>
            </div>
          )}
          {tried && amount === null && (
            <p role="alert" data-testid="donate-amount-error" className="text-sm text-destructive">
              {t("donatePage.amountRequired")}
            </p>
          )}
        </fieldset>

        <div className="space-y-2">
          <Label htmlFor="donate-cause" className="text-sm font-semibold">
            {t("donatePage.cause")}
          </Label>
          <p className="text-sm text-muted-foreground">{t("donatePage.causeHint")}</p>
          <select
            id="donate-cause"
            data-testid="donate-cause"
            value={cause}
            onChange={(e) => setCause(e.target.value as DonationCause)}
            className="h-11 w-full max-w-md rounded-xl border border-input bg-background px-3 text-sm"
          >
            {DONATION_CAUSES.map((c) => (
              <option key={c} value={c}>
                {t(`donatePage.causes.${c}`)}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-3 border-t pt-5">
          <Button
            type="submit"
            data-testid="donate-continue"
            data-href={href}
            className="h-12 w-full sm:w-auto"
          >
            <Lock aria-hidden />
            {t("donatePage.continue")}
            <ExternalLink aria-hidden />
            <span className="sr-only"> {t("common.opensInNewTab")}</span>
          </Button>
          <p data-testid="donate-note" className="text-sm text-muted-foreground">
            {t("donatePage.note")}
          </p>
        </div>
      </form>
    </div>
  );
}
