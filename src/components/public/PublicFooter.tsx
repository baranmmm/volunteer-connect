import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { LanguageToggle } from "@/components/app/LanguageToggle";
import { ThemeToggle } from "@/components/app/ThemeToggle";
import { cn } from "@/lib/utils";

/**
 * The small footer of the signed-out pages without a larger one (the event and email-link pages, sign-in and join,
 * password reset, the privacy notices): the language and theme switches and the privacy notice link.
 */
export function PublicFooter({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <footer
      data-testid="public-footer"
      className={cn(
        "mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t px-4 py-4 text-sm text-muted-foreground sm:px-6",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
        <LanguageToggle />
        <ThemeToggle />
      </div>
      <Link
        to="/privacy"
        data-testid="public-privacy-link"
        className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-foreground"
      >
        {t("publicEvents.privacyLink")}
      </Link>
    </footer>
  );
}
