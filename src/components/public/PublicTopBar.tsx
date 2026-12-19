import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Menu, X } from "lucide-react";
import { LogoLink } from "@/components/app/LogoLink";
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
// Phones (below 640 px): Sign in is a compact outline button next to the larger, filled Join us; from 640 px it is the
// plain text item it always was.
const SIGN_IN =
  "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-md border-2 border-primary px-2.5 text-sm font-semibold text-primary transition-colors hover:bg-primary/10 sm:border-0 sm:px-3 sm:font-medium sm:text-foreground sm:hover:bg-transparent sm:hover:text-primary";
const MENU_ITEM =
  "flex min-h-12 w-full items-center rounded-md px-3 text-base font-medium hover:bg-muted aria-[current=page]:text-primary";
const MENU_BUTTON =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-md border hover:bg-muted";

/** The phone menu's open state: Escape or a choice closes it. */
function useMenu() {
  const [open, setOpen] = useState(false);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return { open, id, toggle: () => setOpen((o) => !o), close: () => setOpen(false) };
}

function MenuButton({ menu, className }: { menu: ReturnType<typeof useMenu>; className: string }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      data-testid="public-topbar-menu-button"
      aria-expanded={menu.open}
      aria-controls={menu.id}
      aria-label={menu.open ? t("landing.nav.closeMenu") : t("landing.nav.menu")}
      onClick={menu.toggle}
      className={cn(MENU_BUTTON, className)}
    >
      {menu.open ? <X className="size-5" aria-hidden /> : <Menu className="size-5" aria-hidden />}
    </button>
  );
}

/**
 * The one top bar of every signed-out page (/, /join, /sign-in, /auth, /reset-password, /events, event pages, the
 * privacy notices and the email-link pages). From 640 px: the logo, Home, Events, Sign in and Join us. Phones: the logo
 * mark, Sign in (compact outline), Join us (filled, the larger) and a menu button with Home and Events, so a 360 px
 * screen fits it in Turkish. The language switch is in each page's footer (LanguageToggle). The item of the page you are on
 * is hidden (Join on the join page, Sign in on the sign-in page) or marked (Events on /events, aria-current="page").
 * `current` overrides the address (the /auth page knows its own form); `account={false}` leaves out the account links
 * (the National Coordinator's MFA prompt, where Dashboard is not open yet). The logo links to "/" too, named
 * "Dialogue Society Platform home".
 *
 * Server-rendered pages never know the session: the HTML has Sign in and Join, hidden before the first paint for a
 * stored session ([data-signed-out-only]); a signed-in member then gets Dashboard instead. One sticky row, 61 px high
 * on every width (AuthPage and the /events map story stick below it).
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
  const menu = useMenu();
  const pathname = useLocation({ select: (l) => l.pathname });
  const page = current === undefined ? publicNavPage(pathname) : current;
  if (page === "home") return <HomeTopBar donateUrl={donateUrl} />;
  const items = publicNavItems(page);
  const links = (cls: string, prefix: string) => (
    <>
      <Link
        to="/"
        data-testid={`${prefix}-home`}
        activeOptions={{ exact: true }}
        className={cls}
        onClick={menu.close}
      >
        {t("landing.nav.home")}
      </Link>
      <Link
        to="/events"
        data-testid={`${prefix}-events`}
        // The router marks a link active (aria-current) for its sub-pages too: only /events itself is current.
        activeOptions={{ exact: true, includeSearch: false, includeHash: false }}
        aria-current={items.eventsCurrent ? "page" : undefined}
        className={cls}
        onClick={menu.close}
      >
        {t("landing.nav.events")}
      </Link>
    </>
  );
  return (
    <header
      data-testid="public-topbar"
      data-current={page ?? undefined}
      className="sticky top-0 z-40 border-b bg-card text-foreground [color-scheme:light]"
    >
      <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-2 sm:gap-3 sm:px-6">
        <LogoLink size="sm" phoneMarkOnly className="shrink-0" label={t("landing.nav.logoLabel")} />
        <nav
          aria-label={t("landing.nav.label")}
          className="ml-auto flex min-w-0 items-center gap-2"
        >
          <span className="hidden items-center gap-2 sm:flex">{links(ITEM, "public-topbar")}</span>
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
                  className={SIGN_IN}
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
                  className={cn(BUTTON, "px-5 text-base")}
                >
                  {t("landing.nav.join")}
                </Link>
              )}
            </>
          ) : null}
        </nav>
        <MenuButton menu={menu} className="sm:hidden" />
      </div>
      <div
        id={menu.id}
        data-testid="public-topbar-menu"
        hidden={!menu.open}
        className="border-t bg-card px-4 pb-4 pt-2 sm:hidden"
      >
        <nav aria-label={t("landing.nav.menu")} className="flex flex-col">
          {links(MENU_ITEM, "public-topbar-menu")}
        </nav>
      </div>
    </header>
  );
}

const HOME_ITEM =
  "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-md px-3 text-sm font-medium hover:text-primary";

/**
 * The home page's bar: logo, About, Events, Projects, Get involved, Donate (with a donate link), Sign in and a large
 * Join us (the language switch is in the footer). Below 1024 px: logo, Sign in (compact outline), Join us and a menu button that opens
 * the nav items below the bar (Escape or a choice closes it); Sign in is not in the menu.
 * Signed-in members get Dashboard (they are sent on to /dashboard anyway).
 */
function HomeTopBar({ donateUrl }: { donateUrl: string | null }) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const menu = useMenu();
  const close = menu.close;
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
        <LogoLink size="sm" phoneMarkOnly className="shrink-0" label={t("landing.nav.logoLabel")} />
        <nav
          aria-label={t("landing.nav.label")}
          className="ml-auto hidden items-center gap-1 lg:flex"
        >
          {links(HOME_ITEM, "public-topbar")}
        </nav>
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
                className={cn(OUTLINE, "px-2.5 lg:px-4")}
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
          <MenuButton menu={menu} className="lg:hidden" />
        </div>
      </div>
      <div
        id={menu.id}
        data-testid="public-topbar-menu"
        hidden={!menu.open}
        className="border-t bg-card px-4 pb-4 pt-2 lg:hidden"
      >
        <nav aria-label={t("home.nav.menu")} className="flex flex-col">
          {links(MENU_ITEM, "public-topbar-menu")}
        </nav>
      </div>
    </header>
  );
}
