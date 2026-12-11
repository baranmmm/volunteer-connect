import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { CircleAlert, CircleCheck, CircleX, ScanLine, Users } from "lucide-react";
import { scanCheckIn, type ScanResult } from "@/lib/event-managers.functions";
import { extractCheckInCode } from "@/lib/check-in-qr";
import { formatDate, translateError } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TicketLinesText } from "./TicketPicker";
import { GroupCheckIn } from "./GroupCheckIn";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type Detector = { detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]> };
type DetectorCtor = new (o: { formats: string[] }) => Detector;

/** The same code scanned again within this time is ignored (the camera sees it many times a second). */
const REPEAT_MS = 4000;

/**
 * Scan mode on the attendees page: the phone camera reads attendees' QR codes (BarcodeDetector where the browser has
 * it, else jsQR, loaded only here) and checks them in; a typed code does the same without a camera. Each scan shows
 * success, already checked in, or not found. The server checks the code's signature and the right to check in.
 */
export function CheckInScanner({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button className="h-11" data-testid="attendees-scan-button" onClick={() => setOpen(true)}>
        <ScanLine aria-hidden />
        {t("checkInScan.button")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          data-testid="attendees-scan-dialog"
          className="max-h-[100dvh] max-w-md overflow-y-auto"
        >
          <DialogHeader>
            <DialogTitle>{t("checkInScan.title")}</DialogTitle>
            <DialogDescription>{t("checkInScan.hint")}</DialogDescription>
          </DialogHeader>
          {open && <ScannerBody eventId={eventId} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ScannerBody({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const scan = useServerFn(scanCheckIn);
  const video = useRef<HTMLVideoElement>(null);
  const [camera, setCamera] = useState<"starting" | "on" | "off">("starting");
  const [result, setResult] = useState<ScanResult | null>(null);
  const [scans, setScans] = useState(0);
  const [error, setError] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const last = useRef<{ code: string; at: number } | null>(null);
  const working = useRef(false);

  const submit = useCallback(
    async (raw: string, fromCamera: boolean) => {
      const code = extractCheckInCode(raw) ?? raw.trim();
      if (!code || working.current) return;
      const now = Date.now();
      if (fromCamera && last.current?.code === code && now - last.current.at < REPEAT_MS) return;
      last.current = { code, at: now };
      working.current = true;
      setBusy(true);
      setError("");
      try {
        const r = await scan({ data: { eventId, code } });
        setResult(r);
        setScans((n) => n + 1);
        if (r.result === "checked_in") {
          navigator.vibrate?.(120);
          // The table refreshes in the background: the next scan never waits for it.
          void qc.invalidateQueries({ queryKey: ["attendee-list", eventId] });
        }
      } catch (e) {
        setResult(null);
        setError(translateError(e));
      } finally {
        working.current = false;
        setBusy(false);
      }
    },
    [eventId, qc, scan],
  );

  // The camera: rear-facing, read a few times a second while the dialog is open.
  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let stopped = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera");
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
          audio: false,
        });
        if (stopped || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play().catch(() => undefined);
        setCamera("on");
        const Ctor = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
        const detector = Ctor ? new Ctor({ formats: ["qr_code"] }) : null;
        const jsQR = detector ? null : (await import("jsqr")).default;
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        timer = setInterval(() => {
          const v = video.current;
          if (!v || v.readyState < 2 || working.current) return;
          void (async () => {
            let text: string | null = null;
            if (detector) {
              const found = await detector.detect(v).catch(() => []);
              text = found[0]?.rawValue ?? null;
            } else if (jsQR && ctx && v.videoWidth) {
              canvas.width = v.videoWidth;
              canvas.height = v.videoHeight;
              ctx.drawImage(v, 0, 0);
              const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
              text = jsQR(img.data, img.width, img.height)?.data ?? null;
            }
            if (text) await submit(text, true);
          })();
        }, 250);
      } catch {
        if (!stopped) setCamera("off");
      }
    })();
    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [submit]);

  return (
    <div className="space-y-4">
      <div className="relative overflow-hidden rounded-lg bg-black">
        <video
          ref={video}
          data-testid="attendees-scan-video"
          className={cn("aspect-square w-full object-cover", camera !== "on" && "hidden")}
          muted
          playsInline
          aria-label={t("checkInScan.cameraLabel")}
        />
        {camera !== "on" && (
          <p
            data-testid="attendees-scan-camera-state"
            data-state={camera}
            className="p-6 text-center text-sm text-white"
          >
            {t(camera === "starting" ? "checkInScan.cameraStarting" : "checkInScan.cameraOff")}
          </p>
        )}
      </div>

      <div aria-live="polite" aria-atomic="true">
        {result && (
          <ResultCard
            key={scans}
            result={result}
            scan={scans}
            onGroupDone={(arrived) => {
              navigator.vibrate?.(120);
              void qc.invalidateQueries({ queryKey: ["attendee-list", eventId] });
              if (result.result === "group")
                setResult({
                  result: "checked_in",
                  name: result.name,
                  places: result.places,
                  checkedInAt: null,
                  checkedInBy: null,
                  tickets: result.tickets,
                  arrived,
                });
            }}
          />
        )}
        {error && (
          <p data-testid="attendees-scan-error" role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>

      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          // Cleared at once, so a code typed while this one is checked is never wiped.
          const code = typed;
          setTyped("");
          void submit(code, false);
        }}
      >
        <Label htmlFor="attendees-scan-code">{t("checkInScan.typeLabel")}</Label>
        <div className="flex gap-2">
          <Input
            id="attendees-scan-code"
            data-testid="attendees-scan-code-input"
            className="h-11"
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <Button
            type="submit"
            className="h-11"
            data-testid="attendees-scan-code-submit"
            disabled={busy || !typed.trim()}
          >
            {t("checkInScan.typeSubmit")}
          </Button>
        </div>
      </form>
    </div>
  );
}

function ResultCard({
  result,
  scan,
  onGroupDone,
}: {
  result: ScanResult;
  scan: number;
  onGroupDone: (arrived: number) => void;
}) {
  const { t } = useTranslation();
  const tone =
    result.result === "group"
      ? "border-primary bg-primary/5"
      : result.result === "checked_in"
        ? "border-emerald-600 bg-emerald-600/10"
        : result.result === "already"
          ? "border-amber-500 bg-amber-500/10"
          : "border-destructive bg-destructive/10";
  const Icon =
    result.result === "group"
      ? Users
      : result.result === "checked_in"
        ? CircleCheck
        : result.result === "already"
          ? CircleAlert
          : CircleX;
  return (
    <div
      data-testid="attendees-scan-result"
      data-result={result.result}
      data-scan={scan}
      data-reason={result.result === "not_found" ? result.reason : undefined}
      className={cn("flex gap-3 rounded-lg border-2 p-4", tone)}
    >
      <Icon className="mt-0.5 size-6 shrink-0" aria-hidden />
      <div className="min-w-0 space-y-1">
        <p className="text-lg font-semibold">{t(`checkInScan.result.${result.result}`)}</p>
        {result.name && (
          <p data-testid="attendees-scan-result-name" className="break-words font-medium">
            {result.name}
          </p>
        )}
        {result.result !== "not_found" && result.places > 1 && (
          <p className="text-sm" data-testid="attendees-scan-result-places">
            {result.result === "checked_in" && result.arrived !== undefined
              ? t("groupCheckIn.status", { arrived: result.arrived, places: result.places })
              : t("checkInScan.places", { count: result.places })}
          </p>
        )}
        {result.result !== "not_found" && (
          <TicketLinesText lines={result.tickets} testId="attendees-scan-result-tickets" />
        )}
        {result.result === "group" && (
          <GroupCheckIn
            registrationId={result.registrationId}
            places={result.places}
            arrived={result.arrived}
            people={result.people}
            onDone={onGroupDone}
          />
        )}
        {result.result === "already" && result.checkedInAt && (
          <p className="text-sm text-muted-foreground">
            {result.checkedInBy
              ? t("checkInScan.alreadyBy", {
                  time: formatDate(result.checkedInAt, { timeStyle: "short" }),
                  name: result.checkedInBy,
                })
              : t("checkInScan.alreadyAt", {
                  time: formatDate(result.checkedInAt, { timeStyle: "short" }),
                })}
          </p>
        )}
        {result.result === "not_found" && (
          <p className="text-sm">{t(`checkInScan.reason.${result.reason}`)}</p>
        )}
      </div>
    </div>
  );
}
