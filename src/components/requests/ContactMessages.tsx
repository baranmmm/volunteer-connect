import { useEffect, useState, type FormEvent } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { CheckCircle2, Mail, MessageSquare, RotateCcw, Send, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import {
  CONTACT_LIMITS,
  deleteContactMessage,
  replyContactMessage,
  setContactMessageStatus,
  useContactMessage,
  useContactMessagesToReview,
  useContactRefresh,
  useMyContactMessages,
  validateReply,
  type ContactMessage,
} from "@/lib/contact-messages";
import { markNotificationsRead } from "@/lib/notifications.functions";
import { formatDate, translateError } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { EventDialog } from "@/components/events/EventDialog";

/** "Open" (waiting for the branch team or for you) or "Resolved". */
export function ContactStatusBadge({ message }: { message: ContactMessage }) {
  const { t } = useTranslation();
  const state =
    message.status === "resolved"
      ? "resolved"
      : message.waiting_on === "team"
        ? "waiting_team"
        : "answered";
  return (
    <Badge
      data-testid="contact-message-status"
      data-status={message.status}
      data-waiting-on={message.waiting_on}
      variant={
        state === "resolved" ? "outline" : state === "waiting_team" ? "secondary" : "default"
      }
    >
      {t(`contact.status.${state}`)}
    </Badge>
  );
}

function MessageRow({
  message,
  onOpen,
  testId,
}: {
  message: ContactMessage;
  onOpen: (id: string) => void;
  testId: string;
}) {
  const { t } = useTranslation();
  return (
    <li data-testid={testId} data-message-id={message.id}>
      <button
        type="button"
        data-testid={`${testId}-open`}
        onClick={() => onOpen(message.id)}
        className="block w-full min-w-0 space-y-1.5 rounded-2xl border bg-card p-4 text-left transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex flex-wrap items-center gap-2">
          <MessageSquare className="size-5 shrink-0 text-primary" aria-hidden />
          <Badge variant="secondary">{t("requests.kinds.message")}</Badge>
          <ContactStatusBadge message={message} />
        </span>
        <span
          data-testid={`${testId}-subject`}
          className="block min-w-0 font-semibold [overflow-wrap:anywhere]"
        >
          {message.subject}
        </span>
        <span className="block text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {message.mine
            ? t("contact.toBranch", { branch: message.branch ?? "" })
            : t("contact.fromSender", {
                name: message.sender_name ?? t("contact.deletedAccount"),
                branch: message.branch ?? "",
              })}
          {" · "}
          {t("contact.lastActivity", { date: formatDate(message.last_post_at) })}
          {" · "}
          {t("contact.postCount", { count: message.post_count })}
        </span>
      </button>
    </li>
  );
}

/** The sender's own messages (in "My requests"); nothing when there are none. */
export function MyContactMessages({ onOpen }: { onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const list = useMyContactMessages(session?.user.id);
  if (list.isLoading || !list.data?.length) return null;
  return (
    <section aria-labelledby="my-contact-messages-h" className="space-y-3">
      <h2 id="my-contact-messages-h" className="text-xl font-semibold">
        {t("contact.mine")}
      </h2>
      <ul className="space-y-3">
        {list.data.map((m) => (
          <MessageRow key={m.id} message={m} onOpen={onOpen} testId="contact-message-row" />
        ))}
      </ul>
    </section>
  );
}

/** Messages to the branches the reviewer answers for: open ones (To review) or resolved ones (Decided). */
export function ReviewContactMessages({
  filter,
  onOpen,
}: {
  filter: "open" | "resolved";
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const list = useContactMessagesToReview(session?.user.id, filter, true);
  if (list.isLoading || !list.data?.length) return null;
  return (
    <section aria-labelledby={`review-contact-${filter}-h`} className="space-y-3">
      <h2 id={`review-contact-${filter}-h`} className="text-xl font-semibold">
        {t(filter === "open" ? "contact.reviewOpen" : "contact.reviewResolved")}
      </h2>
      <ul className="space-y-3">
        {list.data.map((m) => (
          <MessageRow key={m.id} message={m} onOpen={onOpen} testId="contact-review-row" />
        ))}
      </ul>
    </section>
  );
}

/** One message with its thread: reply, Resolve / Reopen (the branch team), Delete (either side). */
export function ContactThreadDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const query = useContactMessage(id);
  const refresh = useContactRefresh();
  const markRead = useServerFn(markNotificationsRead);
  const [reply, setReply] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const message = query.data;

  // Opening the message marks its notices read (menu and notification counts).
  useEffect(() => {
    void markRead({ data: { entityType: "contact_message", entityId: id } })
      .then((r) => (r.marked > 0 ? refresh() : undefined))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opened message
  }, [id]);

  async function act(fn: () => Promise<unknown>, success: string) {
    setBusy(true);
    try {
      await fn();
      toast.success(t(success));
      await refresh();
      return true;
    } catch (e) {
      toast.error(translateError(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    const found = validateReply(reply);
    setError(found);
    if (found) return;
    if (await act(() => replyContactMessage(id, reply), "contact.replySent")) setReply("");
  }

  return (
    <EventDialog open onClose={onClose} title={t("contact.messageTitle")} testId="contact-thread">
      {query.isLoading ? (
        <p className="text-muted-foreground">{t("common.loading")}</p>
      ) : !message ? (
        <p data-testid="contact-thread-not-found" className="text-muted-foreground">
          {t("contact.notFound")}
        </p>
      ) : (
        <div
          data-testid="contact-thread-body"
          data-message-id={message.id}
          className="min-w-0 space-y-4"
        >
          <p
            data-testid="contact-thread-subject"
            className="text-lg font-semibold [overflow-wrap:anywhere]"
          >
            {message.subject}
          </p>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <ContactStatusBadge message={message} />
            <span className="[overflow-wrap:anywhere]">
              {message.mine
                ? t("contact.toBranch", { branch: message.branch ?? "" })
                : t("contact.toBranchTeam", { branch: message.branch ?? "" })}
            </span>
          </div>
          {!message.mine && (
            // The branch team sees who wrote and how to reach them (the form told the sender so).
            <p
              data-testid="contact-thread-sender"
              className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm"
            >
              <span className="font-medium [overflow-wrap:anywhere]">
                {message.sender_name ?? t("contact.deletedAccount")}
              </span>
              {message.sender_email && (
                <a
                  data-testid="contact-thread-sender-email"
                  href={`mailto:${message.sender_email}`}
                  className="inline-flex min-w-0 items-center gap-1 text-primary underline-offset-4 hover:underline [overflow-wrap:anywhere]"
                >
                  <Mail className="size-4 shrink-0" aria-hidden />
                  {message.sender_email}
                </a>
              )}
            </p>
          )}
          <ol data-testid="contact-thread-posts" className="space-y-3">
            {(message.posts ?? []).map((p) => (
              <li
                key={p.id}
                data-testid="contact-thread-post"
                data-from-team={p.from_team}
                data-mine={p.mine}
                className={cn(
                  "min-w-0 rounded-2xl border p-3",
                  p.from_team ? "bg-primary/5" : "bg-card",
                  p.mine ? "ml-6 sm:ml-12" : "mr-6 sm:mr-12",
                )}
              >
                <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {p.from_team
                    ? t("contact.teamAuthor", {
                        name: p.author_name ?? t("contact.branchTeam"),
                        branch: message.branch ?? "",
                      })
                    : (p.author_name ?? t("contact.deletedAccount"))}
                  {" · "}
                  {formatDate(p.created_at, { dateStyle: "medium", timeStyle: "short" })}
                </p>
                <p
                  data-testid="contact-thread-post-body"
                  className="mt-1 whitespace-pre-line text-sm [overflow-wrap:anywhere]"
                >
                  {p.body}
                </p>
              </li>
            ))}
          </ol>
          {message.can_reply && (
            <form
              data-testid="contact-reply-form"
              onSubmit={(e) => void send(e)}
              noValidate
              className="space-y-2"
            >
              <Label htmlFor="contact-reply">
                {t(message.status === "resolved" ? "contact.replyReopens" : "contact.reply")}
              </Label>
              <Textarea
                id="contact-reply"
                data-testid="contact-reply-input"
                value={reply}
                maxLength={CONTACT_LIMITS.body}
                rows={4}
                aria-invalid={!!error}
                aria-describedby="contact-reply-count"
                onChange={(e) => setReply(e.target.value)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p id="contact-reply-count" className="text-xs text-muted-foreground">
                  {t("contact.counter", { count: reply.length, max: CONTACT_LIMITS.body })}
                </p>
                <Button
                  type="submit"
                  data-testid="contact-reply-send"
                  disabled={busy}
                  className="h-11"
                >
                  <Send />
                  {t("contact.send")}
                </Button>
              </div>
              {error && (
                <p
                  role="alert"
                  data-testid="contact-reply-error"
                  className="text-sm text-destructive"
                >
                  {t(error)}
                </p>
              )}
            </form>
          )}
          <div className="flex flex-wrap gap-2 border-t pt-3">
            {message.can_resolve &&
              (message.status === "open" ? (
                <Button
                  variant="outline"
                  data-testid="contact-resolve"
                  disabled={busy}
                  className="h-11"
                  onClick={() =>
                    void act(() => setContactMessageStatus(id, "resolved"), "contact.resolved")
                  }
                >
                  <CheckCircle2 />
                  {t("contact.resolve")}
                </Button>
              ) : (
                <Button
                  variant="outline"
                  data-testid="contact-reopen"
                  disabled={busy}
                  className="h-11"
                  onClick={() =>
                    void act(() => setContactMessageStatus(id, "open"), "contact.reopened")
                  }
                >
                  <RotateCcw />
                  {t("contact.reopen")}
                </Button>
              ))}
            {message.can_delete && (
              <Button
                variant="ghost"
                data-testid="contact-delete"
                disabled={busy}
                className="h-11"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 />
                {t("contact.delete")}
              </Button>
            )}
          </div>
        </div>
      )}
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent data-testid="contact-delete-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("contact.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(message?.mine ? "contact.deleteTextSender" : "contact.deleteTextTeam")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="contact-delete-cancel">
              {t("common.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              data-testid="contact-delete-confirm"
              onClick={() =>
                void act(() => deleteContactMessage(id), "contact.deleted").then(
                  (ok) => ok && onClose(),
                )
              }
            >
              {t("contact.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </EventDialog>
  );
}
