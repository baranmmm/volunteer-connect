import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { History, UserPlus, X } from "lucide-react";
import {
  listAttendeeShareHistory,
  listAttendeeShares,
  listShareCandidates,
  shareAttendeeList,
  unshareAttendeeList,
} from "@/lib/attendee-list.functions";
import { formatDate, translateError } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * "Share attendee list" (a branch event's Branch Managers): pick active volunteers or trustees of the branch, see who
 * has access, remove it; the history lists every share and removal. Shared people can view the list and answers and
 * check people in, until 7 days after the event; they get an in-app notice. Test ids: `attendees-sharing`,
 * `attendees-share-search`, `attendees-share-candidate` / `attendees-share` (data-user-id), `attendees-share-remove`,
 * `attendees-share-history-toggle`, `attendees-share-history-item`.
 */
export function AttendeeSharing({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const sharesFn = useServerFn(listAttendeeShares),
    candidatesFn = useServerFn(listShareCandidates),
    shareFn = useServerFn(shareAttendeeList),
    unshareFn = useServerFn(unshareAttendeeList),
    historyFn = useServerFn(listAttendeeShareHistory);
  const [search, setSearch] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [showHistory, setShowHistory] = useState(false);
  const sharesKey = ["attendee-shares", eventId];
  const shares = useQuery({ queryKey: sharesKey, queryFn: () => sharesFn({ data: { eventId } }) });
  const candidates = useQuery({
    queryKey: ["attendee-share-candidates", eventId, search.trim()],
    queryFn: () => candidatesFn({ data: { eventId, search: search.trim() } }),
    staleTime: 15000,
  });
  const history = useQuery({
    queryKey: ["attendee-share-history", eventId],
    queryFn: () => historyFn({ data: { eventId } }),
    enabled: showHistory,
  });
  async function run(fn: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError("");
    try {
      const next = await fn();
      qc.setQueryData(sharesKey, next);
      await Promise.all(
        [
          ["attendee-share-candidates", eventId],
          ["attendee-share-history", eventId],
        ].map((queryKey) => qc.invalidateQueries({ queryKey })),
      );
      toast.success(success);
    } catch (e) {
      setError(translateError(e));
    } finally {
      setBusy(false);
    }
  }
  const role = (r: "volunteer" | "trustee") => t(`attendees.sharing.roles.${r}`);
  return (
    <section
      data-testid="attendees-sharing"
      aria-labelledby="attendees-sharing-title"
      className="space-y-4 rounded-lg border p-4"
    >
      <div className="space-y-1">
        <h2 id="attendees-sharing-title" className="text-lg font-semibold">
          {t("attendees.sharing.title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("attendees.sharing.intro")}</p>
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-medium">{t("attendees.sharing.withAccess")}</h3>
        {shares.data && shares.data.length === 0 && (
          <p data-testid="attendees-share-none" className="text-sm text-muted-foreground">
            {t("attendees.sharing.none")}
          </p>
        )}
        <ul className="divide-y">
          {(shares.data ?? []).map((s) => (
            <li
              key={s.user_id}
              data-testid="attendees-share"
              data-user-id={s.user_id}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <div className="min-w-0 text-sm">
                <p className="break-words font-medium">
                  {s.name ?? t("registrations.anonymised")}{" "}
                  <span className="text-muted-foreground">· {role(s.role)}</span>
                </p>
                {s.ends_at && (
                  <p className="text-muted-foreground">
                    {t("attendees.sharing.until", { date: formatDate(s.ends_at) })}
                  </p>
                )}
              </div>
              <Button
                data-testid="attendees-share-remove"
                variant="outline"
                className="h-11"
                disabled={busy}
                aria-label={t("attendees.sharing.removeFor", { name: s.name ?? "" })}
                onClick={() =>
                  void run(
                    () => unshareFn({ data: { eventId, userId: s.user_id } }),
                    t("attendees.sharing.removed"),
                  )
                }
              >
                <X aria-hidden />
                {t("attendees.sharing.remove")}
              </Button>
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-2">
        <Label htmlFor="attendees-share-search">{t("attendees.sharing.addPerson")}</Label>
        <Input
          id="attendees-share-search"
          data-testid="attendees-share-search"
          type="search"
          value={search}
          maxLength={100}
          placeholder={t("attendees.sharing.searchPlaceholder")}
          onChange={(e) => setSearch(e.target.value)}
          className="h-11"
        />
        {candidates.data && candidates.data.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("attendees.sharing.noCandidates")}</p>
        )}
        <ul className="max-h-64 divide-y overflow-y-auto">
          {(candidates.data ?? []).map((c) => (
            <li
              key={c.id}
              data-testid="attendees-share-candidate"
              data-user-id={c.id}
              className="flex items-center justify-between gap-2 py-1"
            >
              <span className="min-w-0 break-words text-sm">
                {c.name ?? t("registrations.anonymised")}{" "}
                <span className="text-muted-foreground">· {role(c.role)}</span>
              </span>
              <Button
                data-testid="attendees-share-add"
                variant="outline"
                className="h-11"
                disabled={busy}
                aria-label={t("attendees.sharing.shareWith", { name: c.name ?? "" })}
                onClick={() =>
                  void run(
                    () => shareFn({ data: { eventId, userId: c.id } }),
                    t("attendees.sharing.shared"),
                  )
                }
              >
                <UserPlus aria-hidden />
                {t("attendees.sharing.share")}
              </Button>
            </li>
          ))}
        </ul>
      </div>
      {error && (
        <p role="alert" data-testid="attendees-sharing-error" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="space-y-2">
        <Button
          variant="ghost"
          className="h-11"
          data-testid="attendees-share-history-toggle"
          aria-expanded={showHistory}
          onClick={() => setShowHistory((v) => !v)}
        >
          <History aria-hidden />
          {t("attendees.sharing.history")}
        </Button>
        {showHistory && (
          <ul className="space-y-1 text-sm">
            {(history.data ?? []).length === 0 && !history.isLoading && (
              <li className="text-muted-foreground">{t("attendees.sharing.historyEmpty")}</li>
            )}
            {(history.data ?? []).map((h) => (
              <li
                key={`${h.user_id}-${h.granted_at}`}
                data-testid="attendees-share-history-item"
                data-user-id={h.user_id}
              >
                {t("attendees.sharing.historyShared", {
                  name: h.name ?? t("registrations.anonymised"),
                  by: h.granted_by_name ?? t("registrations.anonymised"),
                  date: formatDate(h.granted_at, { dateStyle: "medium", timeStyle: "short" }),
                })}
                {h.revoked_at && (
                  <span className="text-muted-foreground">
                    {" "}
                    {t("attendees.sharing.historyRemoved", {
                      by: h.revoked_by_name ?? t("registrations.anonymised"),
                      date: formatDate(h.revoked_at, { dateStyle: "medium", timeStyle: "short" }),
                    })}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
