import { useId } from "react";
import { useTranslation } from "react-i18next";
import { THEMES, setTheme, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

/**
 * The theme switch of the signed-out pages, next to the language switch in each footer: "Theme: System | Light |
 * Dark" (System, the default, follows the device). Remembered in this browser (src/lib/theme.ts); members choose in
 * Profile instead. Test ids: public-theme-switch, public-theme-system / -light / -dark.
 */
export function ThemeToggle({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const labelId = useId();
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      data-testid="public-theme-switch"
      className={cn("inline-flex flex-wrap items-center gap-x-1 text-sm", className)}
    >
      <span id={labelId} className="font-medium">
        {t("common.themeLabel")}
        <span aria-hidden>:</span>
      </span>
      {THEMES.map((value, i) => {
        const active = theme === value;
        return (
          <span key={value} className="flex items-center">
            {i > 0 && (
              <span aria-hidden className="px-0.5 text-muted-foreground">
                |
              </span>
            )}
            <button
              type="button"
              data-testid={`public-theme-${value}`}
              aria-pressed={active}
              onClick={() => setTheme(value)}
              className={cn(
                "inline-flex min-h-11 items-center rounded-md px-2 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active
                  ? "font-semibold text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(`common.themes.${value}`)}
            </button>
          </span>
        );
      })}
    </div>
  );
}
