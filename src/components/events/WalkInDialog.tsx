import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { UserPlus } from "lucide-react";
import { addWalkIn, listBranchNames } from "@/lib/event-managers.functions";
import { translateError } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { selectClass } from "@/components/tasks/task-display";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const PLACES = Array.from({ length: 10 }, (_, i) => i + 1);

/**
 * "Add walk-in" on the attendees page (once check-in is open): someone who came without booking. Name, optional email
 * and phone, places (or tickets per type) and "Keep me informed" (needs an email; they get a confirmation email).
 * Test ids: `attendees-add-walk-in`, `walk-in-dialog`, `walk-in-name`, `-email`, `-phone`, `-places`, `-ticket`
 * (data-ticket-type-id), `-keep-informed`, `-branch`, `-error`, `-submit`.
 */
export function WalkInDialog({
  eventId,
  national,
  ticketTypes,
  onAdded,
}: {
  eventId: string;
  /** National events ask which branch's events they want to hear about. */
  national: boolean;
  ticketTypes: { id: string; name: string }[];
  onAdded: () => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const ids = useId();
  const add = useServerFn(addWalkIn),
    branchesFn = useServerFn(listBranchNames);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(""),
    [email, setEmail] = useState(""),
    [phone, setPhone] = useState(""),
    [places, setPlaces] = useState(1),
    [tickets, setTickets] = useState<Record<string, number>>({}),
    [keep, setKeep] = useState(false),
    [branch, setBranch] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const branches = useQuery({
    queryKey: ["branch-names"],
    queryFn: () => branchesFn(),
    enabled: open && national && keep,
    staleTime: 5 * 60_000,
  });
  const withTickets = ticketTypes.length > 0;
  const total = withTickets ? Object.values(tickets).reduce((a, b) => a + b, 0) : places;

  function reset() {
    setName("");
    setEmail("");
    setPhone("");
    setPlaces(1);
    setTickets({});
    setKeep(false);
    setBranch("");
    setError("");
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError(t("walkIn.errors.name"));
    if (withTickets && total === 0) return setError(t("tickets.errors.choose"));
    if (total > 10) return setError(t("guest.errors.places"));
    if (keep && !email.trim()) return setError(t("walkIn.errors.emailForUpdates"));
    if (keep && national && !branch) return setError(t("subscribe.branchRequired"));
    setBusy(true);
    setError("");
    try {
      await add({
        data: {
          eventId,
          name: name.trim(),
          ...(email.trim() ? { email: email.trim() } : {}),
          ...(phone.trim() ? { phone: phone.trim() } : {}),
          ...(withTickets ? { tickets } : { places }),
          keepInformed: keep,
          ...(keep && national && branch ? { keepInformedBranchId: branch } : {}),
        },
      });
      toast.success(t("walkIn.added", { name: name.trim() }));
      reset();
      setOpen(false);
      await onAdded();
    } catch (err) {
      setError(translateError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        variant="outline"
        className="h-11"
        data-testid="attendees-add-walk-in"
        onClick={() => setOpen(true)}
      >
        <UserPlus aria-hidden />
        {t("walkIn.add")}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) reset();
        }}
      >
        <DialogContent data-testid="walk-in-dialog" className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("walkIn.title")}</DialogTitle>
            <DialogDescription>{t("walkIn.hint")}</DialogDescription>
          </DialogHeader>
          <form noValidate className="space-y-4" onSubmit={(e) => void submit(e)}>
            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-name`}>{t("walkIn.name")} *</Label>
              <Input
                id={`${ids}-name`}
                data-testid="walk-in-name"
                className="h-11"
                autoComplete="off"
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${ids}-email`}>{t("walkIn.email")}</Label>
                <Input
                  id={`${ids}-email`}
                  data-testid="walk-in-email"
                  type="email"
                  className="h-11"
                  autoComplete="off"
                  maxLength={254}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${ids}-phone`}>{t("walkIn.phone")}</Label>
                <Input
                  id={`${ids}-phone`}
                  data-testid="walk-in-phone"
                  type="tel"
                  className="h-11"
                  autoComplete="off"
                  maxLength={40}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>
            </div>
            {withTickets ? (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">{t("walkIn.tickets")}</legend>
                {ticketTypes.map((type) => (
                  <div key={type.id} className="flex items-center justify-between gap-3">
                    <Label htmlFor={`${ids}-ticket-${type.id}`} className="min-w-0 break-words">
                      {type.name}
                    </Label>
                    <select
                      id={`${ids}-ticket-${type.id}`}
                      data-testid="walk-in-ticket"
                      data-ticket-type-id={type.id}
                      className={`${selectClass} w-24`}
                      value={tickets[type.id] ?? 0}
                      onChange={(e) =>
                        setTickets({ ...tickets, [type.id]: Number(e.target.value) })
                      }
                    >
                      {[0, ...PLACES].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </fieldset>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor={`${ids}-places`}>{t("walkIn.places")}</Label>
                <select
                  id={`${ids}-places`}
                  data-testid="walk-in-places"
                  className={`${selectClass} w-24`}
                  value={places}
                  onChange={(e) => setPlaces(Number(e.target.value))}
                >
                  {PLACES.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="space-y-1">
              <div className="flex min-h-11 items-center gap-3">
                <Checkbox
                  id={`${ids}-keep`}
                  data-testid="walk-in-keep-informed"
                  checked={keep}
                  onCheckedChange={(c) => setKeep(c === true)}
                />
                <Label htmlFor={`${ids}-keep`}>{t("walkIn.keepInformed")}</Label>
              </div>
              <p className="text-xs text-muted-foreground">{t("walkIn.keepInformedHint")}</p>
            </div>
            {keep && national && (
              <div className="space-y-1.5">
                <Label htmlFor={`${ids}-branch`}>{t("guest.keepInformedBranch")}</Label>
                <select
                  id={`${ids}-branch`}
                  data-testid="walk-in-branch"
                  className={selectClass}
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                >
                  <option value="">{t("walkIn.chooseBranch")}</option>
                  {(branches.data ?? []).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {error && (
              <p role="alert" data-testid="walk-in-error" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="submit" className="h-11" data-testid="walk-in-submit" disabled={busy}>
                {busy ? t("common.saving") : t("walkIn.submit", { count: total })}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
