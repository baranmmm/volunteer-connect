// Sign-up makes a follower and tells the branch's Branch Managers ("<name> joined <branch>. Choose their role.");
// the Branch Manager finds the follower on the Users page ("New", the Follower filter) and chooses Follower,
// Volunteer or Trustee on their user page; the follower asks to volunteer in one step from the profile (an optional
// note, "Request sent" with Cancel). Fresh users in a temporary branch; checks look at own ids only.
import { randomUUID } from "node:crypto";
import { test, expect, type TestUser } from "../../fixtures/roles";
import { adminClient, currentPrivacyVersion, deleteAuthUser } from "../../api/SupabaseClient";
import { FRESH_PREFIX } from "../../data/users";
import { emailDomain, userPassword } from "../../setup/env";
import { APP_LOAD_TIMEOUT } from "../../pages/app";
import { UsersPage } from "../../pages/UsersPage";
import { UserDetailsPage } from "../../pages/UserDetailsPage";
import { NotificationBell } from "../../pages/components/NotificationBell";
import { pickOption } from "../../pages/components/select";

/** Creates an account the way the sign-up form does (the trigger makes a follower and tells the managers). */
async function signUp(branchId: string, name: string): Promise<TestUser> {
  const email = `${FRESH_PREFIX}${process.env["E2E_RUN_ID"] ?? "local"}-join-${randomUUID().slice(0, 8)}@${emailDomain()}`;
  const created = await adminClient().auth.admin.createUser({
    email,
    password: userPassword(),
    email_confirm: true,
    user_metadata: { full_name: name, branch_id: branchId, preferred_language: "en", privacy_notice_version: await currentPrivacyVersion() },
  });
  expect(created.error).toBeNull();
  return { id: created.data.user!.id, email, fullName: name, branchId: null, role: "follower", status: "active" };
}

const roleOf = async (id: string) => (await adminClient().from("user_roles").select("role").eq("user_id", id)).data?.map((r) => r.role as string);

test.describe("Sign-up and roles chosen by the Branch Manager", () => {
  test("a new follower: the join notice, New on the Users page, the Follower filter; the manager makes them a Volunteer and back", async ({ freshUser, freshBranch, pageAs }) => {
    test.setTimeout(120_000);
    const branch = await freshBranch("join-roles");
    const branchName = (await adminClient().from("branches").select("name").eq("id", branch).single()).data!.name as string;
    const manager = await freshUser({ role: "branch_manager", branch });
    const follower = await signUp(branch, "E2E Joining Follower");
    try {
      const page = await pageAs(manager);
      await page.goto("/dashboard");
      const bell = new NotificationBell(page);
      await bell.open();
      const notice = bell.notice("member_joined");
      await expect(notice).toContainText(`E2E Joining Follower joined ${branchName}. Choose their role.`, { timeout: APP_LOAD_TIMEOUT });
      await bell.close();

      // The Users page lists the follower first with "New"; the Follower filter keeps them.
      const users = new UsersPage(page);
      await users.goto();
      const row = users.row(follower.id);
      await expect(row).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
      await expect(row.getByTestId("users-row-new-badge")).toBeVisible();
      await expect(users.rows().first()).toHaveAttribute("data-user-id", follower.id);
      await pickOption(page, "users-filter-role", "users-filter-role-option", "follower");
      await expect(row).toBeVisible();
      await pickOption(page, "users-filter-role", "users-filter-role-option", "volunteer");
      await expect(row).toHaveCount(0);

      // The user page: only Change role (Follower, Volunteer, Trustee); no status, delete or history for a follower.
      const details = new UserDetailsPage(page);
      await details.goto(follower.id);
      await expect(details.name()).toHaveText("E2E Joining Follower");
      for (const gone of [details.deactivateButton(), details.deleteButton(), details.historyButton(), details.moveBranchButton()]) await expect(gone).toHaveCount(0);
      await details.changeRoleButton().click();
      await page.getByTestId("change-role-select").click();
      for (const r of ["follower", "volunteer", "trustee"]) await expect(page.getByTestId(`change-role-option-${r}`)).toBeVisible();
      await expect(page.getByTestId("change-role-option-branch_manager")).toHaveCount(0);
      await page.getByTestId("change-role-option-volunteer").click();
      await details.roleDialog().confirm();
      await expect(page.getByTestId("toast-success").first()).toBeVisible();
      await expect.poll(() => roleOf(follower.id)).toEqual(["volunteer"]);
      await expect(details.role()).toHaveText("Volunteer");
      // A member now: status actions and history are back.
      await expect(details.historyButton()).toBeVisible();

      // The person is told, and sees the member menus on their next load (no sign-out).
      const own = await pageAs({ ...follower, role: "volunteer", branchId: branch });
      await own.goto("/dashboard");
      const theirBell = new NotificationBell(own);
      await theirBell.open();
      await expect(theirBell.notice("role_changed")).toContainText(`Your role in ${branchName} is now Volunteer.`, { timeout: APP_LOAD_TIMEOUT });
      await theirBell.close();

      // And back to Follower: they keep following the branch, so the manager still sees them.
      await details.chooseRole("follower");
      await details.roleDialog().confirm();
      await expect.poll(() => roleOf(follower.id)).toEqual(["follower"]);
      await expect(details.historyButton()).toHaveCount(0);
    } finally {
      await adminClient().from("volunteer_applications").delete().eq("user_id", follower.id);
      await deleteAuthUser(follower.id);
    }
  });

  test("profile: a follower asks to volunteer in one step (optional note), sees Request sent and can cancel", async ({ freshUser, freshBranch, pageAs }) => {
    const branch = await freshBranch("join-request");
    await freshUser({ role: "branch_manager", branch });
    const follower = await freshUser({ role: "follower", branch });
    const page = await pageAs(follower);
    await page.goto("/profile");
    const section = page.getByTestId("profile-volunteer-application");
    await expect(section).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    // At the top of the profile, visible without scrolling on phones too.
    expect((await section.boundingBox())!.y).toBeLessThan(page.viewportSize()!.height);
    await expect(page.getByTestId("profile-volunteer-note")).toHaveAttribute("maxlength", "500");
    await page.getByTestId("profile-volunteer-note").fill("Happy to help with dinners.");
    await page.getByTestId("profile-become-volunteer").click();
    await expect(page.getByTestId("profile-volunteer-application-pending")).toHaveText("Request sent, your Branch Manager will get back to you.");
    const app = (await adminClient().from("volunteer_applications").select("id, motivation, status, branch_id").eq("user_id", follower.id).single()).data!;
    expect(app).toMatchObject({ motivation: "Happy to help with dinners.", status: "submitted", branch_id: branch });

    await page.getByTestId("profile-volunteer-cancel").click();
    await expect(page.getByTestId("profile-become-volunteer")).toBeVisible();
    await expect.poll(async () => (await adminClient().from("volunteer_applications").select("status").eq("id", app.id).single()).data?.status).toBe("withdrawn");

    // Without a note: one click.
    await page.getByTestId("profile-become-volunteer").click();
    await expect(page.getByTestId("profile-volunteer-application-pending")).toBeVisible();
    const second = (await adminClient().from("volunteer_applications").select("motivation").eq("user_id", follower.id).eq("status", "submitted").single()).data!;
    expect(second.motivation).toBeNull();

    // Members never see it.
    const volunteer = await freshUser({ role: "volunteer", branch });
    const member = await pageAs(volunteer);
    await member.goto("/profile");
    await expect(member.getByTestId("profile-full-name-input")).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await expect(member.getByTestId("profile-volunteer-application")).toHaveCount(0);
  });
});
