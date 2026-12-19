// The home page (/) for signed-out visitors, modelled on dialoguesociety.org for the home branch (src/content/home.ts):
// header, hero mosaic, About, upcoming events, Join the dialogue, past events and photos, projects, Support us,
// Stay connected and the footer, plus the phone "Join us" bar. Every "Join us" goes to /join. Sections without
// content (no events, no photos, no donate link) are left out.
import { Link } from "@tanstack/react-router";
import { lazy, Suspense, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink } from "lucide-react";
import { HOME } from "@/content/home";
import { PublicTopBar } from "@/components/public/PublicTopBar";
import { ResponsiveImage } from "@/components/public/ResponsiveImage";
import { heroPhotos, homeGallery, homeUpcoming, type HomeBranch } from "@/lib/home";
import type { LandingData } from "@/lib/landing.server";
import { cn } from "@/lib/utils";
import { StickyJoinBar } from "./StickyJoinBar";
import { JoinLink, SECTION } from "./home-ui";

// Below the fold (events, panels, gallery, projects, footer): its own chunk, so its code does not delay the first
// paint; the server still renders it into the HTML.
const loadSections = () => import("./HomeSections");
const HomeSections = lazy(loadSections);
const LazyFooter = lazy(() => loadSections().then((m) => ({ default: m.HomeFooter })));

export function HomePage({
  data,
  branch,
  onStale,
}: {
  /** The landing data (public events and gallery); null while loading or when it failed. */
  data: LandingData | null;
  branch: HomeBranch | null;
  onStale: () => void;
}) {
  const { t } = useTranslation();
  const name = branch?.name ?? HOME.homeBranch;
  const upcoming = useMemo(() => (data ? homeUpcoming(data, name) : []), [data, name]);
  const groups = useMemo(() => (data ? homeGallery(data, name) : []), [data, name]);
  const heroRef = useRef<HTMLElement | null>(null);
  const donateUrl = branch?.donate_url ?? null;
  return (
    <div data-testid="home-page" className="landing min-h-screen font-sans">
      <a
        href="#home-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-white focus:px-4 focus:py-2 focus:text-[#28303D]"
      >
        {t("home.skip")}
      </a>
      <PublicTopBar current="home" donateUrl={donateUrl} />
      <main id="home-main">
        <Hero
          heroRef={heroRef}
          photos={heroPhotos(groups, upcoming)}
          branch={name}
          hasEvents={upcoming.length > 0}
        />
        <About branch={name} />
        <Suspense fallback={null}>
          <HomeSections
            data={data}
            branch={branch}
            upcoming={upcoming}
            groups={groups}
            onStale={onStale}
          />
        </Suspense>
      </main>
      <Suspense fallback={null}>
        <LazyFooter branch={branch} />
      </Suspense>
      <StickyJoinBar heroRef={heroRef} />
    </div>
  );
}

/**
 * The mosaic's cells from 640 px (4 columns, 2 rows): the first photo fills the left half (all of it when alone); the
 * others share the right half so no cell is left empty. Phones show only the first photo.
 */
function mosaicCell(i: number, count: number) {
  if (i === 0) return count === 1 ? "sm:col-span-4 sm:row-span-2" : "sm:col-span-2 sm:row-span-2";
  const small = count - 1;
  const span =
    small === 1
      ? "sm:col-span-2 sm:row-span-2"
      : small === 2 || (small === 3 && i === 3)
        ? "sm:col-span-2"
        : "";
  return cn("hidden sm:block", span);
}

/** A mosaic of gallery photos (else event covers) under a dark overlay, the headline and the two big buttons. */
function Hero({
  heroRef,
  photos,
  branch,
  hasEvents,
}: {
  heroRef: React.RefObject<HTMLElement | null>;
  photos: ReturnType<typeof heroPhotos>;
  branch: string;
  hasEvents: boolean;
}) {
  const { t } = useTranslation();
  return (
    <section
      ref={heroRef}
      data-testid="home-hero"
      data-photos={photos.length}
      aria-labelledby="home-hero-title"
      className="relative isolate flex min-h-[560px] items-end overflow-hidden bg-[#28303D] text-white sm:min-h-[620px]"
    >
      <div aria-hidden className="absolute inset-0 -z-10">
        {photos.length ? (
          <div className="grid h-full grid-cols-1 gap-1 sm:grid-cols-4 sm:grid-rows-2">
            {photos.map((p, i) => (
              <ResponsiveImage
                key={p.src}
                image={p}
                sizes={i === 0 ? "(min-width: 640px) 50vw, 100vw" : "25vw"}
                width={i === 0 ? 1280 : 640}
                height={i === 0 ? 960 : 480}
                loading={i === 0 ? "eager" : "lazy"}
                decoding={i === 0 ? undefined : "async"}
                {...(i === 0 ? { fetchPriority: "high" as const } : {})}
                className={cn("h-full w-full object-cover", mosaicCell(i, photos.length))}
              />
            ))}
          </div>
        ) : (
          <div className="h-full bg-[linear-gradient(135deg,#006D9C_0%,#28303D_70%)]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#171B21]/95 via-[#171B21]/75 to-[#171B21]/45" />
      </div>
      <div className="mx-auto w-full max-w-6xl px-4 pb-10 pt-32 sm:px-6 sm:pb-16">
        <div className="max-w-2xl space-y-5">
          <h1 id="home-hero-title" className="text-4xl font-bold leading-tight sm:text-6xl">
            {t("home.hero.title", { branch })}
          </h1>
          <p className="text-lg text-white/90 sm:text-xl">{t("home.hero.intro")}</p>
          <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:flex-wrap">
            <JoinLink
              source="hero"
              className="inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-md bg-white px-8 text-lg font-bold text-[#28303D] shadow-lg transition-colors hover:bg-[#F0F0F0] sm:w-auto"
            />
            {hasEvents ? (
              <a
                href="#home-events"
                data-testid="home-hero-events"
                className="inline-flex min-h-[56px] w-full items-center justify-center rounded-md border-2 border-white/85 px-8 text-lg font-semibold text-white transition-colors hover:bg-white/10 sm:w-auto"
              >
                {t("home.hero.events")}
              </a>
            ) : (
              <Link
                to="/events"
                data-testid="home-hero-events"
                className="inline-flex min-h-[56px] w-full items-center justify-center rounded-md border-2 border-white/85 px-8 text-lg font-semibold text-white transition-colors hover:bg-white/10 sm:w-auto"
              >
                {t("home.hero.events")}
              </Link>
            )}
          </div>
          <p data-testid="home-hero-free" className="text-base text-white/85">
            {t("home.hero.free")}
          </p>
        </div>
      </div>
    </section>
  );
}

function About({ branch }: { branch: string }) {
  const { t } = useTranslation();
  return (
    <section
      id="about"
      data-testid="home-about"
      aria-labelledby="home-about-title"
      className={cn(SECTION, "scroll-mt-20")}
    >
      <div className="max-w-3xl space-y-4">
        <h2 id="home-about-title" className="text-3xl font-bold sm:text-4xl">
          {t("home.about.title")}
        </h2>
        <p className="text-lg leading-relaxed text-ds-muted">{t("home.about.text", { branch })}</p>
        <a
          href={HOME.dialogueSocietyUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="home-about-ds"
          className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-ds-link hover:underline"
        >
          {t("home.about.more")}
          <ExternalLink className="size-4" aria-hidden />
          <span className="sr-only">{t("home.footer.newTab")}</span>
        </a>
      </div>
    </section>
  );
}
