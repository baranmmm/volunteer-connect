// The sign-in / join page, shared by /auth (client-only, used by e-mails and tests) and the server-rendered /, /sign-in
// and /join routes.
import { Link, useNavigate } from "@tanstack/react-router";
import { Checkbox } from "@/components/ui/checkbox";
import { useRedirect } from "@/lib/use-redirect";
import { useHydrated } from "@/lib/use-hydrated";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "@/lib/toast";
import { loadSupabase } from "@/lib/supabase-lazy";
import { useAuth } from "@/lib/auth";
import { fetchRegionGroups, type RegionGroup } from "@/lib/branches";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput, MIN_PASSWORD_LENGTH } from "@/components/app/PasswordInput";
import { PublicTopBar } from "@/components/public/PublicTopBar";
import { PublicFooter } from "@/components/public/PublicFooter";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";
import { currentLang, translateError } from "@/lib/i18n";

type Mode = "signin" | "signup" | "forgot";

/**
 * Sign in / join (/auth, /sign-in and /join). `redirect` returns to a public event after signing in; `initialMode`
 * opens the sign-up form. The Supabase client loads only when a form needs it (submit, the branch list of the join
 * form). The public top bar marks the open form: no Join on the sign-up form, no Sign in on the sign-in form.
 */
export function AuthPage({
  redirect,
  initialMode,
}: {
  redirect?: string | undefined;
  initialMode: "signin" | "signup";
}) {
  const { session, loading } = useAuth();
  const search = { redirect };
  const [mode, setMode] = useState<Mode>(initialMode);
  const { t } = useTranslation();
  const navigate = useNavigate();
  useRedirect(!loading && !!session && !search.redirect, "/dashboard");
  useEffect(() => {
    if (!loading && session && search.redirect)
      void navigate({ to: search.redirect, replace: true });
  }, [loading, session, search.redirect, navigate]);
  if (!loading && session) return null;

  return (
    // Server-rendered on /sign-in and /join: hidden for a stored session until its redirect (styles.css).
    <div data-signed-out-only="" className="min-h-screen bg-background text-foreground">
      <PublicTopBar current={mode === "signup" ? "join" : mode === "signin" ? "sign-in" : null} />
      {/* Below the top bar (61 px high from 640 px): the desktop photo column fills the rest of the screen. */}
      <div className="lg:grid lg:min-h-[calc(100vh-61px)] lg:grid-cols-[11fr_9fr]">
        <AuthHero join={mode === "signup"} />
        <main className="relative flex justify-center px-5 pb-16 pt-8 lg:items-center lg:py-16">
          <div className="w-full max-w-md">
            {/* For people who do not look at the top bar: the way back to the home page, above the heading. */}
            {mode !== "forgot" && (
              <Link
                to="/"
                data-testid="auth-back-home-link"
                className="-ml-1 mb-3 inline-flex min-h-11 items-center gap-1.5 rounded-md px-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
              >
                <ArrowLeft className="size-4" aria-hidden />
                {t("auth.backHome")}
              </Link>
            )}
            {mode === "signin" && <SignIn setMode={setMode} />}
            {mode === "signup" && <SignUp setMode={setMode} />}
            {mode === "forgot" && <Forgot setMode={setMode} />}
          </div>
        </main>
      </div>
      <PublicFooter />
    </div>
  );
}

/**
 * Optimised copies of the two photos (public/auth): sign-in and join. `focus` keeps the faces in the crop: the phone
 * banner cuts above and below the group, the desktop column cuts at the sides.
 */
const HERO_IMAGES = {
  signin: { alt: "auth.heroAltSignIn", large: 1600, width: 1600, height: 1236, focus: "62% 38%" },
  join: { alt: "auth.heroAltJoin", large: 1600, width: 1600, height: 1280, focus: "90% 52%" },
} as const;

/** Desktop: the photo fills the left column with the hub's message; mobile: a short banner above the form. */
function AuthHero({ join }: { join: boolean }) {
  const { t } = useTranslation();
  const name = join ? "join" : "signin";
  const image = HERO_IMAGES[name];
  return (
    <div className="relative h-40 overflow-hidden bg-sidebar sm:h-56 lg:sticky lg:top-[61px] lg:h-[calc(100vh-61px)]">
      {/* Only the photo of the current mode is in the page, so it alone loads eagerly with high priority. */}
      <img
        key={name}
        data-testid="auth-hero-image"
        data-image={name}
        src={`/auth/${name}-800.webp`}
        srcSet={`/auth/${name}-800.webp 800w, /auth/${name}-1600.webp ${image.large}w`}
        sizes="(min-width: 1024px) 55vw, 100vw"
        width={image.width}
        height={image.height}
        alt={t(image.alt)}
        loading="eager"
        fetchPriority="high"
        decoding="async"
        style={{ objectPosition: image.focus }}
        className="absolute inset-0 h-full w-full object-cover"
      />
      <div
        aria-hidden
        className="absolute inset-0 bg-gradient-to-t from-sidebar/90 via-sidebar/35 to-sidebar/10"
      />
      <div className="relative hidden h-full flex-col justify-end gap-4 p-12 text-white lg:flex">
        <p className="max-w-xl text-4xl font-bold leading-tight">{t("auth.heroTitle")}</p>
        <p className="max-w-md text-lg">{t("auth.heroText")}</p>
        <p className="text-sm">{t("auth.charity")}</p>
      </div>
    </div>
  );
}

function Field({
  id,
  label,
  ...props
}: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} className="h-12 rounded-xl" {...props} />
    </div>
  );
}

function SignIn({ setMode }: { setMode: (m: Mode) => void }) {
  const hydrated = useHydrated();
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    const supabase = await loadSupabase();
    const { error } = await supabase.auth.signInWithPassword({
      email: String(f.get("email")),
      password: String(f.get("password")),
    });
    setBusy(false);
    if (error) toast.error(translateError(error));
  }
  return (
    <form data-testid="auth-sign-in-form" method="post" onSubmit={submit} className="space-y-5">
      <div>
        <p data-testid="auth-signin-welcome" className="text-lg text-muted-foreground">
          {t("auth.signInWelcome")}
        </p>
        <h1 className="mt-4 text-3xl font-semibold">{t("auth.signIn")}</h1>
      </div>
      <Field
        id="email"
        name="email"
        type="email"
        label={t("auth.email")}
        data-testid="auth-email-input"
        autoComplete="email"
        required
      />
      <div className="space-y-2">
        <Label htmlFor="password">{t("auth.password")}</Label>
        <PasswordInput
          data-testid="auth-password-input"
          id="password"
          name="password"
          autoComplete="current-password"
          required
          className="h-12 rounded-xl"
        />
      </div>
      <Button
        data-testid="auth-submit-button"
        type="submit"
        size="lg"
        className="h-12 w-full rounded-xl"
        disabled={busy || !hydrated}
      >
        {busy ? t("auth.signingIn") : t("auth.signIn")}
      </Button>
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <button
          data-testid="auth-forgot-password-link"
          type="button"
          className="min-h-11 font-medium text-primary underline-offset-4 hover:underline"
          onClick={() => setMode("forgot")}
        >
          {t("auth.forgot")}
        </button>
        <button
          type="button"
          className="min-h-11 font-medium text-primary underline-offset-4 hover:underline"
          data-testid="auth-toggle-mode-link"
          onClick={() => setMode("signup")}
        >
          {t("auth.createAccountLink")}
        </button>
      </div>
    </form>
  );
}

function SignUp({ setMode }: { setMode: (m: Mode) => void }) {
  const hydrated = useHydrated();
  const { t } = useTranslation();
  const [groups, setGroups] = useState<RegionGroup[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  // Every new account is a follower of the chosen branch; its Branch Managers choose the role later. Creating the
  // account confirms the privacy notice (the line under the button; the server still needs its version). Email
  // updates stay optional and unticked.
  const [updatesConsent, setUpdatesConsent] = useState(false);
  useEffect(() => {
    fetchRegionGroups()
      .then(setGroups)
      .catch(() => toast.error(t("errors.branchesLoad")));
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const branch_id = String(f.get("branch") || "");
    if (!branch_id) {
      toast.error(t("errors.chooseBranch"));
      return;
    }
    setBusy(true);
    const supabase = await loadSupabase();
    const version = await supabase.rpc("privacy_notice_version");
    if (version.error || !version.data) {
      setBusy(false);
      toast.error(translateError(version.error));
      return;
    }
    const { data, error } = await supabase.auth.signUp({
      email: String(f.get("email")),
      password: String(f.get("password")),
      options: {
        data: {
          full_name: String(f.get("full_name")),
          branch_id,
          preferred_language: currentLang(),
          privacy_notice_version: version.data,
          updates_email_consent: updatesConsent,
        },
      },
    });
    setBusy(false);
    if (error) {
      toast.error(translateError(error));
      return;
    }
    // With a session (no email confirmation) the page moves on to the dashboard or the ?redirect= event by itself.
    if (data.session) toast.success(t("auth.welcomeToast"));
    else setDone(true);
  }

  if (done) {
    return (
      <div data-testid="auth-check-email-screen" className="space-y-4">
        <h1 className="text-3xl font-semibold">{t("auth.checkEmailTitle")}</h1>
        <p className="text-muted-foreground">{t("auth.checkEmailText")}</p>
        <Button
          data-testid="auth-back-to-sign-in-button"
          variant="outline"
          className="h-12 rounded-xl"
          onClick={() => setMode("signin")}
        >
          {t("auth.backToSignIn")}
        </Button>
      </div>
    );
  }

  return (
    <form data-testid="auth-sign-up-form" method="post" onSubmit={submit} className="space-y-4">
      <section
        data-testid="auth-join-intro"
        aria-labelledby="auth-join-title"
        className="space-y-2"
      >
        <h1 id="auth-join-title" className="text-4xl font-bold leading-tight sm:text-5xl">
          {t("auth.joinCopy.title")}
        </h1>
        <p className="text-muted-foreground">{t("auth.joinCopy.short")}</p>
      </section>
      <Field
        id="full_name"
        name="full_name"
        label={t("auth.fullName")}
        data-testid="auth-full-name-input"
        autoComplete="name"
        required
      />
      <Field
        id="email"
        name="email"
        type="email"
        label={t("auth.email")}
        data-testid="auth-email-input"
        autoComplete="email"
        required
      />
      <div className="space-y-2">
        <Label htmlFor="password">{t("auth.password")}</Label>
        <PasswordInput
          data-testid="auth-password-input"
          id="password"
          name="password"
          autoComplete="new-password"
          minLength={MIN_PASSWORD_LENGTH}
          required
          aria-describedby="password-help"
          className="h-12 rounded-xl"
        />
        <p id="password-help" className="text-sm text-muted-foreground">
          {t("auth.passwordHelp", { count: MIN_PASSWORD_LENGTH })}
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="branch">{t("auth.followBranch")}</Label>
        <select
          data-testid="signup-branch-select"
          aria-describedby="branch-help"
          id="branch"
          name="branch"
          required
          defaultValue=""
          className="h-12 w-full rounded-xl border border-input bg-card px-3 text-base focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          <option value="" disabled>
            {t("auth.chooseBranch")}
          </option>
          {groups.map((g) => (
            <optgroup key={g.id} label={g.name}>
              {g.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <p id="branch-help" className="text-sm text-muted-foreground">
          {t("auth.followBranchHelp")}
        </p>
      </div>
      <div className="flex items-start gap-3">
        <Checkbox
          id="signup-updates"
          data-testid="signup-updates-consent"
          checked={updatesConsent}
          onCheckedChange={(v) => setUpdatesConsent(v === true)}
        />
        <Label htmlFor="signup-updates" className="leading-snug">
          {t("privacy.updatesConsent")}
        </Label>
      </div>
      <Button
        data-testid="auth-submit-button"
        type="submit"
        size="lg"
        className="h-14 w-full rounded-xl text-lg font-bold shadow-md"
        disabled={busy || !hydrated}
      >
        {busy ? t("auth.creatingAccount") : t("auth.createAccount")}
      </Button>
      <p data-testid="signup-privacy-line" className="text-sm text-muted-foreground">
        {t("privacy.signupConfirmLine")}{" "}
        <Link
          to="/privacy"
          target="_blank"
          className="font-medium text-primary underline underline-offset-4"
        >
          {t("privacy.noticeLink")}
        </Link>
      </p>
      <button
        data-testid="auth-toggle-mode-link"
        type="button"
        className="min-h-11 text-sm font-medium text-primary underline-offset-4 hover:underline"
        onClick={() => setMode("signin")}
      >
        {t("auth.haveAccount")}
      </button>
    </form>
  );
}

function Forgot({ setMode }: { setMode: (m: Mode) => void }) {
  const hydrated = useHydrated();
  const { t } = useTranslation();
  const [sent, setSent] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const supabase = await loadSupabase();
    const { error } = await supabase.auth.resetPasswordForEmail(String(f.get("email")), {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) toast.error(translateError(error));
    else setSent(true);
  }
  return (
    <form data-testid="auth-forgot-form" method="post" onSubmit={submit} className="space-y-5">
      <div>
        <h1 className="text-3xl font-semibold">{t("auth.resetTitle")}</h1>
        <p
          data-testid={sent ? "auth-reset-sent-message" : undefined}
          className="mt-1 text-muted-foreground"
        >
          {sent ? t("auth.resetSent") : t("auth.resetIntro")}
        </p>
      </div>
      {!sent && (
        <Field
          id="email"
          name="email"
          type="email"
          label={t("auth.email")}
          data-testid="auth-email-input"
          required
        />
      )}
      {!sent && (
        <Button
          data-testid="auth-submit-button"
          type="submit"
          size="lg"
          className="h-12 w-full rounded-xl"
          disabled={!hydrated}
        >
          {t("auth.sendReset")}
        </Button>
      )}
      <button
        data-testid="auth-back-to-sign-in-button"
        type="button"
        className="min-h-11 text-sm font-medium text-primary underline-offset-4 hover:underline"
        onClick={() => setMode("signin")}
      >
        {t("auth.backToSignIn")}
      </button>
    </form>
  );
}
