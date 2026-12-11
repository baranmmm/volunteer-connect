import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { getEventEmailSettings, setEventEmailSettings } from "@/lib/event-managers.functions";
import { translateError } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

/** Organisers: the emails attendees get for this event (reminders 2 days before and on the morning). */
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

  async function setReminders(on: boolean) {
    setBusy(true);
    try {
      const next = await saveSettings({ data: { eventId, settings: { reminders_enabled: on } } });
      qc.setQueryData(key, next);
      toast.success(t(on ? "attendees.remindersOn" : "attendees.remindersOff"));
    } catch (e) {
      toast.error(translateError(e));
    } finally {
      setBusy(false);
    }
  }

  if (!settings.data) return null;
  return (
    <section
      data-testid="attendees-email-settings"
      aria-labelledby="attendees-email-settings-title"
      className="space-y-2 rounded-lg border p-4"
    >
      <h2 id="attendees-email-settings-title" className="text-lg font-semibold">
        {t("attendees.emailsTitle")}
      </h2>
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-0.5">
          <Label htmlFor="attendees-reminders-switch">{t("attendees.reminders")}</Label>
          <p className="text-sm text-muted-foreground">{t("attendees.remindersHelp")}</p>
        </div>
        <Switch
          id="attendees-reminders-switch"
          data-testid="attendees-reminders-switch"
          checked={settings.data.reminders_enabled}
          disabled={busy}
          onCheckedChange={(on) => void setReminders(on)}
        />
      </div>
    </section>
  );
}
