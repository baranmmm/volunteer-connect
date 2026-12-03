import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { MessageCircle } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useMessageCounts } from "@/lib/messages";
import { bellBadge } from "@/lib/use-notification-actions";

/**
 * The header's Messages icon, next to the bell (desktop top bar and mobile header): opens /messages; the badge counts
 * conversations with unread messages (muted ones not counted), in the bell's style. Everyone active has it, followers
 * too (their Contact us threads).
 */
export function MessagesIcon() {
  const { t } = useTranslation();
  const { session, profile } = useAuth();
  const active = profile?.status === "active";
  const unread = useMessageCounts(session?.user.id, active).data?.unread ?? 0;
  if (!active) return null;
  return (
    <Link
      to="/messages"
      data-testid="header-messages"
      aria-label={t("messages.icon", { count: unread })}
      className="relative inline-flex size-11 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <MessageCircle className="size-5" aria-hidden />
      {unread > 0 && (
        <span
          aria-hidden
          data-testid="header-messages-badge"
          data-count={unread}
          className="absolute right-0.5 top-0.5 min-w-5 rounded-full bg-primary px-1 text-center text-[0.65rem] font-semibold leading-5 text-primary-foreground"
        >
          {bellBadge(unread)}
        </span>
      )}
    </Link>
  );
}
