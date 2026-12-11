import { expect, type Locator, type Page } from "@playwright/test";
import { APP_LOAD_TIMEOUT } from "./app";

/** /mailing-list: a Branch Manager's contacts, segments and tags; RDs and NCs the counts per branch. */
export class MailingListPage {
  constructor(readonly page: Page) {}

  readonly tab = (name: "contacts" | "segments" | "tags") => this.page.getByTestId(`mailing-tab-${name}`);
  readonly total = () => this.page.getByTestId("mailing-total");
  readonly search = () => this.page.getByTestId("mailing-search");
  readonly rows = () => this.page.getByTestId("mailing-contact-row");
  readonly filterToggle = () => this.page.getByTestId("mailing-filter-toggle");
  readonly filterClear = () => this.page.getByTestId("mailing-filter-clear");
  readonly saveSegmentButton = () => this.page.getByTestId("mailing-filter-save-segment");
  readonly exportButton = () => this.page.getByTestId("mailing-export");
  readonly contactDialog = () => this.page.getByTestId("mailing-contact-dialog");
  readonly segmentDialog = () => this.page.getByTestId("mailing-segment-dialog");
  readonly segmentRows = () => this.page.getByTestId("mailing-segment-row");
  readonly tagRows = () => this.page.getByTestId("mailing-tag-row");
  readonly countsTable = () => this.page.getByTestId("mailing-counts-table");

  row(contactId: string): Locator {
    return this.page.locator(`[data-testid="mailing-contact-row"][data-contact-id="${contactId}"]`);
  }
  countRow(branchId: string): Locator {
    return this.page.locator(`[data-testid="mailing-count-row"][data-branch-id="${branchId}"]`);
  }
  filterTag(kind: "any" | "none", tagId: string): Locator {
    return this.page.locator(`[data-testid="mailing-filter-tags-${kind}-option"][data-tag-id="${tagId}"]`);
  }
  contactTag(tagId: string): Locator {
    return this.contactDialog().locator(`[data-testid="mailing-contact-tag"][data-tag-id="${tagId}"]`);
  }

  async goto() {
    await this.page.goto("/mailing-list");
    // Branch Managers get the tabs; Regional Directors and NCs the counts.
    await expect(
      this.page.locator('[data-testid="mailing-tab-contacts"], [data-testid="mailing-counts-table"]').first(),
    ).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  }
  async expectTotal(n: number) {
    await expect(this.total()).toHaveAttribute("data-count", String(n), { timeout: APP_LOAD_TIMEOUT });
  }
  async openContact(contactId: string) {
    await this.row(contactId).getByTestId("mailing-contact-open").click();
    await expect(this.contactDialog().getByTestId("mailing-contact-name")).toBeVisible();
  }
  async createTag(name: string) {
    await this.tab("tags").click();
    await this.page.getByTestId("mailing-tag-name").fill(name);
    await this.page.getByTestId("mailing-tag-create").click();
  }
}
