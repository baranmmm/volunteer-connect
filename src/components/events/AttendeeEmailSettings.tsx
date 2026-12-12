import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  getEventEmailSettings,
  setEventEmailSettings,
  type EventEmailSettings,
} from "@/lib/event-managers.functions";
import { translateError } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

type Setting = keyof EventEmailSettings;
/** The switches in order: the setting, its test id and its texts (label, help, on/off toasts). */
const SWITCHES: { key: Setting; id: string; text: string }[] = [
  { key: "reminders_enabled", id: "attendees-reminders-switch", text: "reminders" },
  { key: "thank_you_email_enabled", id: "attendees-thank-you-switch", text: "thankYou" },
  { key: "no_show_email_enabled", id: "attendees-no-show-switch", text: "noShowEmail" },
];

/**
 * Organisers: the emails attendees get for this event: reminders (2 days before and on the morning), the thank-you
 * after the event (checked in) and "Sorry we missed you" (no-shows).
 */
export function AttendeeEmailSettings({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const fetchSettings = useServerFn(getEventEmailSettings),
    saveSettings = useServerFn(setEventEmailSettings);
  const key = ["event-email-settings", eventId];
  const settings = useQuery({
    queryKey: key,
    queryFn: () => fetchSettings({ data: { eventId } }),
    staleTime: 60000,
  });
  const [busy, setBusy] = useState(false);

  async function set(setting: Setting, text: string, on: boolean) {
    setBusy(true);
    try {
      const next = await saveSettings({ data: { eventId, settings: { [setting]: on } } });
      qc.setQueryData(key, next);
      toast.success(t(`attendees.${text}${on ? "On" : "Off"}`));
    } catch (e) {
      toast.error(translateError(e));
    } finally {
      setBusy(false);
    }
  }

  if (!settings.data) return null;
  const data = settings.data;
  return (
    <section
      data-testid="attendees-email-settings"
      aria-labelledby="attendees-email-settings-title"
      className="space-y-3 rounded-lg border p-4"
    >
      <h2 id="attendees-email-settings-title" className="text-lg font-semibold">
        {t("attendees.emailsTitle")}
      </h2>
      {SWITCHES.map((s) => (
        <div key={s.key} className="flex items-start justify-between gap-4">
          <div className="space-y-0.5">
            <Label htmlFor={s.id}>{t(`attendees.${s.text}`)}</Label>
            <p className="text-sm text-muted-foreground">{t(`attendees.${s.text}Help`)}</p>
          </div>
          <Switch
            id={s.id}
            data-testid={s.id}
            checked={data[s.key]}
            disabled={busy}
            onCheckedChange={(on) => void set(s.key, s.text, on)}
          />
        </div>
      ))}
    </section>
  );
}
