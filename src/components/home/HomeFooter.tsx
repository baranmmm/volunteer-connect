import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { LanguageToggle } from "@/components/app/LanguageToggle";
import { ThemeToggle } from "@/components/app/ThemeToggle";
import { HOME } from "@/content/home";
import { homeContactEmail, homeSocials, type HomeBranch } from "@/lib/home";

const LINK = "inline-flex min-h-11 items-center hover:text-ds-link hover:underline";

/**
 * The home page footer: quick links, the contact email, social links and the charity number when Branch settings has
 * them, the dialoguesociety.org link, the privacy notices and the language and theme switches. Nothing is hardcoded but the configured fallback email.
 */
export function HomeFooter({ branch }: { branch: HomeBranch | null }) {
  const { t } = useTranslation();
  const email = homeContactEmail(branch, HOME.fallbackEmail);
  const socials = homeSocials(branch);
  const donate = branch?.donate_url ?? null;
  return (
    <footer data-testid="home-footer" className="border-t border-ds-border bg-ds-bg">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 text-sm sm:grid-cols-3 sm:px-6">
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <img
              src="/brand/ds-logo-glow.svg"
              alt=""
              width={36}
              height={36}
              loading="lazy"
              className="h-9 w-9"
            />
            <p className="font-semibold text-ds-logo">
              {t("home.title", { branch: branch?.name ?? HOME.homeBranch })}
            </p>
          </div>
          <p>
            <span className="sr-only">{t("home.footer.email")}: </span>
            <a href={`mailto:${email}`} data-testid="home-footer-email" className={LINK}>
              {email}
            </a>
          </p>
          {branch?.charity_number && (
            <p data-testid="home-footer-charity" className="text-ds-muted">
              {t("home.footer.charity", { number: branch.charity_number })}
            </p>
          )}
          <p className="text-ds-muted">
            {t("landing.footer.copyright", { year: new Date().getFullYear() })}
          </p>
        </div>
        <nav aria-label={t("home.footer.links")} className="space-y-1">
          <h2 className="font-semibold">{t("home.footer.links")}</h2>
          <ul className="grid grid-cols-2 gap-x-4">
            <li>
              <Link to="/" data-testid="home-footer-home" className={LINK}>
                {t("home.footer.home")}
              </Link>
            </li>
            <li>
              <Link to="/events" data-testid="home-footer-events" className={LINK}>
                {t("home.nav.events")}
              </Link>
            </li>
            <li>
              <Link
                to="/join"
                data-testid="home-footer-join"
                data-join-link=""
                data-join-source="footer"
                className={LINK}
              >
                {t("home.joinUs")}
              </Link>
            </li>
            <li>
              <Link to="/sign-in" data-testid="home-footer-sign-in" className={LINK}>
                {t("landing.nav.signIn")}
              </Link>
            </li>
            <li>
              <a href={`mailto:${email}`} data-testid="home-footer-contact" className={LINK}>
                {t("home.footer.contact")}
              </a>
            </li>
            {donate && (
              <li>
                <a
                  href={donate}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="home-footer-donate"
                  className={LINK}
                >
                  {t("home.nav.donate")}
                  <span className="sr-only"> {t("home.footer.newTab")}</span>
                </a>
              </li>
            )}
            <li>
              <Link to="/privacy" data-testid="home-footer-privacy" className={LINK}>
                {t("landing.footer.privacy")}
              </Link>
            </li>
            <li>
              <Link
                to="/privacy/attendees"
                data-testid="home-footer-attendee-privacy"
                className={LINK}
              >
                {t("landing.footer.attendeePrivacy")}
              </Link>
            </li>
          </ul>
        </nav>
        <div className="space-y-1">
          {socials.length > 0 && (
            <>
              <h2 className="font-semibold">{t("home.footer.follow")}</h2>
              <ul data-testid="home-footer-socials" className="flex flex-wrap gap-x-4">
                {socials.map((s) => (
                  <li key={s.network}>
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="home-footer-social"
                      data-network={s.network}
                      className={LINK}
                    >
                      {t(`home.footer.social.${s.network}`)}
                      <span className="sr-only"> {t("home.footer.newTab")}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
          <a
            href={HOME.dialogueSocietyUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="home-footer-ds"
            className={LINK}
          >
            {t("home.footer.ds")}
            <span className="sr-only"> {t("home.footer.newTab")}</span>
          </a>
        </div>
      </div>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-1 border-t border-ds-border px-4 py-3 sm:px-6">
        <LanguageToggle />
        <ThemeToggle />
      </div>
      {/* Room for the phone "Join us" bar so it never covers the last links. */}
      <div aria-hidden className="h-20 sm:hidden" />
    </footer>
  );
}
