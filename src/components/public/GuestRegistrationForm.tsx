import { useId, useState, type FormEvent } from "react";
import { useHydrated } from "@/lib/use-hydrated";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { MailCheck } from "lucide-react";
import { getGuestTicketOptions, registerGuest } from "@/lib/public-guest.functions";
import {
  bookingErrors,
  bookingPayload,
  bookingQuestions,
  hasBookingErrors,
  syncPeople,
  type PersonDraft,
  type TicketChoice,
} from "@/lib/tickets";
import { PeopleFields, TicketPicker } from "@/components/events/TicketPicker";
import { getPublicStructure } from "@/lib/public-events.functions";
import { translateError } from "@/lib/i18n";
import type { PublicEvent } from "@/lib/public-events";
import { answerErrors, answersPayload, type AnswerDrafts } from "@/lib/event-questions";
import { RegistrationQuestions } from "@/components/events/RegistrationQuestions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  EMAIL_PATTERN,
  Honeypot,
  TurnstileWidget,
  usePublicFormConfig,
  waitForMinFill,
} from "./form-protection";

type FieldErrors = Partial<Record<"name" | "email", string>>;

/**
 * Registration without an account (signed-out visitors, open or full events). The answer is always "check your
 * email": the confirmation link takes the seat (or a waitlist place), so nobody learns who is registered.
 */
export function GuestRegistrationForm({ event }: { event: PublicEvent }) {
  const hydrated = useHydrated();
  const { t, i18n } = useTranslation();
  const uid = useId();
  const config = usePublicFormConfig();
  const submit = useServerFn(registerGuest);
  const full = event.registration === "full";
  const maxPlaces = event.max_places ?? 1;
  // Per-person questions are asked for each named person (PeopleFields), never once per booking.
  const questions = bookingQuestions(event.questions ?? []);
  const fetchTickets = useServerFn(getGuestTicketOptions);
  const ticketOptions = useQuery({
    queryKey: ["guest-ticket-options", event.id],
    queryFn: () => fetchTickets({ data: { eventId: event.id } }),
    enabled: hydrated,
    staleTime: 30_000,
  });
  const booking =
    ticketOptions.data && (ticketOptions.data.types.length > 0 || ticketOptions.data.collect_names)
      ? ticketOptions.data
      : null;
  const withTypes = !!booking && booking.types.length > 0;
  const [name, setName] = useState(""),
    [email, setEmail] = useState(""),
    [phone, setPhone] = useState(""),
    [places, setPlaces] = useState(1),
    [keepInformed, setKeepInformed] = useState(false),
    [keepBranch, setKeepBranch] = useState(""),
    [branchError, setBranchError] = useState(""),
    [answers, setAnswers] = useState<AnswerDrafts>({}),
    [answerProblems, setAnswerProblems] = useState<Record<string, string>>({}),
    [choice, setChoice] = useState<TicketChoice>({}),
    [people, setPeople] = useState<PersonDraft[]>([]),
    [ticketProblems, setTicketProblems] = useState<ReturnType<typeof bookingErrors> | null>(null),
    [honeypot, setHoneypot] = useState(""),
    [token, setToken] = useState<string | null>(null),
    [resetSignal, setResetSignal] = useState(0),
    [errors, setErrors] = useState<FieldErrors>({}),
    [formError, setFormError] = useState(""),
    [busy, setBusy] = useState(false),
    [sentTo, setSentTo] = useState<string | null>(null);
  // A national event has no branch of its own: "Keep me informed" then asks which branch's events they want.
  const national = event.scope === "national";
  const fetchStructure = useServerFn(getPublicStructure);
  const structure = useQuery({
    queryKey: ["public-structure"],
    queryFn: () => fetchStructure(),
    enabled: national && keepInformed,
    staleTime: 600_000,
  });
  const siteKey = config.data?.turnstileSiteKey ?? null;
  const ids = {
    keepBranch: `${uid}-keep-branch`,
    name: `${uid}-name`,
    email: `${uid}-email`,
    phone: `${uid}-phone`,
    places: `${uid}-places`,
    keep: `${uid}-keep`,
    error: `${uid}-error`,
  };

  // One person per place: the tickets' total, or the places chosen when the event has no ticket types.
  const shownPeople = booking
    ? syncPeople(people, booking.types, choice, maxPlaces > 1 ? places : 1)
    : [];

  if (sentTo) {
    return (
      <section
        data-testid="guest-form-sent"
        aria-live="polite"
        className="space-y-3 rounded-2xl border bg-card p-5"
      >
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <MailCheck className="size-5 text-primary" aria-hidden />
          {t("guest.sentTitle")}
        </h2>
        <p className="text-sm">{t("guest.sentBody", { email: sentTo })}</p>
        <Button
          type="button"
          variant="outline"
          className="h-11"
          data-testid="guest-form-again"
          onClick={() => {
            setSentTo(null);
            setAnswers({});
            setChoice({});
            setPeople([]);
            setTicketProblems(null);
            setResetSignal((n) => n + 1);
          }}
        >
          {t("guest.again")}
        </Button>
      </section>
    );
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError("");
    const next: FieldErrors = {};
    if (!name.trim()) next.name = t("guest.errors.nameRequired");
    if (!EMAIL_PATTERN.test(email.trim())) next.email = t("guest.errors.emailInvalid");
    const missingBranch = national && keepInformed && !keepBranch;
    setBranchError(missingBranch ? t("subscribe.branchRequired") : "");
    setErrors(next);
    const problems = answerErrors(questions, answers);
    setAnswerProblems(problems);
    const ticketCheck = bookingErrors(booking, choice, shownPeople);
    setTicketProblems(ticketCheck);
    if (Object.keys(next).length || Object.keys(problems).length || hasBookingErrors(ticketCheck)) {
      if (!Object.keys(next).length) setFormError(t("eventQuestions.answerErrors.fix"));
      return;
    }
    if (missingBranch) return;
    if (!config.data) {
      setFormError(t("guest.errors.unavailable"));
      return;
    }
    if (siteKey && !token) {
      setFormError(t("guest.errors.verification"));
      return;
    }
    setBusy(true);
    try {
      await waitForMinFill(config.dataUpdatedAt);
      await submit({
        data: {
          eventId: event.id,
          name: name.trim(),
          email: email.trim(),
          ...(phone.trim() ? { phone: phone.trim() } : {}),
          places: withTypes ? 1 : maxPlaces > 1 ? places : 1,
          ...bookingPayload(booking, choice, shownPeople),
          keepInformed,
          ...(national && keepInformed && keepBranch ? { keepInformedBranchId: keepBranch } : {}),
          ...(questions.length ? { answers: answersPayload(questions, answers) } : {}),
          language: i18n.language?.startsWith("tr") ? "tr" : "en",
          honeypot,
          startedAt: config.data.formStamp,
          ...(token ? { turnstileToken: token } : {}),
        },
      });
      setSentTo(email.trim());
    } catch (err) {
      setFormError(translateError(err));
    } finally {
      setBusy(false);
      if (siteKey) setResetSignal((n) => n + 1);
    }
  };

  const recheck = (c: TicketChoice, p: PersonDraft[]) => {
    if (ticketProblems) setTicketProblems(bookingErrors(booking, c, p));
  };

  const describedBy = (field: keyof FieldErrors) =>
    errors[field] ? `${ids[field]}-error` : undefined;

  return (
    <section className="space-y-4 rounded-2xl border bg-card p-5" aria-labelledby={`${uid}-title`}>
      <div className="space-y-1">
        <h2 id={`${uid}-title`} className="text-lg font-semibold">
          {t(full ? "guest.waitlistTitle" : "guest.title")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t(full ? "guest.waitlistIntro" : "guest.intro")}
        </p>
      </div>
      <form
        data-testid="guest-form"
        method="post"
        data-state={full ? "full" : "open"}
        noValidate
        onSubmit={onSubmit}
        className="relative space-y-4"
      >
        <div className="space-y-1.5">
          <Label htmlFor={ids.name}>{t("guest.name")}</Label>
          <Input
            id={ids.name}
            data-testid="guest-form-name"
            autoComplete="name"
            maxLength={120}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={!!errors.name}
            aria-describedby={describedBy("name")}
            className="h-11"
          />
          {errors.name && (
            <p
              id={`${ids.name}-error`}
              data-testid="guest-form-name-error"
              className="text-sm text-destructive"
            >
              {errors.name}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={ids.email}>{t("guest.email")}</Label>
          <Input
            id={ids.email}
            data-testid="guest-form-email"
            type="email"
            autoComplete="email"
            inputMode="email"
            maxLength={254}
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!errors.email}
            aria-describedby={describedBy("email")}
            className="h-11"
          />
          {errors.email && (
            <p
              id={`${ids.email}-error`}
              data-testid="guest-form-email-error"
              className="text-sm text-destructive"
            >
              {errors.email}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={ids.phone}>{t("guest.phone")}</Label>
          <Input
            id={ids.phone}
            data-testid="guest-form-phone"
            type="tel"
            autoComplete="tel"
            maxLength={40}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="h-11"
          />
        </div>
        {withTypes && booking && (
          <TicketPicker
            options={booking}
            value={choice}
            onChange={(nextChoice) => {
              const nextPeople = syncPeople(people, booking.types, nextChoice, 1);
              setChoice(nextChoice);
              setPeople(nextPeople);
              recheck(nextChoice, nextPeople);
            }}
            error={ticketProblems?.tickets}
            disabled={busy}
          />
        )}
        {!withTypes && maxPlaces > 1 && (
          <div className="space-y-1.5">
            <Label htmlFor={ids.places}>{t("guest.places")}</Label>
            <select
              id={ids.places}
              data-testid="guest-form-places"
              value={places}
              onChange={(e) => setPlaces(Number(e.target.value))}
              className="block h-11 w-32 rounded-xl border border-input bg-background px-3 text-sm"
            >
              {Array.from({ length: maxPlaces }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
        )}
        {booking && (
          <PeopleFields
            options={booking}
            value={shownPeople}
            onChange={(nextPeople) => {
              setPeople(nextPeople);
              recheck(choice, nextPeople);
            }}
            errors={ticketProblems?.people ?? {}}
            disabled={busy}
          />
        )}
        <RegistrationQuestions
          questions={questions}
          value={answers}
          onChange={(next) => {
            setAnswers(next);
            if (Object.keys(answerProblems).length)
              setAnswerProblems(answerErrors(questions, next));
          }}
          errors={answerProblems}
          disabled={busy}
        />
        <div className="flex items-start gap-3">
          <Checkbox
            id={ids.keep}
            data-testid="guest-form-keep-informed"
            checked={keepInformed}
            onCheckedChange={(v) => setKeepInformed(v === true)}
            className="mt-0.5 size-5"
          />
          <Label htmlFor={ids.keep} className="font-normal leading-snug">
            {t("guest.keepInformed")}
          </Label>
        </div>
        {national && keepInformed && (
          <div className="space-y-1.5">
            <Label htmlFor={ids.keepBranch}>{t("guest.keepInformedBranch")}</Label>
            <select
              id={ids.keepBranch}
              data-testid="guest-form-keep-informed-branch"
              value={keepBranch}
              required
              disabled={busy}
              onChange={(e) => {
                setKeepBranch(e.target.value);
                if (e.target.value) setBranchError("");
              }}
              aria-invalid={!!branchError}
              aria-describedby={branchError ? `${ids.keepBranch}-error` : undefined}
              className="block h-11 w-full max-w-sm rounded-xl border border-input bg-background px-3 text-sm"
            >
              <option value="" disabled>
                {t("subscribe.chooseBranch")}
              </option>
              {(structure.data?.branches ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            {branchError && (
              <p
                id={`${ids.keepBranch}-error`}
                data-testid="guest-form-keep-informed-branch-error"
                className="text-sm text-destructive"
              >
                {branchError}
              </p>
            )}
          </div>
        )}
        <Honeypot
          id={`${uid}-website`}
          testId="guest-form-honeypot"
          value={honeypot}
          onChange={setHoneypot}
        />
        {siteKey && (
          <TurnstileWidget
            siteKey={siteKey}
            onToken={setToken}
            resetSignal={resetSignal}
            testId="guest-form-turnstile"
          />
        )}
        <p className="text-sm text-muted-foreground">
          {t("guest.privacy")}{" "}
          <Link
            to="/privacy/attendees"
            target="_blank"
            data-testid="guest-form-privacy-link"
            className="underline underline-offset-4 hover:text-foreground"
          >
            {t("attendeePrivacy.link")}
          </Link>
        </p>
        {formError && (
          <p
            id={ids.error}
            role="alert"
            data-testid="guest-form-error"
            className="text-sm text-destructive"
          >
            {formError}
          </p>
        )}
        <Button
          type="submit"
          data-testid="guest-form-submit"
          className="h-11"
          disabled={busy || !hydrated || config.isPending}
          aria-describedby={formError ? ids.error : undefined}
        >
          {busy ? t("guest.sending") : t(full ? "guest.submitWaitlist" : "guest.submit")}
        </Button>
      </form>
    </section>
  );
}
