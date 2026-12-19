import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { UserPlus } from "lucide-react";

/** The big Join us buttons: high contrast, at least 52 px tall, full width on phones. */
export const JOIN_BIG =
  "inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-md bg-primary px-8 text-lg font-bold text-primary-foreground shadow-md transition-colors hover:bg-primary/90 sm:w-auto";
export const SECTION = "mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20";

export function JoinLink({
  source,
  className = JOIN_BIG,
  children,
}: {
  source: string;
  className?: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Link
      to="/join"
      data-testid={`home-${source}-join`}
      data-join-link=""
      data-join-source={source}
      className={className}
    >
      {children ?? (
        <>
          <UserPlus className="size-5" aria-hidden />
          {t("home.joinUs")}
        </>
      )}
    </Link>
  );
}
