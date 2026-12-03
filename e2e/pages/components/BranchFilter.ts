import { expect, type Locator, type Page } from "@playwright/test";
import { APP_LOAD_TIMEOUT } from "../app";

/**
 * The /events branch filter (public and signed in): one button (`events-branch-filter`, its summary) that opens a
 * searchable list (popover on desktop, bottom sheet on phones) with All branches, "All of <region>" rows and branches;
 * the choice applies with Apply.
 */
export class BranchFilter {
  constructor(private readonly page: Page) {}

  button(): Locator {
    return this.page.getByTestId("events-branch-filter");
  }
  summary(): Locator {
    return this.page.getByTestId("events-branch-filter-summary");
  }
  panel(): Locator {
    return this.page.getByTestId("events-branch-filter-panel");
  }
  search(): Locator {
    return this.panel().getByTestId("events-branch-filter-search");
  }
  branch(branchId: string): Locator {
    return this.panel().locator(`[data-testid="events-branch-filter-option"][data-branch-id="${branchId}"]`);
  }
  region(regionId: string): Locator {
    return this.panel().locator(`[data-testid="events-branch-filter-region"][data-region-id="${regionId}"]`);
  }
  all(): Locator {
    return this.panel().getByTestId("events-branch-filter-all");
  }

  async open() {
    await expect(this.button()).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
    await this.button().click();
    await expect(this.panel()).toBeVisible();
  }
  async apply() {
    await this.panel().getByTestId("events-branch-filter-apply").click();
    await expect(this.panel()).toBeHidden();
  }
  async reset() {
    await this.panel().getByTestId("events-branch-filter-reset").click();
  }
  /** Opens the list, ticks exactly these branches (searching each by name) and applies. */
  async choose(branches: { id: string; name: string }[]) {
    await this.open();
    await this.search().fill("");
    await this.all().click();
    for (const b of branches) {
      await this.search().fill(b.name.slice(0, 6));
      await this.branch(b.id).click();
      await expect(this.branch(b.id)).toHaveAttribute("aria-selected", "true");
    }
    await this.apply();
  }
}
