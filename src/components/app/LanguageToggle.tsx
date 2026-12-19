import { useId } from "react";
import { useTranslation } from "react-i18next";
import { setLanguage, type Lang } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const OPTIONS: { value: Lang; name: string }[] = [
  { value: "en", name: "English" },
  { value: "tr", name: "Türkçe" },
];

/**
 * The one language switch of the signed-out pages, at the bottom of each page: "Language: English | Türkçe". Each
 * language is a button (aria-pressed) in its own name; the choice is remembered like before (setLanguage: cookie and
 * this browser). Test ids: public-language-switch, auth-language-toggle-en / -tr. Signed-in pages use the profile
 * setting instead.
 */
export function LanguageToggle({ className }: { className?: string }) {
  const { t, i18n } = useTranslation();
  const labelId = useId();
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      data-testid="public-language-switch"
      className={cn("inline-flex flex-wrap items-center gap-x-1 text-sm", className)}
    >
      <span id={labelId} className="font-medium">
        {t("common.languageLabel")}
        <span aria-hidden>:</span>
      </span>
      {OPTIONS.map((o, i) => {
        const active = i18n.language === o.value;
        return (
          <span key={o.value} className="flex items-center">
            {i > 0 && (
              <span aria-hidden className="px-0.5 text-muted-foreground">
                |
              </span>
            )}
            <button
              type="button"
              data-testid={`auth-language-toggle-${o.value}`}
              lang={o.value}
              aria-pressed={active}
              onClick={() => setLanguage(o.value)}
              className={cn(
                "inline-flex min-h-11 items-center rounded-md px-2 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active
                  ? "font-semibold text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {o.name}
            </button>
          </span>
        );
      })}
    </div>
  );
}
