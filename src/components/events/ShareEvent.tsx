import { useEffect, useRef, useState, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import { Facebook, Link2, Linkedin, Mail, MessageCircle, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useNarrowScreen } from "@/hooks/use-narrow-screen";
import { dateLocale } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import {
  SHARE_TARGETS,
  eventShareContent,
  eventShareUrl,
  shareHref,
  type ShareTarget,
  type ShareableEvent,
} from "@/lib/event-share";

function XLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <path d="M18.9 2H22l-6.8 7.8L23.2 22h-6.3l-4.9-6.4L6.4 22H3.3l7.3-8.3L2.9 2h6.4l4.4 5.9L18.9 2Zm-1.1 18.1h1.7L8.3 3.8H6.5l11.3 16.3Z" />
    </svg>
  );
}
const ICONS: Record<ShareTarget, ComponentType<{ className?: string }>> = {
  whatsapp: MessageCircle,
  facebook: Facebook,
  x: XLogo,
  linkedin: Linkedin,
  email: Mail,
};

/** Email opens the mail app in place; the others open in a new tab. */
const linkProps = (target: ShareTarget) =>
  target === "email" ? {} : { target: "_blank", rel: "noopener noreferrer" };

function useShare(event: ShareableEvent) {
  const { t, i18n } = useTranslation();
  const narrow = useNarrowScreen();
  // The phone's own share sheet (computers keep the menu). Known only in the browser, after the first render.
  const [canNative, setCanNative] = useState(false);
  useEffect(() => {
    const phone = narrow || !!window.matchMedia?.("(pointer: coarse)").matches;
    setCanNative(phone && typeof navigator.share === "function");
  }, [narrow]);
  const content = eventShareContent(event, dateLocale(i18n.language), t("events.allDay"));
  const url = (source: Parameters<typeof eventShareUrl>[2]) =>
    eventShareUrl(window.location.origin, event.id, source);
  return {
    canNative,
    href: (target: ShareTarget) => shareHref(target, content, url(target)),
    /** False when the share sheet could not open; closing it without sharing counts as handled. */
    async native(): Promise<boolean> {
      try {
        await navigator.share({
          title: content.title,
          text: [content.title, content.when].filter(Boolean).join("\n"),
          url: url("share"),
        });
        return true;
      } catch (e) {
        return (e as { name?: string } | null)?.name === "AbortError";
      }
    },
    async copy() {
      try {
        await navigator.clipboard.writeText(url("copy"));
        toast.success(t("share.copied"));
      } catch {
        toast.error(t("share.copyFailed"));
      }
    },
  };
}

/** Its own component, so the links are built only once the menu is open: they need the browser's address. */
function ShareMenuItems({ share }: { share: ReturnType<typeof useShare> }) {
  const { t } = useTranslation();
  return (
    <>
      {SHARE_TARGETS.map((target) => {
        const Icon = ICONS[target];
        return (
          <DropdownMenuItem key={target} asChild className="min-h-11 gap-3 px-3">
            <a
              href={share.href(target)}
              data-testid={`event-share-${target}`}
              {...linkProps(target)}
            >
              <Icon className="size-4" aria-hidden />
              {t(`share.${target}`)}
            </a>
          </DropdownMenuItem>
        );
      })}
      <DropdownMenuItem
        data-testid="event-share-copy"
        className="min-h-11 gap-3 px-3"
        onSelect={() => void share.copy()}
      >
        <Link2 className="size-4" aria-hidden />
        {t("share.copy")}
      </DropdownMenuItem>
    </>
  );
}

/**
 * "Share" on a published public event (isShareable): WhatsApp, Facebook, X, LinkedIn, Email and Copy link. On phones
 * the button opens the phone's share sheet; the menu is the fallback where there is none or it fails.
 */
export function ShareEventMenu({ event }: { event: ShareableEvent }) {
  const { t } = useTranslation();
  const share = useShare(event);
  const [open, setOpen] = useState(false);
  const sharing = useRef(false);
  async function openNative() {
    if (sharing.current) return;
    sharing.current = true;
    const handled = await share.native();
    sharing.current = false;
    if (!handled) setOpen(true);
  }
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        // Opened with the keyboard on a phone: the share sheet too.
        if (next && share.canNative) void openNative();
        else setOpen(next);
      }}
    >
      <DropdownMenuTrigger
        asChild
        {...(share.canNative
          ? {
              // A tap is handled on click: browsers allow the share sheet only then.
              onPointerDown: (e: React.PointerEvent) => e.preventDefault(),
              onClick: () => {
                if (!open) void openNative();
              },
            }
          : {})}
      >
        <Button
          data-testid="event-share-button"
          data-native={share.canNative}
          variant="outline"
          className="h-11 w-full sm:w-auto"
        >
          <Share2 aria-hidden />
          {t("share.button")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" data-testid="event-share-menu" className="min-w-48">
        <ShareMenuItems share={share} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The same options as buttons (the "Your event is live" dialog); phones get the share sheet button first. */
export function ShareEventOptions({ event }: { event: ShareableEvent }) {
  const { t } = useTranslation();
  const share = useShare(event);
  return (
    <div className="space-y-2">
      {share.canNative && (
        <Button
          data-testid="event-share-native"
          className="h-11 w-full"
          onClick={() => void share.native()}
        >
          <Share2 aria-hidden />
          {t("share.button")}
        </Button>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {SHARE_TARGETS.map((target) => {
          const Icon = ICONS[target];
          return (
            <Button key={target} asChild variant="outline" className="h-11 justify-start">
              <a
                href={share.href(target)}
                data-testid={`event-share-${target}`}
                {...linkProps(target)}
              >
                <Icon className="size-4" aria-hidden />
                {t(`share.${target}`)}
              </a>
            </Button>
          );
        })}
        <Button
          data-testid="event-share-copy"
          variant="outline"
          className="h-11 justify-start"
          onClick={() => void share.copy()}
        >
          <Link2 className="size-4" aria-hidden />
          {t("share.copy")}
        </Button>
      </div>
    </div>
  );
}
