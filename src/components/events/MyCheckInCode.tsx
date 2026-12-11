import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { QrCode } from "lucide-react";
import { getMyCheckInCode } from "@/lib/registrations.functions";
import { checkInQrSvg } from "@/lib/check-in-qr";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** A check-in code drawn as a QR code (the SVG is drawn locally from the server's signed code; no user text). */
export function CheckInQrImage({ code, testId }: { code: string; testId: string }) {
  const { t } = useTranslation();
  return (
    <div
      data-testid={testId}
      data-code={code}
      role="img"
      aria-label={t("checkInQr.alt")}
      className="mx-auto w-full max-w-64 rounded-md bg-white p-2 [&_svg]:h-auto [&_svg]:w-full"
      dangerouslySetInnerHTML={{ __html: checkInQrSvg(code) }}
    />
  );
}

/** "Show my QR code": the member's check-in code for an in-person event they hold a place at. */
export function MyCheckInCode({ eventId, title }: { eventId: string; title: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const fetchCode = useServerFn(getMyCheckInCode);
  const code = useQuery({
    queryKey: ["my-check-in-code", eventId],
    queryFn: () => fetchCode({ data: { eventId } }),
    enabled: open,
    staleTime: 5 * 60000,
  });
  const value = code.data?.code;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="h-11 w-full sm:w-auto"
        data-testid="event-check-in-qr-button"
        onClick={() => setOpen(true)}
      >
        <QrCode className="size-4" aria-hidden />
        {t("checkInQr.show")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent data-testid="event-check-in-qr-dialog" className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("checkInQr.title")}</DialogTitle>
            <DialogDescription>{title}</DialogDescription>
          </DialogHeader>
          {value ? (
            <div className="space-y-3">
              <CheckInQrImage code={value} testId="event-check-in-qr" />
              <p className="text-center text-sm text-muted-foreground">
                {t(code.data?.status === "attended" ? "checkInQr.checkedIn" : "checkInQr.hint")}
              </p>
            </div>
          ) : code.isPending ? (
            <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
          ) : (
            <p
              data-testid="event-check-in-qr-unavailable"
              className="text-sm text-muted-foreground"
            >
              {t("checkInQr.unavailable")}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
