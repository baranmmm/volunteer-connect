import { createFileRoute } from "@tanstack/react-router";
import { BranchName } from "@/components/app/BranchName";
import { useState, type FormEvent } from "react";
import { toast } from "@/lib/toast";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { primaryRole, isFollowerRoles, isNationalCoordinator } from "@/lib/roles";
import { FollowedBranches } from "@/components/app/FollowedBranches";
import { useFollowedBranches } from "@/lib/followed-branches";
import { branchList } from "@/lib/notification-text";
import { useQueryClient } from "@tanstack/react-query";
import {
  VOLUNTEER_NOTE_MAX,
  requestToVolunteer,
  useMyApplications,
  withdrawApplication,
} from "@/lib/volunteer-applications";
import { Textarea } from "@/components/ui/textarea";
import { MfaSetup, useMfaStatus } from "@/components/app/MfaGate";
import { useTranslation } from "react-i18next";
import { formatDate, isLang, setLanguage, translateError, type Lang } from "@/lib/i18n";
import { THEMES, getTheme, isTheme, setTheme, useTheme } from "@/lib/theme";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { pageHead } from "@/components/app/head";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { PrivacyPreferences } from "@/components/app/PrivacyPreferences";
import { NotificationSettings } from "@/components/app/NotificationSettings";
import { ChangePassword } from "@/components/app/ChangePassword";
import { BranchSettings } from "@/components/app/BranchSettings";
import {
  AccountDeletionDialog,
  FollowerDeleteDialog,
  useAccountDeletion,
} from "@/components/app/AccountDeletion";

export const Route = createFileRoute("/_app/profile")({
  head: () => pageHead("Profile", "Manage your volunteer profile."),
  component: ProfilePage,
});

function ProfilePage() {
  const { profile, roles, refresh, session, isManager } = useAuth();
  const [busy, setBusy] = useState(false);
  const { t, i18n } = useTranslation();
  const { theme } = useTheme();
  // Regional Directors and National Coordinators cannot be deleted in the app; followers delete their account directly.
  const isDirector = roles.includes("regional_director") || isNationalCoordinator(roles);
  const follower = isFollowerRoles(roles),
    nc = isNationalCoordinator(roles);
  const [followerDeleting, setFollowerDeleting] = useState(false);
  const mfa = useMfaStatus(nc, session?.user.id);
  const deletion = useAccountDeletion(profile?.id, !isDirector && !follower);
  const { myRequest, setConfirmOpen, busy: deleteBusy, run: runDeletion } = deletion;
  const followed = useFollowedBranches(session?.user.id);
  if (!profile) return null;
  // What the role means, for followers (the branches they follow) and volunteers (their branch).
  const role = primaryRole(roles);
  const followedNames = followed.data?.length ? branchList(followed.data.map((b) => b.name)) : "";
  const roleExplanation =
    role === "follower" && followedNames
      ? t("profile.roleExplanation.follower", { branch: followedNames })
      : (role === "volunteer" || role === "trustee") && profile.branches?.name
        ? t(`profile.roleExplanation.${role}`, { branch: profile.branches.name })
        : null;

  async function changeLanguage(value: string) {
    if (!isLang(value)) return;
    const previous = i18n.language as Lang;
    setLanguage(value as Lang);
    const { error } = await supabase
      .from("profiles")
      .update({ preferred_language: value })
      .eq("id", profile!.id);
    if (error) {
      setLanguage(previous);
      toast.error(translateError(error));
      return;
    }
    toast.success(i18n.t("profile.languageSaved", { lng: value }));
    refresh();
  }

  async function changeTheme(value: string) {
    if (!isTheme(value)) return;
    const previous = getTheme();
    setTheme(value);
    const { error } = await supabase
      .from("profiles")
      .update({ theme: value })
      .eq("id", profile!.id);
    if (error) {
      setTheme(previous);
      toast.error(translateError(error));
      return;
    }
    toast.success(t("profile.themeSaved"));
    refresh();
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    const { error } = await supabase
      .from("profiles")
      .update({
        full_name: String(f.get("full_name")).trim(),
        phone: String(f.get("phone")).trim(),
      })
      .eq("id", profile!.id);
    setBusy(false);
    if (error) {
      toast.error(translateError(error));
      return;
    }
    toast.success(t("profile.saved"));
    refresh();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold">{t("profile.title")}</h1>
      {follower && (
        <ProfileVolunteerApplication
          branches={(followed.data ?? []).map((b) => ({ id: b.branch_id, name: b.name }))}
        />
      )}
      <section className="max-w-xl space-y-2 rounded-2xl border bg-card p-6 shadow-soft">
        <Label htmlFor="language">{t("profile.language")}</Label>
        <Select value={i18n.language} onValueChange={changeLanguage}>
          <SelectTrigger
            data-testid="profile-language-select"
            id="language"
            className="h-12 rounded-xl"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem data-testid="profile-language-option-en" value="en" lang="en">
              English
            </SelectItem>
            <SelectItem data-testid="profile-language-option-tr" value="tr" lang="tr">
              Türkçe
            </SelectItem>
          </SelectContent>
        </Select>
      </section>
      <section className="max-w-xl space-y-2 rounded-2xl border bg-card p-6 shadow-soft">
        <Label htmlFor="theme">{t("profile.theme")}</Label>
        <Select value={theme} onValueChange={changeTheme}>
          <SelectTrigger
            data-testid="profile-theme-select"
            id="theme"
            aria-describedby="theme-help"
            className="h-12 rounded-xl"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {THEMES.map((value) => (
              <SelectItem key={value} data-testid={`profile-theme-option-${value}`} value={value}>
                {t(`common.themes.${value}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p id="theme-help" className="text-sm text-muted-foreground">
          {t("profile.themeHelp")}
        </p>
      </section>
      <form
        onSubmit={submit}
        className="max-w-xl space-y-5 rounded-2xl border bg-card p-6 shadow-soft"
      >
        <div className="space-y-2">
          <Label htmlFor="full_name">{t("profile.fullName")}</Label>
          <Input
            data-testid="profile-full-name-input"
            id="full_name"
            name="full_name"
            defaultValue={profile.full_name}
            required
            className="h-12 rounded-xl"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="phone">{t("profile.phone")}</Label>
          <Input
            data-testid="profile-phone-input"
            id="phone"
            name="phone"
            type="tel"
            defaultValue={profile.phone ?? ""}
            className="h-12 rounded-xl"
          />
        </div>
        <dl className="grid grid-cols-1 gap-4 border-t pt-5 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">{t("profile.email")}</dt>
            <dd data-testid="profile-email" className="font-medium break-all">
              {profile.email}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("profile.role")}</dt>
            <dd data-testid="profile-role" className="font-medium">
              {t(`common.roles.${primaryRole(roles)}`)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("profile.branch")}</dt>
            <dd data-testid="profile-branch" className="font-medium">
              {profile.branches?.name ? <BranchName name={profile.branches.name} /> : "—"}
            </dd>
          </div>
        </dl>
        {roleExplanation && (
          <p data-testid="profile-role-explanation" className="text-sm [overflow-wrap:anywhere]">
            {roleExplanation}
          </p>
        )}
        {!isDirector && (
          <p className="text-xs text-muted-foreground">
            {t(
              roles.includes("branch_manager")
                ? "profile.roleNoteBranchManager"
                : "profile.roleNote",
            )}
          </p>
        )}
        <Button
          data-testid="profile-save-button"
          type="submit"
          className="h-12 rounded-xl px-6"
          disabled={busy}
        >
          {busy ? t("common.saving") : t("common.save")}
        </Button>
      </form>
      <ChangePassword />
      <FollowedBranches />
      {isManager && <BranchSettings />}
      {nc && (
        <section
          data-testid="profile-mfa"
          aria-labelledby="mfa-h"
          className="max-w-xl space-y-3 rounded-2xl border bg-card p-6 shadow-soft"
        >
          <h2 id="mfa-h" className="text-xl font-semibold">
            {t("mfa.title")}
          </h2>
          {mfa.data?.factorId ? (
            <p data-testid="profile-mfa-on" className="text-sm">
              {t("mfa.on")}
            </p>
          ) : (
            <MfaSetup onDone={() => void mfa.refetch()} />
          )}
        </section>
      )}
      <PrivacyPreferences />
      {!follower && <NotificationSettings />}
      <section
        aria-labelledby="delete-h"
        className="max-w-xl space-y-3 rounded-2xl border bg-card p-6 shadow-soft"
      >
        <h2 id="delete-h" className="text-xl font-semibold">
          {t("profile.deleteTitle")}
        </h2>
        {isDirector ? (
          <p data-testid="profile-director-delete-note" className="text-sm text-muted-foreground">
            {t(nc ? "profile.coordinatorNote" : "profile.directorNote")}
          </p>
        ) : follower ? (
          <>
            <p className="text-sm text-muted-foreground">{t("profile.followerDeleteIntro")}</p>
            <Button
              variant="destructive"
              className="h-11 rounded-xl"
              data-testid="profile-delete-account-button"
              onClick={() => setFollowerDeleting(true)}
            >
              {t("profile.deleteTitle")}
            </Button>
          </>
        ) : myRequest.isLoading ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : myRequest.data ? (
          <>
            <p data-testid="profile-deletion-pending-notice" className="text-sm">
              {t("profile.requestedOn", { date: formatDate(myRequest.data.requested_at) })}
            </p>
            <Button
              variant="outline"
              className="h-11 rounded-xl"
              disabled={deleteBusy}
              data-testid="profile-cancel-deletion-button"
              onClick={() => void runDeletion("cancel")}
            >
              {deleteBusy ? t("profile.cancelling") : t("profile.cancelRequest")}
            </Button>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t("profile.deleteIntro")}</p>
            <Button
              variant="destructive"
              className="h-11 rounded-xl"
              data-testid="profile-delete-account-button"
              onClick={() => setConfirmOpen(true)}
            >
              {t("profile.deleteTitle")}
            </Button>
          </>
        )}
      </section>
      <AccountDeletionDialog deletion={deletion} />
      <FollowerDeleteDialog open={followerDeleting} onClose={() => setFollowerDeleting(false)} />
    </div>
  );
}

/**
 * Followers: "Become a Dialogue Society volunteer" in one step: "I'd like to volunteer" with an optional short note,
 * sent to the Branch Managers of a followed branch. While it waits: "Request sent" with Cancel. Approving it makes the
 * follower a Volunteer; members never see this.
 */
function ProfileVolunteerApplication({ branches }: { branches: { id: string; name: string }[] }) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const qc = useQueryClient();
  const applications = useMyApplications(session?.user.id);
  const [note, setNote] = useState("");
  const [branchId, setBranchId] = useState("");
  const [busy, setBusy] = useState(false);
  if (applications.isLoading) return null;
  const open = applications.data?.find((a) => a.status === "submitted");
  const branch = branchId || branches[0]?.id || "";
  async function act(run: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await run();
      toast.success(t(done));
      setNote("");
      await qc.invalidateQueries({ queryKey: ["my-volunteer-applications"] });
    } catch (e) {
      toast.error(translateError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      data-testid="profile-volunteer-application"
      aria-labelledby="profile-volunteer-h"
      className="max-w-xl space-y-3 rounded-2xl border-2 border-primary/40 bg-card p-6 shadow-soft"
    >
      <h2 id="profile-volunteer-h" className="text-xl font-semibold">
        {t("applications.becomeVolunteer")}
      </h2>
      {open ? (
        <div className="space-y-3">
          <p data-testid="profile-volunteer-application-pending" className="text-sm">
            {t("applications.requestSent")}
          </p>
          <Button
            data-testid="profile-volunteer-cancel"
            variant="outline"
            className="h-11 rounded-xl"
            disabled={busy}
            onClick={() =>
              void act(() => withdrawApplication(open.id), "applications.requestCancelled")
            }
          >
            {t("applications.cancelRequest")}
          </Button>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!branch) return;
            void act(() => requestToVolunteer(branch, note), "applications.requestSentToast");
          }}
        >
          <p className="text-sm text-muted-foreground">{t("applications.becomeVolunteerText")}</p>
          {branches.length > 1 && (
            <div className="space-y-2">
              <Label htmlFor="profile-volunteer-branch">{t("applications.fields.branch")}</Label>
              <select
                id="profile-volunteer-branch"
                data-testid="profile-volunteer-branch"
                value={branch}
                onChange={(e) => setBranchId(e.target.value)}
                className="h-11 w-full rounded-xl border border-input bg-card px-3 text-base"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="profile-volunteer-note">{t("applications.noteLabel")}</Label>
            <Textarea
              id="profile-volunteer-note"
              data-testid="profile-volunteer-note"
              value={note}
              maxLength={VOLUNTEER_NOTE_MAX}
              rows={3}
              aria-describedby="profile-volunteer-note-help"
              onChange={(e) => setNote(e.target.value)}
            />
            <p id="profile-volunteer-note-help" className="text-xs text-muted-foreground">
              {t("applications.noteHelp", { count: VOLUNTEER_NOTE_MAX - note.length })}
            </p>
          </div>
          <Button
            type="submit"
            data-testid="profile-become-volunteer"
            className="h-11 w-full rounded-xl sm:w-auto"
            disabled={busy || !branch}
          >
            {t("applications.iWouldLikeToVolunteer")}
          </Button>
        </form>
      )}
    </section>
  );
}
