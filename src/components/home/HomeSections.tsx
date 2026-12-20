// The home page below the hero and About (src/components/home/HomePage.tsx): upcoming events, Join the dialogue, past
// events and photos, projects, Support us, Stay connected and the footer. A chunk of its own, loaded after the first
// paint (the server still renders it into the HTML).
import { Link } from "@tanstack/react-router";
import { lazy, Suspense, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowRight, ExternalLink, HandHeart, Mail, Users } from "lucide-react";
import { HOME } from "@/content/home";
import { PhotoLightbox } from "@/components/public/PhotoLightbox";
import { PublicRegistrationState } from "@/components/public/PublicEventBits";
import { DateBadge, EventCardFacts } from "@/components/events/EventCardFacts";
import { ItemTypeChip } from "@/components/app/ItemType";
import { eventItemType } from "@/lib/item-types";
import {
  galleryGrid,
  homeContactEmail,
  projectPhoto,
  type homeGallery,
  type HomeBranch,
} from "@/lib/home";
import type { LandingData } from "@/lib/landing.server";
import { cn } from "@/lib/utils";
import { useSeen } from "@/components/landing/motion";
import { HomeFooter } from "./HomeFooter";
import { JoinLink, SECTION } from "./home-ui";

const LazySubscribeForm = lazy(() =>
  import("@/components/public/SubscribeForm").then((m) => ({ default: m.SubscribeForm })),
);

/** Everything below About, in page order; sections without content are left out. */
export default function HomeSections({
  data,
  branch,
  upcoming,
  groups,
  onStale,
}: {
  data: LandingData | null;
  branch: HomeBranch | null;
  upcoming: LandingData["upcoming"];
  groups: ReturnType<typeof homeGallery>;
  onStale: () => void;
}) {
  const donateUrl = branch?.donate_url ?? null;
  return (
    <>
      {upcoming.length > 0 && <UpcomingEvents events={upcoming} />}
      <JoinPanel />
      <PastPhotos groups={groups} onStale={onStale} />
      <Projects data={data} homeGroups={groups} />
      {donateUrl && <Support donateUrl={donateUrl} />}
      <Connect email={homeContactEmail(branch, HOME.fallbackEmail)} />
    </>
  );
}

export { HomeFooter };

/** The next public events of the branch, as the /events cards, each with a Register button. */
function UpcomingEvents({ events }: { events: LandingData["upcoming"] }) {
  const { t } = useTranslation();
  return (
    <section
      id="home-events"
      data-testid="home-events"
      aria-labelledby="home-events-title"
      className="scroll-mt-20 bg-ds-alt"
    >
      <div className={SECTION}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 id="home-events-title" className="text-3xl font-bold sm:text-4xl">
            {t("home.events.title")}
          </h2>
          <Link
            to="/events"
            data-testid="home-events-all"
            className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-ds-link hover:underline"
          >
            {t("home.events.all")}
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
        <ul className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {events.map((e) => (
            <li
              key={e.id}
              data-testid="home-event-card"
              data-event-id={e.id}
              data-item-type={eventItemType(e)}
              className="item-accent flex flex-col gap-3 rounded-2xl border bg-card p-4 text-card-foreground shadow-ds-card"
            >
              <div className="flex flex-wrap items-center gap-2">
                <ItemTypeChip type={eventItemType(e)} />
                <PublicRegistrationState state={e.registration} />
              </div>
              <div className="flex items-start gap-3">
                <DateBadge event={e} />
                <h3 className="min-w-0 flex-1 break-words text-lg font-semibold">{e.title}</h3>
              </div>
              <EventCardFacts
                event={e}
                location={e.location}
                locationTba={!!e.location_tba}
                online={e.is_online}
              />
              <Link
                to="/events/$id"
                params={{ id: e.id }}
                data-testid="home-event-register"
                aria-label={`${e.registration === "open" ? t("home.events.register") : t("home.events.details")}: ${e.title}`}
                className="mt-auto inline-flex min-h-12 w-full items-center justify-center rounded-md bg-ds-slate px-5 text-base font-semibold text-ds-slate-fg transition-colors hover:opacity-90"
              >
                {e.registration === "open" ? t("home.events.register") : t("home.events.details")}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** The two ways in (Follower, Volunteer) and a big Join us. */
function JoinPanel() {
  const { t } = useTranslation();
  const ways = [
    { key: "follower", icon: Users },
    { key: "volunteer", icon: HandHeart },
  ] as const;
  return (
    <section
      id="get-involved"
      data-testid="home-join-panel"
      aria-labelledby="home-join-title"
      className="scroll-mt-20 bg-[linear-gradient(135deg,#006D9C,#28303D)] text-white"
    >
      <div className={SECTION}>
        <h2 id="home-join-title" className="text-3xl font-bold sm:text-4xl">
          {t("home.joinPanel.title")}
        </h2>
        <p className="mt-2 max-w-2xl text-lg text-white/90">{t("home.joinPanel.text")}</p>
        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          {ways.map((w) => (
            <div
              key={w.key}
              data-testid={`home-join-${w.key}`}
              className="rounded-xl bg-white/10 p-6"
            >
              <w.icon className="size-8" aria-hidden />
              <h3 className="mt-3 text-xl font-bold">{t(`home.joinPanel.${w.key}Title`)}</h3>
              <p className="mt-1 text-white/90">{t(`home.joinPanel.${w.key}Text`)}</p>
            </div>
          ))}
        </div>
        <div className="mt-8">
          <JoinLink
            source="panel"
            className="inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-md bg-white px-10 text-lg font-bold text-[#28303D] shadow-lg transition-colors hover:bg-[#F0F0F0] sm:w-auto"
          />
        </div>
      </div>
    </section>
  );
}

/** Gallery photos of the branch's past events, in a grid with no empty slots, with the lightbox. */
function PastPhotos({
  groups,
  onStale,
}: {
  groups: ReturnType<typeof homeGallery>;
  onStale: () => void;
}) {
  const { t } = useTranslation();
  const [openId, setOpenId] = useState<string | null>(null);
  const grid = useMemo(() => galleryGrid(groups), [groups]);
  const photos = useMemo(
    () => grid.photos.map((p) => ({ ...p, alt: t("home.gallery.photoAlt", { title: p.title }) })),
    [grid.photos, t],
  );
  if (!photos.length) return null;
  const first = groups[0]?.event_id;
  return (
    <section data-testid="home-gallery" aria-labelledby="home-gallery-title" className={SECTION}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="home-gallery-title" className="text-3xl font-bold sm:text-4xl">
            {t("home.gallery.title")}
          </h2>
          <p className="mt-2 text-ds-muted">{t("home.gallery.text")}</p>
        </div>
        <a
          href={first ? `/events#gallery-${first}` : "/events"}
          data-testid="home-gallery-all"
          className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-ds-link hover:underline"
        >
          {t("home.gallery.all")}
          <ArrowRight className="size-4" aria-hidden />
        </a>
      </div>
      <ul
        data-testid="home-gallery-grid"
        data-columns={grid.columns}
        className={cn(
          "mt-8 grid gap-2 sm:gap-3",
          grid.columns === 3
            ? "grid-cols-2 sm:grid-cols-3"
            : grid.columns === 2
              ? "grid-cols-2"
              : "grid-cols-1",
        )}
      >
        {photos.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              data-testid="home-gallery-photo"
              data-photo-id={p.id}
              onClick={() => {
                onStale();
                setOpenId(p.id);
              }}
              className="block aspect-[4/3] w-full overflow-hidden rounded-md bg-ds-alt"
            >
              <img
                src={p.small}
                alt={p.alt}
                width={640}
                height={480}
                loading="lazy"
                decoding="async"
                onError={onStale}
                className="h-full w-full object-cover transition-transform duration-500 hover:scale-[1.03] motion-reduce:transition-none motion-reduce:hover:scale-100"
              />
            </button>
          </li>
        ))}
      </ul>
      <PhotoLightbox
        photos={photos}
        openId={openId}
        onChange={setOpenId}
        testId="home-lightbox"
        photoTestId="home-gallery-photo"
      />
    </section>
  );
}

/** The project cards from src/content/home.ts, each linking to its page on dialoguesociety.org. */
function Projects({
  data,
  homeGroups,
}: {
  data: LandingData | null;
  homeGroups: ReturnType<typeof homeGallery>;
}) {
  const { t } = useTranslation();
  const all = data?.gallery ?? [];
  return (
    <section
      id="projects"
      data-testid="home-projects"
      aria-labelledby="home-projects-title"
      className="scroll-mt-20 bg-ds-alt"
    >
      <div className={SECTION}>
        <h2 id="home-projects-title" className="text-3xl font-bold sm:text-4xl">
          {t("home.projects.title")}
        </h2>
        <p className="mt-2 max-w-2xl text-ds-muted">{t("home.projects.text")}</p>
        <ul className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {HOME.projects.map((p) => {
            const photo = projectPhoto(p, homeGroups, all);
            const title = t(`home.projects.items.${p.id}.title`);
            return (
              <li
                key={p.id}
                data-testid="home-project"
                data-project={p.id}
                data-photo={photo ? "true" : "false"}
                className="flex flex-col overflow-hidden rounded-xl bg-card text-card-foreground shadow-ds-card"
              >
                {photo ? (
                  <img
                    src={photo.small}
                    alt=""
                    width={640}
                    height={400}
                    loading="lazy"
                    decoding="async"
                    className="aspect-[16/10] w-full object-cover"
                  />
                ) : (
                  <div
                    aria-hidden
                    className="aspect-[16/10] w-full bg-[linear-gradient(135deg,#008AC4_0%,#28303D_80%)]"
                  />
                )}
                <div className="flex flex-1 flex-col gap-2 p-5">
                  <h3 className="text-lg font-bold">{title}</h3>
                  <p className="flex-1 text-sm text-ds-muted">
                    {t(`home.projects.items.${p.id}.text`)}
                  </p>
                  <a
                    href={p.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="home-project-link"
                    aria-label={t("home.projects.moreLabel", { title })}
                    className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-ds-link hover:underline"
                  >
                    {t("home.projects.more")}
                    <ExternalLink className="size-4" aria-hidden />
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

function Support({ donateUrl }: { donateUrl: string }) {
  const { t } = useTranslation();
  return (
    <section data-testid="home-support" aria-labelledby="home-support-title" className={SECTION}>
      <div className="flex flex-col items-start gap-6 rounded-2xl border border-ds-border bg-card p-6 text-card-foreground shadow-ds-card sm:flex-row sm:items-center sm:justify-between sm:p-10">
        <div className="max-w-2xl space-y-2">
          <h2 id="home-support-title" className="text-3xl font-bold">
            {t("home.support.title")}
          </h2>
          <p className="text-lg text-ds-muted">{t("home.support.text")}</p>
        </div>
        <a
          href={donateUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="home-support-donate"
          className="inline-flex min-h-[52px] w-full shrink-0 items-center justify-center gap-2 rounded-md bg-ds-action px-8 text-lg font-bold text-ds-action-fg transition-colors hover:opacity-90 sm:w-auto"
        >
          <HandHeart className="size-5" aria-hidden />
          {t("home.support.donate")}
          <span className="sr-only">{t("home.footer.newTab")}</span>
        </a>
      </div>
    </section>
  );
}

/** "Keep me informed" (the existing double opt-in form, mounted near the screen) and the Contact email button. */
function Connect({ email }: { email: string }) {
  const { t } = useTranslation();
  const [ref, seen] = useSeen<HTMLElement>("400px 0px");
  return (
    <section
      ref={ref}
      data-testid="home-connect"
      aria-labelledby="home-connect-title"
      className="bg-[linear-gradient(135deg,#006D9C,#28303D)] text-white"
    >
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-2 lg:items-center">
        <div className="space-y-4">
          <h2 id="home-connect-title" className="text-3xl font-bold sm:text-4xl">
            {t("home.connect.title")}
          </h2>
          <p className="text-lg text-white/90">{t("home.connect.text")}</p>
          <div className="space-y-2 pt-4">
            <h3 className="text-xl font-semibold">{t("home.connect.contactTitle")}</h3>
            <p className="text-white/90">{t("home.connect.contactText")}</p>
            <a
              href={`mailto:${email}`}
              data-testid="home-contact"
              className="mt-2 inline-flex min-h-12 items-center gap-2 rounded-md border-2 border-white/85 px-6 font-semibold text-white transition-colors hover:bg-white/10"
            >
              <Mail className="size-5" aria-hidden />
              {t("home.connect.contact")}
            </a>
          </div>
        </div>
        <div className="min-h-[340px]">
          {seen && (
            <div
              data-testid="home-subscribe"
              className="rounded-[5px] bg-ds-surface p-5 text-ds-fg shadow-ds-card sm:p-6"
            >
              <Suspense fallback={<div className="min-h-[300px]" />}>
                <LazySubscribeForm source="landing" compact />
              </Suspense>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
