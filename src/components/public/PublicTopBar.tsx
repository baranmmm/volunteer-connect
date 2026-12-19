import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Menu, X } from "lucide-react";
import { LogoLink } from "@/components/app/LogoLink";
import { LanguageToggle } from "@/components/app/LanguageToggle";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { publicNavItems, publicNavPage, type PublicNavPage } from "@/lib/public-nav";

const ITEM =
  "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-md px-2 text-sm font-medium hover:text-primary sm:px-3 aria-[current=page]:text-primary aria-[current=page]:underline aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-8";
const BUTTON =
  "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-md bg-primary px-3 text-sm sm:px-5 sm:text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90";
// The home page's Join us: larger, the strongest item in the bar.
const HOME_JOIN =
  "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-md bg-primary px-4 text-base font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 sm:min-h-12 sm:px-6";
const OUTLINE =
  "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-md border-2 border-primary px-4 text-sm font-semibold text-primary transition-colors hover:bg-primary/10";

/**
 * The one top bar of every signed-out page (/, /join, /sign-in, /auth, /reset-password, /events, event pages, the
 * privacy notices and the email-link pages): the logo (home), Events, Sign in, Join and the language switch. The item
 * of the page you are on is hidden (Join on the join page, Sign in on the sign-in page) or marked (Events on /events,
 * aria-current="page"). `current` overrides the address (the /auth page knows its own form); `account={false}` leaves
 * out the account links (the National Coordinator's MFA prompt, where Dashboard is not open yet).
 *
 * Server-rendered pages never know the session: the HTML has Sign in and Join, hidden before the first paint for a
 * stored session ([data-signed-out-only]); a signed-in member then gets Dashboard instead. One sticky row, 61 px high
 * on every width (AuthPage and the /events map story stick below it); phones show the logo mark only and a compact
 * language switch, so the Turkish labels fit 360-390 px without sideways scrolling.
 */
export function PublicTopBar({
  current,
  account = true,
  donateUrl = null,
}: {
  current?: PublicNavPage | null;
  account?: boolean;
  /** The home page's Donate item (the home branch's donate link); hidden when empty. */
  donateUrl?: string | null;
}) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const pathname = useLocation({ select: (l) => l.pathname });
  const page = current === undefined ? publicNavPage(pathname) : current;
  if (page === "home") return <HomeTopBar donateUrl={donateUrl} />;
  const items = publicNavItems(page);
  return (
    <header
      data-testid="public-topbar"
      data-current={page ?? undefined}
      className="sticky top-0 z-40 border-b bg-card text-foreground [color-scheme:light]"
    >
      <div className="mx-auto flex max-w-6xl items-center gap-1 px-4 py-2 sm:gap-3 sm:px-6">
        <LogoLink size="sm" phoneMarkOnly className="shrink-0" />
        <nav
          aria-label={t("landing.nav.label")}
          className="ml-auto flex min-w-0 items-center gap-0.5 sm:gap-2"
        >
          <Link
            to="/events"
            data-testid="public-topbar-events"
            // The router marks a link active (aria-current) for its sub-pages too: only /events itself is current.
            activeOptions={{ exact: true, includeSearch: false, includeHash: false }}
            aria-current={items.eventsCurrent ? "page" : undefined}
            className={ITEM}
          >
            {t("landing.nav.events")}
          </Link>
          {account && session ? (
            <Link
              to="/dashboard"
              data-testid="public-topbar-dashboard"
              activeOptions={{ exact: true }}
              className={BUTTON}
            >
              {t("navigation.dashboard")}
            </Link>
          ) : account ? (
            <>
              {items.showSignIn && (
                <Link
                  to="/sign-in"
                  data-testid="public-topbar-sign-in"
                  activeOptions={{ exact: true }}
                  data-signed-out-only=""
                  className={ITEM}
                >
                  {t("landing.nav.signIn")}
                </Link>
              )}
              {items.showJoin && (
                <Link
                  to="/join"
                  data-testid="public-topbar-join"
                  data-join-link=""
                  activeOptions={{ exact: true }}
                  data-signed-out-only=""
                  className={BUTTON}
                >
                  {t("landing.nav.join")}
                </Link>
              )}
            </>
          ) : null}
        </nav>
        <LanguageToggle compact className="shrink-0" />
      </div>
    </header>
  );
}

const HOME_ITEM =
  "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-md px-3 text-sm font-medium hover:text-primary";
const MENU_ITEM =
  "flex min-h-12 w-full items-center rounded-md px-3 text-base font-medium hover:bg-muted";

/**
 * The home page's bar: logo, About, Events, Projects, Get involved, Donate (with a donate link), the language switch,
 * Sign in and a large Join us. Below 1024 px: logo, Join us and a menu button that opens the same items below the
 * bar (Escape or a choice closes it). Signed-in members get Dashboard (they are sent on to /dashboard anyway).
 */
function HomeTopBar({ donateUrl }: { donateUrl: string | null }) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const [open, setOpen] = useState(false);
  const menuId = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const close = () => setOpen(false);
  const links = (cls: string, prefix: string) => (
    <>
      <a href="#about" data-testid={`${prefix}-about`} className={cls} onClick={close}>
        {t("home.nav.about")}
      </a>
      <Link to="/events" data-testid={`${prefix}-events`} className={cls} onClick={close}>
        {t("home.nav.events")}
      </Link>
      <a href="#projects" data-testid={`${prefix}-projects`} className={cls} onClick={close}>
        {t("home.nav.projects")}
      </a>
      <a
        href="#get-involved"
        data-testid={`${prefix}-get-involved`}
        className={cls}
        onClick={close}
      >
        {t("home.nav.getInvolved")}
      </a>
      {donateUrl && (
        <a
          href={donateUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid={`${prefix}-donate`}
          className={cls}
          onClick={close}
        >
          {t("home.nav.donate")}
        </a>
      )}
    </>
  );
  return (
    <header
      data-testid="public-topbar"
      data-current="home"
      className="sticky top-0 z-40 border-b bg-card text-foreground [color-scheme:light]"
    >
      <div className="mx-auto flex max-w-7xl items-center gap-2 px-4 py-2 sm:px-6">
        <LogoLink size="sm" phoneMarkOnly className="shrink-0" />
        <nav
          aria-label={t("landing.nav.label")}
          className="ml-auto hidden items-center gap-1 lg:flex"
        >
          {links(HOME_ITEM, "public-topbar")}
        </nav>
        <LanguageToggle compact className="hidden shrink-0 lg:inline-flex" />
        <div className="ml-auto flex shrink-0 items-center gap-2 lg:ml-2">
          {session ? (
            <Link to="/dashboard" data-testid="public-topbar-dashboard" className={BUTTON}>
              {t("navigation.dashboard")}
            </Link>
          ) : (
            <>
              <Link
                to="/sign-in"
                data-testid="public-topbar-sign-in"
                data-signed-out-only=""
                className={cn(OUTLINE, "hidden lg:inline-flex")}
              >
                {t("landing.nav.signIn")}
              </Link>
              <Link
                to="/join"
                data-testid="public-topbar-join"
                data-join-link=""
                data-join-source="header"
                data-signed-out-only=""
                className={HOME_JOIN}
              >
                {t("home.joinUs")}
              </Link>
            </>
          )}
          <button
            type="button"
            data-testid="public-topbar-menu-button"
            aria-expanded={open}
            aria-controls={menuId}
            aria-label={open ? t("home.nav.close") : t("home.nav.menu")}
            onClick={() => setOpen((o) => !o)}
            className="inline-flex size-11 items-center justify-center rounded-md border hover:bg-muted lg:hidden"
          >
            {open ? <X className="size-5" aria-hidden /> : <Menu className="size-5" aria-hidden />}
          </button>
        </div>
      </div>
      <div
        id={menuId}
        data-testid="public-topbar-menu"
        hidden={!open}
        className="border-t bg-card px-4 pb-4 pt-2 lg:hidden"
      >
        <nav aria-label={t("home.nav.menu")} className="flex flex-col">
          {links(MENU_ITEM, "public-topbar-menu")}
          {!session && (
            <Link
              to="/sign-in"
              data-testid="public-topbar-menu-sign-in"
              className={MENU_ITEM}
              onClick={close}
            >
              {t("landing.nav.signIn")}
            </Link>
          )}
        </nav>
        {open && <LanguageToggle className="mt-3" />}
      </div>
    </header>
  );
}
