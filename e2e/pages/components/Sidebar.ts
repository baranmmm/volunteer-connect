import { expect, type Locator, type Page } from "@playwright/test";
import { APP_LOAD_TIMEOUT } from "../app";

export type NavKey = "dashboard" | "events" | "calendar" | "tasks" | "meetings" | "media" | "training" | "approvals" | "my-requests" | "requests" | "users" | "regions" | "recycle-bin" | "profile" | "donate" | "contact";
/** Bottom-nav items on phones (members: Meetings, then Events, first under More); followers have Dashboard, Events,
 * Media and Requests there (no Calendar); National Coordinators (no branch gallery) keep Meetings instead of Media. */
export const MOBILE_PRIMARY: NavKey[] = ["dashboard", "calendar", "tasks", "media"];
export const NC_MOBILE_PRIMARY: NavKey[] = ["dashboard", "calendar", "tasks", "meetings"];
export const FOLLOWER_MOBILE_PRIMARY: NavKey[] = ["dashboard", "events", "media", "requests"];

/** Desktop sidebar (`app-sidebar`) or mobile bottom nav (`mobile-bottom-nav`) + "More" sheet (`mobile-nav-more-sheet`). */
export class Sidebar {
  constructor(private readonly page: Page, private readonly isMobile: boolean, private readonly primary: NavKey[] = MOBILE_PRIMARY) {}

  private get desktopNav() {
    return this.page.getByTestId("app-sidebar");
  }
  private get bottomNav() {
    return this.page.getByTestId("mobile-bottom-nav");
  }
  private get moreSheet() {
    return this.page.getByTestId("mobile-nav-more-sheet");
  }

  private inMore(key: NavKey) {
    return this.isMobile && !this.primary.includes(key);
  }

  private async openMore() {
    await this.page.getByTestId("mobile-nav-more").click();
    await expect(this.moreSheet).toBeVisible();
  }

  /** Waits for the close animation: the modal overlay swallows clicks until the sheet is gone. */
  private async closeMore() {
    await this.page.keyboard.press("Escape");
    await expect(this.moreSheet).toBeHidden();
  }

  /** The nav container that holds this item on the current device. */
  private container(key: NavKey): Locator {
    if (!this.isMobile) return this.desktopNav;
    return this.inMore(key) ? this.moreSheet : this.bottomNav;
  }

  link(key: NavKey) {
    return this.container(key).getByTestId(`nav-${key}`);
  }

  /** Pending-request count next to "Requests" (absent at zero); opens the More sheet on phones. */
  async requestsBadge(): Promise<Locator> {
    if (this.inMore("requests")) await this.openMore();
    return this.link("requests").getByTestId("nav-requests-badge");
  }

  async go(key: NavKey) {
    if (this.inMore(key)) await this.openMore();
    await this.link(key).click();
    await expect(this.page).toHaveURL(new RegExp(`/${key}(?:$|[/?#])`));
  }

  /** Whether a manager-only item is offered to this user (checks the right nav for the device). */
  async hasItem(key: NavKey): Promise<boolean> {
    if (this.inMore(key)) await this.openMore();
    else await expect(this.container(key)).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    const present = (await this.link(key).count()) > 0;
    if (this.inMore(key)) await this.closeMore();
    return present;
  }

  async signOut() {
    if (this.isMobile) {
      await this.openMore();
      await this.moreSheet.getByTestId("mobile-nav-sign-out").click();
    } else {
      await this.desktopNav.getByTestId("nav-sign-out").click();
    }
    await expect(this.page).toHaveURL(/\/auth$/);
  }
}
