import { useTranslation } from "react-i18next";
import { Eye } from "lucide-react";
import { Badge } from "@/components/ui/badge";

/** Marks a public event: shown to followers and on the website (signed-out /events pages). */
export function PublicBadge() {
  const { t } = useTranslation();
  return (
    <Badge data-testid="event-public-badge" variant="outline" className="gap-1">
      <Eye className="size-3.5" aria-hidden />
      {t("events.public")}
    </Badge>
  );
}
