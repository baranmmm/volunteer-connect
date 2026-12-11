import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { MessageCircle, PenSquare, Search } from "lucide-react";
import { pageHead } from "@/components/app/head";
import { ConversationRow, NewMessageDialog } from "@/components/messages/MessagesParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/lib/auth";
import { useConversations } from "@/lib/messages";
import { useDebounced } from "@/lib/use-debounced";
import { isFollowerRoles } from "@/lib/roles";

export const Route = createFileRoute("/_app/messages")({
  ssr: false,
  head: () => pageHead("Messages", "Your conversations in the Dialogue Society Platform."),
  component: MessagesPage,
});

/**
 * Messages: direct and group conversations, and Contact us threads (marked "Contact us"), newest first, with search.
 * Members start a conversation with New message; followers write to a branch through Contact us.
 */
function MessagesPage() {
  const { t } = useTranslation();
  const { session, roles } = useAuth();
  const follower = isFollowerRoles(roles);
  const [search, setSearch] = useState("");
  const query = useConversations(session?.user.id, useDebounced(search.trim()));
  const [creating, setCreating] = useState(false);
  const items = query.data ?? [];
  return (
    <div data-testid="messages-page" className="max-w-3xl space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="flex items-center gap-3 text-3xl font-bold">
          <MessageCircle className="size-7 text-primary" aria-hidden />
          {t("messages.title")}
        </h1>
        {follower ? (
          <Button asChild className="h-11">
            <Link to="/contact" data-testid="messages-contact-us">
              <PenSquare />
              {t("contact.title")}
            </Link>
          </Button>
        ) : (
          <Button data-testid="messages-new" className="h-11" onClick={() => setCreating(true)}>
            <PenSquare />
            {t("messages.new")}
          </Button>
        )}
      </header>
      <div className="space-y-1.5">
        <Label htmlFor="messages-search" className="sr-only">
          {t("messages.search")}
        </Label>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            id="messages-search"
            data-testid="messages-search"
            type="search"
            value={search}
            placeholder={t("messages.search")}
            onChange={(e) => setSearch(e.target.value)}
            className="h-11 pl-9"
          />
        </div>
      </div>
      {query.isLoading ? (
        <p className="text-muted-foreground">{t("common.loading")}</p>
      ) : query.isError ? (
        <div role="alert" className="space-y-2">
          <p className="text-destructive">{t("messages.loadError")}</p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <p data-testid="messages-empty" className="text-muted-foreground">
          {t(
            search.trim()
              ? "messages.noResults"
              : follower
                ? "messages.emptyFollower"
                : "messages.empty",
          )}
        </p>
      ) : (
        <ul data-testid="messages-inbox" className="space-y-2">
          {items.map((item) => (
            <ConversationRow key={item.id} item={item} />
          ))}
        </ul>
      )}
      {!follower && <NewMessageDialog open={creating} onClose={() => setCreating(false)} />}
    </div>
  );
}
