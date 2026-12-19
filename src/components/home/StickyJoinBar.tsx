import { Link } from "@tanstack/react-router";
import { useEffect, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { dismissJoinBar, joinBarDismissed } from "@/lib/home";

const session = () => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

/**
 * Phones only: a "Join us" bar at the bottom once the hero has scrolled out of view. Closing it hides it for the rest
 * of the browser session (sessionStorage; when storage is blocked, until the page is reloaded).
 */
export function StickyJoinBar({ heroRef }: { heroRef: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation();
  const [past, setPast] = useState(false);
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => setDismissed(joinBarDismissed(session())), []);
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) =>
      setPast(!entry!.isIntersecting && entry!.boundingClientRect.top < 0),
    );
    observer.observe(hero);
    return () => observer.disconnect();
  }, [heroRef]);
  if (dismissed || !past) return null;
  return (
    <div
      data-testid="home-sticky-join"
      role="region"
      aria-label={t("home.stickyBar.label")}
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-card px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(0,0,0,0.12)] sm:hidden"
    >
      <div className="flex items-center gap-3">
        <Link
          to="/join"
          data-testid="home-sticky-join-link"
          data-join-link=""
          data-join-source="sticky"
          className="inline-flex min-h-[52px] flex-1 items-center justify-center rounded-md bg-primary px-4 text-lg font-bold text-primary-foreground"
        >
          {t("home.joinUs")}
          <span className="ml-2 text-sm font-medium opacity-90">· {t("home.stickyBar.text")}</span>
        </Link>
        <button
          type="button"
          data-testid="home-sticky-join-close"
          aria-label={t("home.stickyBar.close")}
          onClick={() => {
            dismissJoinBar(session());
            setDismissed(true);
          }}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border hover:bg-muted"
        >
          <X className="size-5" aria-hidden />
        </button>
      </div>
    </div>
  );
}
