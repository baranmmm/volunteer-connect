import { expect, type Page } from "@playwright/test";
import { APP_LOAD_TIMEOUT } from "./app";

/** The attendee list of an event (/events/:id/attendees): organisers and the people a Branch Manager shared it with. */
export class AttendeesPage {
  constructor(readonly page: Page) {}

  readonly root = () => this.page.getByTestId("attendees-page");
  readonly error = () => this.page.getByTestId("attendees-page-error");
  readonly counts = () => this.page.getByTestId("attendees-counts");
  readonly sharedBanner = () => this.page.getByTestId("attendees-shared-banner");
  readonly list = () => this.page.getByTestId("attendees-table");
  readonly empty = () => this.page.getByTestId("attendees-empty");
  readonly search = () => this.page.getByTestId("attendees-search");
  readonly answerFilter = () => this.page.getByTestId("attendees-answer-filter");
  readonly statusFilter = (filter: "active" | "waitlisted" | "cancelled") => this.page.getByTestId(`attendees-filter-${filter}`);
  readonly rows = () => this.page.getByTestId("attendees-row");
  readonly row = (registrationId: string) =>
    this.page.locator(`[data-testid="attendees-row"][data-registration-id="${registrationId}"]`);
  readonly checkIn = (registrationId: string) => this.row(registrationId).getByTestId("attendees-row-check-in");
  readonly noShow = (registrationId: string) => this.row(registrationId).getByTestId("attendees-row-no-show");
  readonly answer = (registrationId: string, questionId: string) =>
    this.row(registrationId).locator(`[data-testid="attendees-row-answer"][data-question-id="${questionId}"]`);
  readonly summaryCount = (questionId: string, value: string) =>
    this.page.locator(
      `[data-testid="attendees-summary-question"][data-question-id="${questionId}"] [data-testid="attendees-summary-count"][data-value="${value}"]`,
    );
  readonly exportCsv = () => this.page.getByTestId("attendees-export-csv");
  readonly cancelledAt = (registrationId: string) => this.row(registrationId).getByTestId("attendees-row-cancelled-at");
  // Emails to attendees (organisers)
  readonly emailSettings = () => this.page.getByTestId("attendees-email-settings");
  readonly remindersSwitch = () => this.page.getByTestId("attendees-reminders-switch");
  // Sharing (a branch event's Branch Managers)
  readonly sharing = () => this.page.getByTestId("attendees-sharing");
  readonly shareSearch = () => this.page.getByTestId("attendees-share-search");
  readonly candidate = (userId: string) => this.page.locator(`[data-testid="attendees-share-candidate"][data-user-id="${userId}"]`);
  readonly share = (userId: string) => this.page.locator(`[data-testid="attendees-share"][data-user-id="${userId}"]`);
  readonly historyToggle = () => this.page.getByTestId("attendees-share-history-toggle");
  readonly historyItems = () => this.page.getByTestId("attendees-share-history-item");

  async goto(eventId: string) {
    await this.page.goto(`/events/${eventId}/attendees`);
    await expect(this.root().or(this.error())).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  }
  /** Shares the list with a volunteer or trustee found by name. */
  async shareWith(user: { id: string; fullName: string }) {
    await this.shareSearch().fill(user.fullName);
    await this.candidate(user.id).getByTestId("attendees-share-add").click();
    await expect(this.share(user.id)).toBeVisible();
  }
  /** The downloaded CSV as text. */
  async downloadCsv() {
    const download = this.page.waitForEvent("download");
    await this.exportCsv().click();
    const file = await download;
    const stream = await file.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return { name: file.suggestedFilename(), text: Buffer.concat(chunks).toString("utf8") };
  }
}
