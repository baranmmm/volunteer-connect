import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  CheckCircle2,
  Flag,
  LogOut,
  Mail,
  RotateCcw,
  Search,
  Send,
  Trash2,
  UserPlus,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useDebounced } from "@/lib/use-debounced";
import { deleteContactMessage, setContactMessageStatus } from "@/lib/contact-messages";
import { formatDate, translateError } from "@/lib/i18n";
import {
  MESSAGE_LIMITS,
  addConversationMembers,
  blockUser,
  conversationTitle,
  deleteMessage,
  hideConversation,
  leaveConversation,
  markConversationRead,
  personName,
  reportMessage,
  sendMessage,
  setConversationMuted,
  startConversation,
  useConversation,
  useMessagePeople,
  useMessagesRefresh,
  validateMessage,
  validateNote,
  type Conversation,
  type ConversationItem,
  type Message,
} from "@/lib/messages";
import { isFollowerRoles } from "@/lib/roles";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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

const when = (at: string) => formatDate(at, { dateStyle: "medium", timeStyle: "short" });

/** "Open" (waiting for the branch team or for the sender) or "Resolved", for a Contact us thread. */
export function ContactStateBadge({ item }: { item: ConversationItem }) {
  const { t } = useTranslation();
  if (item.kind !== "contact" || !item.status) return null;
  const state =
    item.status === "resolved"
      ? "resolved"
      : item.waiting_on === "team"
        ? "waiting_team"
        : "answered";
  return (
    <Badge
      data-testid="contact-message-status"
      data-status={item.status}
      data-waiting-on={item.waiting_on}
      variant={
        state === "resolved" ? "outline" : state === "waiting_team" ? "secondary" : "default"
      }
    >
      {t(`contact.status.${state}`)}
    </Badge>
  );
}

/** One inbox row: people (or the Contact us subject), last message, time and an unread dot. */
export function ConversationRow({ item }: { item: ConversationItem }) {
  const { t } = useTranslation();
  const deleted = t("messages.deletedUser");
  const title = conversationTitle(item, deleted);
  const last = item.last;
  const preview = !last
    ? ""
    : last.deleted
      ? t("messages.messageDeleted")
      : last.mine
        ? t("messages.you", { text: last.preview ?? "" })
        : item.is_group || item.kind === "contact"
          ? `${personName(last.sender_name, deleted)}: ${last.preview ?? ""}`
          : (last.preview ?? "");
  const unread = item.unread > 0;
  return (
    <li>
      <Link
        to="/messages/$id"
        params={{ id: item.id }}
        data-testid="messages-row"
        data-conversation-id={item.id}
        data-kind={item.kind}
        data-unread={unread}
        className={cn(
          "flex min-h-16 items-start gap-3 rounded-xl border bg-card p-3 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          unread && "border-primary/40",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "mt-2 size-2.5 shrink-0 rounded-full",
            unread ? "bg-primary" : "bg-transparent",
          )}
        />
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex flex-wrap items-center gap-2">
            <span
              data-testid="messages-row-title"
              className={cn("min-w-0 truncate", unread ? "font-semibold" : "font-medium")}
            >
              {title}
            </span>
            {item.kind === "contact" && (
              <Badge variant="secondary" data-testid="messages-row-contact-label">
                {t("messages.contactLabel")}
                {item.side === "team" && item.branch ? ` · ${item.branch}` : ""}
              </Badge>
            )}
            {item.muted && (
              <BellOff className="size-4 text-muted-foreground" aria-label={t("messages.muted")} />
            )}
          </span>
          {item.kind === "contact" && item.side === "team" && (
            <span className="block truncate text-sm text-muted-foreground">
              {personName(item.members[0]?.name, deleted)}
            </span>
          )}
          <span
            data-testid="messages-row-preview"
            className={cn(
              "block truncate text-sm",
              unread ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {preview}
          </span>
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">
          <time dateTime={item.last_at}>{formatDate(item.last_at, { dateStyle: "short" })}</time>
          {unread && (
            <span className="sr-only">{t("messages.unread", { count: item.unread })}</span>
          )}
        </span>
      </Link>
    </li>
  );
}

/** A searchable list of the people the caller may write to (name and role only), with checkboxes. */
function PeoplePicker({
  selected,
  onChange,
  exclude = [],
  max,
}: {
  selected: string[];
  onChange: (ids: string[]) => void;
  exclude?: string[];
  max: number;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const query = useMessagePeople(useDebounced(search.trim()), true);
  const [names, setNames] = useState<Record<string, string>>({});
  const people = (query.data ?? []).filter((p) => !exclude.includes(p.id));
  const toggle = (id: string, name: string) => {
    setNames((n) => ({ ...n, [id]: name }));
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  };
  return (
    <div className="space-y-2">
      <Label htmlFor="messages-people-search">{t("messages.people.search")}</Label>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          id="messages-people-search"
          data-testid="messages-people-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-11 pl-9"
          autoComplete="off"
        />
      </div>
      {selected.length > 0 && (
        <ul aria-label={t("messages.people.selected")} className="flex flex-wrap gap-2">
          {selected.map((id) => (
            <li key={id}>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                data-testid="messages-people-chip"
                data-user-id={id}
                aria-label={t("messages.people.remove", { name: names[id] ?? "" })}
                onClick={() => onChange(selected.filter((x) => x !== id))}
              >
                {names[id] ?? "…"} ×
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="max-h-64 overflow-y-auto rounded-xl border">
        {query.isLoading ? (
          <p className="p-3 text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : people.length === 0 ? (
          <p data-testid="messages-people-empty" className="p-3 text-sm text-muted-foreground">
            {t("messages.people.empty")}
          </p>
        ) : (
          <ul>
            {people.map((p) => {
              const checked = selected.includes(p.id);
              const full = !checked && selected.length >= max;
              return (
                <li key={p.id}>
                  <label
                    data-testid="messages-person"
                    data-user-id={p.id}
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center gap-3 border-b px-3 py-2 last:border-b-0 hover:bg-muted",
                      full && "cursor-not-allowed opacity-60",
                    )}
                  >
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={checked}
                      disabled={full}
                      onChange={() => toggle(p.id, p.name)}
                    />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {t(`common.roles.${p.role}`, { defaultValue: p.role })}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("messages.people.limit", { max: MESSAGE_LIMITS.people })}
      </p>
    </div>
  );
}

/** A message box with a counter; Ctrl/Cmd+Enter sends. */
function Composer({
  id,
  label,
  value,
  onChange,
  onSubmit,
  error,
  rows = 3,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  onSubmit?: () => void;
  error: string | null;
  rows?: number;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="sr-only">
        {label}
      </Label>
      <Textarea
        id={id}
        data-testid={`${id}-input`}
        value={value}
        rows={rows}
        maxLength={MESSAGE_LIMITS.body}
        placeholder={label}
        aria-invalid={!!error}
        aria-describedby={`${id}-count`}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && onSubmit) {
            e.preventDefault();
            onSubmit();
          }
        }}
      />
      <p id={`${id}-count`} className="text-xs text-muted-foreground">
        {t("contact.counter", { count: value.length, max: MESSAGE_LIMITS.body })}
      </p>
      {error && (
        <p role="alert" data-testid={`${id}-error`} className="text-sm text-destructive">
          {t(error)}
        </p>
      )}
    </div>
  );
}

/** New message: choose people (one, or a group of up to 20 with you) and write the first message. */
export function NewMessageDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const refresh = useMessagesRefresh();
  const [selected, setSelected] = useState<string[]>([]);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (selected.length === 0) return setError("messages.errors.choose");
    const found = validateMessage(body);
    setError(found);
    if (found) return;
    setBusy(true);
    try {
      const id = await startConversation(selected, body);
      await refresh();
      setSelected([]);
      setBody("");
      onClose();
      if (id) void navigate({ to: "/messages/$id", params: { id } });
    } catch (err) {
      toast.error(translateError(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <EventDialog
      open={open}
      onClose={onClose}
      title={t("messages.new")}
      testId="messages-new-dialog"
    >
      <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
        <PeoplePicker selected={selected} onChange={setSelected} max={MESSAGE_LIMITS.people - 1} />
        <Composer
          id="messages-new-body"
          label={t("messages.write")}
          value={body}
          onChange={setBody}
          onSubmit={() => void submit()}
          error={error}
          rows={4}
        />
        <Button
          type="submit"
          data-testid="messages-new-send"
          disabled={busy}
          className="h-11 w-full sm:w-auto"
        >
          <Send />
          {t("messages.send")}
        </Button>
      </form>
    </EventDialog>
  );
}

/** Report one message: its text and the note go to the people who review reports. */
function ReportDialog({ message, onClose }: { message: Message | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useMessagesRefresh();
  useEffect(() => {
    setNote("");
    setError(null);
  }, [message?.id]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!message) return;
    const found = validateNote(note);
    setError(found);
    if (found) return;
    setBusy(true);
    try {
      await reportMessage(message.id, note);
      toast.success(t("messages.report.sent"));
      await refresh();
      onClose();
    } catch (err) {
      toast.error(translateError(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <EventDialog
      open={!!message}
      onClose={onClose}
      title={t("messages.report.title")}
      testId="messages-report-dialog"
    >
      <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
        <p className="text-sm text-muted-foreground">{t("messages.report.intro")}</p>
        {message && (
          <blockquote className="whitespace-pre-wrap rounded-xl border-l-4 bg-muted p-3 text-sm">
            {message.body}
          </blockquote>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="messages-report-note">{t("messages.report.note")} *</Label>
          <Textarea
            id="messages-report-note"
            data-testid="messages-report-note"
            value={note}
            rows={4}
            maxLength={MESSAGE_LIMITS.note}
            aria-required
            aria-invalid={!!error}
            onChange={(e) => setNote(e.target.value)}
          />
          {error && (
            <p
              role="alert"
              data-testid="messages-report-note-error"
              className="text-sm text-destructive"
            >
              {t(error)}
            </p>
          )}
        </div>
        <Button type="submit" data-testid="messages-report-submit" disabled={busy} className="h-11">
          <Flag />
          {t("messages.report.submit")}
        </Button>
      </form>
    </EventDialog>
  );
}

/** Add people to a group (its creator only). */
function AddPeopleDialog({
  conversation,
  onClose,
}: {
  conversation: Conversation | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const refresh = useMessagesRefresh();
  if (!conversation) return null;
  const exclude = conversation.members.map((m) => m.id).filter((x): x is string => !!x);
  const room = MESSAGE_LIMITS.people - 1 - conversation.members.length;
  async function save() {
    if (!conversation || selected.length === 0) return;
    setBusy(true);
    try {
      await addConversationMembers(conversation.id, selected);
      toast.success(t("messages.added", { count: selected.length }));
      await refresh();
      setSelected([]);
      onClose();
    } catch (err) {
      toast.error(translateError(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <EventDialog
      open
      onClose={onClose}
      title={t("messages.addPeople")}
      testId="messages-add-dialog"
    >
      <div className="space-y-4">
        <PeoplePicker
          selected={selected}
          onChange={setSelected}
          exclude={exclude}
          max={Math.max(room, 0)}
        />
        <Button
          type="button"
          data-testid="messages-add-save"
          disabled={busy || selected.length === 0}
          onClick={() => void save()}
          className="h-11"
        >
          <UserPlus />
          {t("messages.addPeople")}
        </Button>
      </div>
    </EventDialog>
  );
}

type Confirm = {
  title: string;
  body: string;
  action: string;
  testId: string;
  run: () => Promise<unknown>;
};

/** One conversation (direct or Contact us): header, actions, messages and the composer. */
export function ConversationView({ id }: { id: string }) {
  const { t } = useTranslation();
  const { roles } = useAuth();
  const navigate = useNavigate();
  const query = useConversation(id);
  const refresh = useMessagesRefresh();
  const c = query.data;
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reporting, setReporting] = useState<Message | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const deleted = t("messages.deletedUser");
  const follower = isFollowerRoles(roles);

  // Opening (and every new message while open) marks the conversation and its notices read.
  const unread = c?.unread ?? 0;
  useEffect(() => {
    if (!c || unread === 0) return;
    void markConversationRead(c.id)
      .then(refresh)
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c?.id, unread, c?.last_at]);
  const count = c?.messages.length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [count]);

  async function act(run: () => Promise<unknown>, success: string, after?: () => void) {
    setBusy(true);
    try {
      await run();
      toast.success(t(success));
      await refresh();
      after?.();
    } catch (err) {
      toast.error(translateError(err));
    } finally {
      setBusy(false);
    }
  }
  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (!c) return;
    const found = validateMessage(body);
    setError(found);
    if (found) return;
    setBusy(true);
    try {
      await sendMessage(c.id, body);
      setBody("");
      await refresh();
    } catch (err) {
      toast.error(translateError(err));
    } finally {
      setBusy(false);
    }
  }

  if (query.isLoading) return <p className="text-muted-foreground">{t("common.loading")}</p>;
  if (query.isError)
    return (
      <div role="alert" className="space-y-2">
        <p className="text-destructive">{t("messages.loadError")}</p>
        <Button variant="outline" onClick={() => void query.refetch()}>
          {t("common.retry")}
        </Button>
      </div>
    );
  if (!c)
    return (
      <div data-testid="messages-not-found" className="space-y-3">
        <p className="text-muted-foreground">{t("messages.notFound")}</p>
        <BackLink />
      </div>
    );

  const contact = c.kind === "contact";
  const team = contact && c.side === "team";
  const other = !c.is_group && !contact ? c.members[0] : undefined;
  const title = conversationTitle(c, deleted);
  const canWrite = contact ? true : !follower && c.members.length > 0;
  const toList = () => void navigate({ to: "/messages" });
  const actions: ReactNode[] = [];
  actions.push(
    <Button
      key="mute"
      variant="outline"
      size="sm"
      data-testid="messages-mute"
      data-muted={c.muted}
      disabled={busy}
      onClick={() =>
        void act(
          () => setConversationMuted(c.id, !c.muted),
          c.muted ? "messages.unmutedToast" : "messages.mutedToast",
        )
      }
    >
      {c.muted ? <Bell /> : <BellOff />}
      {t(c.muted ? "messages.unmute" : "messages.mute")}
    </Button>,
  );
  if (c.can_add)
    actions.push(
      <Button
        key="add"
        variant="outline"
        size="sm"
        data-testid="messages-add-people"
        onClick={() => setAdding(true)}
      >
        <UserPlus />
        {t("messages.addPeople")}
      </Button>,
    );
  if (other?.id) {
    const otherId = other.id;
    actions.push(
      <Button
        key="block"
        variant="outline"
        size="sm"
        data-testid="messages-block"
        data-blocked={other.blocked}
        disabled={busy}
        onClick={() =>
          other.blocked
            ? void act(() => blockUser(otherId, false), "messages.unblockedToast")
            : setConfirm({
                title: t("messages.blockTitle", { name: personName(other.name, deleted) }),
                body: t("messages.blockBody"),
                action: t("messages.block"),
                testId: "messages-block-confirm",
                run: () => act(() => blockUser(otherId, true), "messages.blockedToast"),
              })
        }
      >
        <Ban />
        {t(other.blocked ? "messages.unblock" : "messages.block")}
      </Button>,
    );
  }
  if (team && c.can_resolve)
    actions.push(
      c.status === "resolved" ? (
        <Button
          key="reopen"
          variant="outline"
          size="sm"
          data-testid="contact-reopen"
          disabled={busy}
          onClick={() => void act(() => setContactMessageStatus(c.id, "open"), "contact.reopened")}
        >
          <RotateCcw />
          {t("contact.reopen")}
        </Button>
      ) : (
        <Button
          key="resolve"
          variant="outline"
          size="sm"
          data-testid="contact-resolve"
          disabled={busy}
          onClick={() =>
            void act(() => setContactMessageStatus(c.id, "resolved"), "contact.resolved")
          }
        >
          <CheckCircle2 />
          {t("contact.resolve")}
        </Button>
      ),
    );
  if (c.can_leave)
    actions.push(
      <Button
        key="leave"
        variant="outline"
        size="sm"
        data-testid="messages-leave"
        onClick={() =>
          setConfirm({
            title: t("messages.leaveTitle"),
            body: t("messages.leaveBody"),
            action: t("messages.leave"),
            testId: "messages-leave-confirm",
            run: () => act(() => leaveConversation(c.id), "messages.leftToast", toList),
          })
        }
      >
        <LogOut />
        {t("messages.leave")}
      </Button>,
    );
  if (!contact || c.can_delete)
    actions.push(
      <Button
        key="delete"
        variant="outline"
        size="sm"
        data-testid="messages-delete-conversation"
        className="text-destructive"
        onClick={() =>
          setConfirm(
            contact
              ? {
                  title: t("contact.deleteTitle"),
                  body: t(team ? "contact.deleteTextTeam" : "contact.deleteTextSender"),
                  action: t("contact.delete"),
                  testId: "messages-delete-confirm",
                  run: () => act(() => deleteContactMessage(c.id), "contact.deleted", toList),
                }
              : {
                  title: t("messages.deleteTitle"),
                  body: t("messages.deleteBody"),
                  action: t("messages.delete"),
                  testId: "messages-delete-confirm",
                  run: () => act(() => hideConversation(c.id), "messages.deletedToast", toList),
                },
          )
        }
      >
        <Trash2 />
        {t("messages.delete")}
      </Button>,
    );

  return (
    <div
      data-testid="messages-conversation"
      data-conversation-id={c.id}
      data-kind={c.kind}
      className="space-y-4"
    >
      <BackLink />
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1
            data-testid="messages-conversation-title"
            className="min-w-0 break-words text-2xl font-bold"
          >
            {title}
          </h1>
          {contact && <Badge variant="secondary">{t("messages.contactLabel")}</Badge>}
          <ContactStateBadge item={c} />
        </div>
        {contact ? (
          <p className="text-sm text-muted-foreground">
            {team
              ? t("messages.contactFrom", {
                  name: personName(c.sender_name, deleted),
                  branch: c.branch ?? "",
                })
              : t("messages.contactTo", { branch: c.branch ?? "" })}
          </p>
        ) : (
          <p data-testid="messages-conversation-members" className="text-sm text-muted-foreground">
            {c.members
              .map(
                (m) =>
                  `${personName(m.name, deleted)}${m.role ? ` (${t(`common.roles.${m.role}`, { defaultValue: m.role })})` : ""}`,
              )
              .join(" · ")}
          </p>
        )}
        {team && c.sender_email && (
          <p className="flex items-center gap-2 text-sm">
            <Mail className="size-4 text-muted-foreground" aria-hidden />
            <a
              data-testid="contact-thread-sender-email"
              href={`mailto:${c.sender_email}`}
              className="underline"
            >
              {c.sender_email}
            </a>
          </p>
        )}
        <div className="flex flex-wrap gap-2">{actions}</div>
      </header>

      <ol aria-label={t("messages.list")} data-testid="messages-list" className="space-y-3">
        {c.messages.length === 0 && (
          <li className="text-sm text-muted-foreground" data-testid="messages-list-empty">
            {t("messages.noMessages")}
          </li>
        )}
        {c.messages.map((m) => (
          <MessageBubble
            key={m.id}
            message={m}
            contact={contact}
            onDelete={() =>
              setConfirm({
                title: t("messages.deleteMessageTitle"),
                body: t("messages.deleteMessageBody"),
                action: t("messages.delete"),
                testId: "messages-item-delete-confirm",
                run: () => act(() => deleteMessage(m.id), "messages.messageDeletedToast"),
              })
            }
            onReport={() => setReporting(m)}
          />
        ))}
      </ol>
      <div ref={end} />

      {canWrite ? (
        <form
          data-testid="messages-composer"
          onSubmit={(e) => void send(e)}
          noValidate
          className="sticky bottom-24 space-y-2 rounded-2xl border bg-card p-3 lg:bottom-4"
        >
          <Composer
            id="messages-composer"
            label={t("messages.write")}
            value={body}
            onChange={setBody}
            onSubmit={() => void send()}
            error={error}
          />
          <Button
            type="submit"
            data-testid="messages-composer-send"
            disabled={busy}
            className="h-11"
          >
            <Send />
            {t("messages.send")}
          </Button>
        </form>
      ) : (
        <p data-testid="messages-read-only" className="text-sm text-muted-foreground">
          {t("messages.readOnly")}
        </p>
      )}

      <ReportDialog message={reporting} onClose={() => setReporting(null)} />
      {adding && <AddPeopleDialog conversation={c} onClose={() => setAdding(false)} />}
      <AlertDialog open={!!confirm} onOpenChange={(v) => !v && setConfirm(null)}>
        <AlertDialogContent data-testid="messages-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirm?.body}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              data-testid={confirm?.testId}
              onClick={() => {
                const run = confirm?.run;
                setConfirm(null);
                void run?.();
              }}
            >
              {confirm?.action}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function BackLink() {
  const { t } = useTranslation();
  return (
    <Button asChild variant="ghost" className="-ml-3 h-11">
      <Link to="/messages" data-testid="messages-back">
        <ArrowLeft />
        {t("messages.back")}
      </Link>
    </Button>
  );
}

function MessageBubble({
  message: m,
  contact,
  onDelete,
  onReport,
}: {
  message: Message;
  contact: boolean;
  onDelete: () => void;
  onReport: () => void;
}) {
  const { t } = useTranslation();
  const name = m.mine
    ? t("messages.me")
    : contact && m.from_team && !m.sender_name
      ? t("messages.branchTeam")
      : personName(m.sender_name, t("messages.deletedUser"));
  return (
    <li
      data-testid="messages-item"
      data-message-id={m.id}
      data-mine={m.mine}
      data-deleted={m.deleted}
      data-from-team={m.from_team}
      className={cn("flex", m.mine ? "justify-end" : "justify-start")}
    >
      <div
        className={cn(
          "max-w-[85%] space-y-1 rounded-2xl px-3 py-2",
          m.mine ? "bg-primary text-primary-foreground" : "border bg-card",
        )}
      >
        <p
          className={cn("text-xs", m.mine ? "text-primary-foreground/80" : "text-muted-foreground")}
        >
          <span data-testid="messages-item-sender">{name}</span>
          {contact && m.from_team && !m.mine && ` · ${t("messages.branchTeam")}`} ·{" "}
          <time dateTime={m.at}>{when(m.at)}</time>
        </p>
        {m.deleted ? (
          <p data-testid="messages-item-deleted" className="italic opacity-80">
            {t("messages.messageDeleted")}
          </p>
        ) : (
          <p data-testid="messages-item-body" className="whitespace-pre-wrap break-words">
            {m.body}
          </p>
        )}
        {(m.can_delete || m.can_report) && (
          <div className="flex justify-end gap-1">
            {m.can_delete && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                data-testid="messages-item-delete"
                className={cn(
                  "h-8 px-2",
                  m.mine && "text-primary-foreground hover:text-foreground",
                )}
                onClick={onDelete}
              >
                <Trash2 />
                {t("messages.delete")}
              </Button>
            )}
            {m.can_report && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                data-testid="messages-item-report"
                className="h-8 px-2"
                onClick={onReport}
              >
                <Flag />
                {t("messages.report.action")}
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
