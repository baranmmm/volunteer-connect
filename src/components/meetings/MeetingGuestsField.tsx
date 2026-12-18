import { useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MAX_MEETING_GUESTS,
  validateMeetingGuest,
  type MeetingGuest,
  type MeetingGuestInput,
} from "@/lib/meetings";

/** A guest row in the form. `invited`: an invitation went to `sentEmail` (changing the address invites again). */
export type GuestDraft = {
  key: string;
  id?: string | undefined;
  name: string;
  organisation: string;
  email: string;
  sendInvite: boolean;
  invited: boolean;
  sentEmail: string | null;
};

let seq = 0;
const nextKey = () => `guest-${++seq}`;

export function initialGuests(list: readonly MeetingGuest[]): GuestDraft[] {
  return list.map((g) => ({
    key: g.id,
    id: g.id,
    name: g.name,
    organisation: g.organisation ?? "",
    email: g.email ?? "",
    sendInvite: false,
    invited: g.invited,
    sentEmail: g.invited ? (g.email ?? null) : null,
  }));
}

/** The guest list a save sends (the whole list: guests left out are removed). */
export function guestsInput(list: readonly GuestDraft[]): MeetingGuestInput[] {
  return list.map((g) => {
    const email = g.email.trim().toLowerCase();
    return {
      ...(g.id ? { id: g.id } : {}),
      name: g.name.trim(),
      organisation: g.organisation.trim() || null,
      email: email || null,
      ...(email && g.sendInvite && !guestStillInvited(g) ? { send_invite: true } : {}),
    };
  });
}

/** Already invited at this address: no box, "Invitation sent". */
export function guestStillInvited(g: GuestDraft) {
  return g.invited && !!g.sentEmail && g.sentEmail === g.email.trim().toLowerCase();
}

/**
 * "Add a person from outside": guests without an account (name required, organisation and email optional). Enter in
 * any field adds the row, like agenda items; each row can be removed. With an email, "Send them an email invitation"
 * (off by default) queues an invitation with the date, time, place or link and a calendar file. Guests have no account
 * and no access, and are never task assignees. Test ids: `${testId}` (section, data-count), `${testId}-name`,
 * `${testId}-organisation`, `${testId}-email`, `${testId}-add`, `${testId}-error`, `${testId}-row` (data-guest-name),
 * `${testId}-row-invite` (checkbox), `${testId}-row-invited`, `${testId}-row-remove`.
 */
export function MeetingGuestsField({
  testId,
  value,
  onChange,
  disabled,
}: {
  testId: string;
  value: GuestDraft[];
  onChange: (next: GuestDraft[]) => void;
  disabled?: boolean | undefined;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [organisation, setOrganisation] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const full = value.length >= MAX_MEETING_GUESTS;

  function add() {
    if (full) return;
    const problem = validateMeetingGuest({ name, email });
    if (problem) {
      setError(t(problem));
      return;
    }
    setError("");
    onChange([
      ...value,
      {
        key: nextKey(),
        name: name.trim(),
        organisation: organisation.trim().slice(0, 120),
        email: email.trim().toLowerCase(),
        sendInvite: false,
        invited: false,
        sentEmail: null,
      },
    ]);
    setName("");
    setOrganisation("");
    setEmail("");
  }
  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      add();
    }
  };
  const update = (key: string, patch: Partial<GuestDraft>) =>
    onChange(value.map((g) => (g.key === key ? { ...g, ...patch } : g)));

  return (
    <fieldset
      className="min-w-0 space-y-2 rounded-lg border p-3"
      disabled={disabled}
      data-testid={testId}
      data-count={value.length}
    >
      <legend className="px-1 text-sm font-medium">{t("meetings.guests.add")}</legend>
      <p className="text-xs text-muted-foreground">{t("meetings.guests.hint")}</p>
      {value.length > 0 && (
        <ul className="grid min-w-0 grid-cols-1 gap-1.5">
          {value.map((g) => {
            const invited = guestStillInvited(g);
            return (
              <li
                key={g.key}
                data-testid={`${testId}-row`}
                data-guest-name={g.name}
                className="min-w-0 space-y-1 rounded-md border px-3 py-1.5 text-sm"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <span className="font-medium">{g.name}</span>
                    {g.organisation && (
                      <span className="text-muted-foreground"> · {g.organisation}</span>
                    )}
                    {g.email && <span className="text-muted-foreground"> · {g.email}</span>}
                  </span>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="shrink-0"
                    data-testid={`${testId}-row-remove`}
                    aria-label={t("meetings.guests.remove", { name: g.name })}
                    onClick={() => onChange(value.filter((x) => x.key !== g.key))}
                  >
                    <X />
                  </Button>
                </div>
                {g.email &&
                  (invited ? (
                    <p
                      className="text-xs text-muted-foreground"
                      data-testid={`${testId}-row-invited`}
                    >
                      {t("meetings.guests.invited")}
                    </p>
                  ) : (
                    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm sm:min-h-8">
                      <input
                        type="checkbox"
                        className="size-4"
                        data-testid={`${testId}-row-invite`}
                        checked={g.sendInvite}
                        onChange={(e) => update(g.key, { sendInvite: e.target.checked })}
                      />
                      {t("meetings.guests.sendInvite")}
                    </label>
                  ))}
              </li>
            );
          })}
        </ul>
      )}
      <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${testId}-name`}>{t("meetings.guests.name")}</Label>
          <Input
            id={`${testId}-name`}
            data-testid={`${testId}-name`}
            value={name}
            maxLength={120}
            disabled={full}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={onEnter}
            aria-invalid={!!error}
            aria-describedby={error ? `${testId}-error` : undefined}
            className="h-11 min-w-0"
          />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${testId}-organisation`}>
            {t("meetings.guests.organisation")} {t("meetings.form.optional")}
          </Label>
          <Input
            id={`${testId}-organisation`}
            data-testid={`${testId}-organisation`}
            value={organisation}
            maxLength={120}
            disabled={full}
            onChange={(e) => setOrganisation(e.target.value)}
            onKeyDown={onEnter}
            className="h-11 min-w-0"
          />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${testId}-email`}>
            {t("meetings.guests.email")} {t("meetings.form.optional")}
          </Label>
          <Input
            id={`${testId}-email`}
            data-testid={`${testId}-email`}
            type="email"
            value={email}
            maxLength={254}
            disabled={full}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={onEnter}
            className="h-11 min-w-0"
          />
        </div>
      </div>
      <Button
        type="button"
        variant="outline"
        className="h-11"
        data-testid={`${testId}-add`}
        disabled={full || !name.trim()}
        onClick={add}
      >
        <Plus />
        {t("meetings.guests.addButton")}
      </Button>
      {error && (
        <p
          id={`${testId}-error`}
          data-testid={`${testId}-error`}
          role="alert"
          className="text-sm text-destructive"
        >
          {error}
        </p>
      )}
    </fieldset>
  );
}
