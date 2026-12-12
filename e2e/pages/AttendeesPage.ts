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
  // Table: headers sort and filter; chips, row count, column picker, selection, side panel.
  readonly header = (column: string) => this.page.locator(`[data-testid="attendees-header"][data-column="${column}"]`);
  readonly sortButton = (column: string) => this.header(column).getByTestId("attendees-sort");
  readonly filterButton = (column: string) => this.header(column).getByTestId("attendees-filter-button");
  readonly filterPopover = () => this.page.getByTestId("attendees-filter-popover");
  readonly filterOption = (value: string) => this.filterPopover().locator(`[data-testid="attendees-filter-option"][data-value="${value}"]`);
  readonly filterContains = () => this.filterPopover().getByTestId("attendees-filter-contains");
  readonly chips = () => this.page.getByTestId("attendees-filter-chip");
  readonly chip = (column: string) => this.page.locator(`[data-testid="attendees-filter-chip"][data-column="${column}"]`);
  readonly clearAll = () => this.page.getByTestId("attendees-filter-clear-all");
  readonly rowCount = () => this.page.getByTestId("attendees-row-count");
  readonly columnsButton = () => this.page.getByTestId("attendees-columns-button");
  readonly columnToggle = (column: string) => this.page.locator(`[data-testid="attendees-column-toggle"][data-column="${column}"]`);
  readonly selectAll = () => this.page.getByTestId("attendees-select-all");
  readonly rowSelect = (registrationId: string) => this.row(registrationId).getByTestId("attendees-row-select");
  readonly bulkBar = () => this.page.getByTestId("attendees-bulk-bar");
  readonly bulkCheckIn = () => this.page.getByTestId("attendees-bulk-check-in");
  readonly bulkNoShow = () => this.page.getByTestId("attendees-bulk-no-show");
  readonly bulkExport = () => this.page.getByTestId("attendees-bulk-export");
  readonly panel = () => this.page.getByTestId("attendees-panel");
  readonly panelHistory = (kind: string) => this.panel().locator(`[data-testid="attendees-panel-history-item"][data-kind="${kind}"]`);
  readonly panelAnswer = (questionId: string) => this.panel().locator(`[data-testid="attendees-panel-answer"][data-question-id="${questionId}"]`);
  readonly summaryToggle = () => this.page.getByTestId("attendees-summary-toggle");
  // QR scan mode (the camera is unavailable in tests: codes are typed).
  readonly scanButton = () => this.page.getByTestId("attendees-scan-button");
  readonly scanDialog = () => this.page.getByTestId("attendees-scan-dialog");
  readonly scanResult = () => this.page.getByTestId("attendees-scan-result");
  readonly scanCameraState = () => this.page.getByTestId("attendees-scan-camera-state");
  /** Types a check-in code into the open scan dialog and waits for the next result. */
  async scanCode(code: string) {
    const before = await this.scanResult().getAttribute("data-scan", { timeout: 500 }).catch(() => null);
    await this.scanDialog().getByTestId("attendees-scan-code-input").fill(code);
    await this.scanDialog().getByTestId("attendees-scan-code-submit").click();
    await expect(this.scanResult()).not.toHaveAttribute("data-scan", before ?? "none");
    return this.scanResult();
  }
  readonly rows = () => this.page.getByTestId("attendees-row");
  readonly row = (registrationId: string) =>
    this.page.locator(`[data-testid="attendees-row"][data-registration-id="${registrationId}"]`);
  readonly checkIn = (registrationId: string) => this.row(registrationId).getByTestId("attendees-row-check-in");
  readonly noShow = (registrationId: string) => this.row(registrationId).getByTestId("attendees-row-no-show");
  /** The answer cell of a row (the question's column). */
  readonly answer = (registrationId: string, questionId: string) => this.row(registrationId).locator(`td[data-column="q:${questionId}"]`);
  readonly summaryCount = (questionId: string, value: string) =>
    this.page.locator(
      `[data-testid="attendees-summary-question"][data-question-id="${questionId}"] [data-testid="attendees-summary-count"][data-value="${value}"]`,
    );
  readonly exportCsv = () => this.page.getByTestId("attendees-export-csv");
  readonly exportPeopleCsv = () => this.page.getByTestId("attendees-export-people-csv");
  // Ticket types: the per-type summary, the row's tickets and arrivals, and the panel's people and group check-in.
  readonly ticketSummary = (typeId: string) =>
    this.page.locator(`[data-testid="attendees-summary-ticket"][data-ticket-type-id="${typeId}"]`);
  readonly rowTickets = (registrationId: string) => this.row(registrationId).getByTestId("attendees-row-tickets");
  readonly rowArrived = (registrationId: string) => this.row(registrationId).getByTestId("attendees-row-arrived");
  readonly panelPeople = () => this.panel().getByTestId("attendees-panel-person");
  readonly panelGroupCheckIn = () => this.panel().getByTestId("group-check-in");
  // Walk-ins: the dialog, the count, the row badge and removal from the panel.
  readonly addWalkInButton = () => this.page.getByTestId("attendees-add-walk-in");
  readonly walkInDialog = () => this.page.getByTestId("walk-in-dialog");
  readonly walkInCount = () => this.page.getByTestId("attendees-walk-ins");
  readonly rowWalkIn = (registrationId: string) => this.row(registrationId).getByTestId("attendees-row-walk-in");
  readonly rowsWithWalkIn = () => this.rows().filter({ has: this.page.getByTestId("attendees-row-walk-in") });
  async addWalkIn(w: { name: string; email?: string; places?: number; keepInformed?: boolean }) {
    await this.addWalkInButton().click();
    const dialog = this.walkInDialog();
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("walk-in-name").fill(w.name);
    if (w.email) await dialog.getByTestId("walk-in-email").fill(w.email);
    if (w.places) await dialog.getByTestId("walk-in-places").selectOption(String(w.places));
    if (w.keepInformed) await dialog.getByTestId("walk-in-keep-informed").click();
    await dialog.getByTestId("walk-in-submit").click();
  }
  // Emails to attendees (organisers)
  readonly emailSettings = () => this.page.getByTestId("attendees-email-settings");
  readonly remindersSwitch = () => this.page.getByTestId("attendees-reminders-switch");
  readonly thankYouSwitch = () => this.page.getByTestId("attendees-thank-you-switch");
  readonly noShowSwitch = () => this.page.getByTestId("attendees-no-show-switch");
  // Feedback (organisers): results and the organisers' own questions.
  readonly feedback = () => this.page.getByTestId("attendees-feedback");
  readonly feedbackEmpty = () => this.page.getByTestId("feedback-results-empty");
  readonly feedbackCount = () => this.page.getByTestId("feedback-results-count");
  readonly feedbackAverage = () => this.page.getByTestId("feedback-results-average");
  readonly feedbackRating = (n: number) => this.page.locator(`[data-testid="feedback-results-rating"][data-rating="${n}"]`);
  readonly feedbackResponsesToggle = () => this.page.getByTestId("feedback-results-toggle");
  readonly feedbackResponses = () => this.page.getByTestId("feedback-response");
  readonly feedbackExportCsv = () => this.page.getByTestId("feedback-export-csv");
  readonly feedbackQuestionsToggle = () => this.page.getByTestId("feedback-questions-toggle");
  readonly feedbackFixedQuestions = () => this.page.getByTestId("feedback-fixed-questions");
  readonly feedbackQuestions = () => this.page.getByTestId("feedback-questions");
  readonly feedbackQuestionsSave = () => this.page.getByTestId("feedback-questions-save");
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
  /** Ticks these values in a column's filter (status, checked_in, places or `q:<question id>`), then closes it. */
  async filterBy(column: string, values: string[]) {
    await this.revealColumn(column);
    await this.filterButton(column).click();
    for (const v of values) await this.filterOption(v).click();
    await this.page.keyboard.press("Escape");
    await expect(this.filterPopover()).toBeHidden();
  }
  /**
   * Scrolls the table so a column's header sits clear of the sticky Name column (a narrow phone screen scrolls
   * columns under it; Playwright's own scrolling does not know about sticky cells).
   */
  async revealColumn(column: string) {
    await this.header(column).evaluate((el) => el.scrollIntoView({ block: "nearest", inline: "center" }));
  }
  /** Opens the answer summary (collapsed by default). */
  async openSummary() {
    if ((await this.summaryToggle().getAttribute("data-state")) !== "open") await this.summaryToggle().click();
  }
  /** Opens a registration's side panel by clicking its name cell. */
  async openRow(registrationId: string) {
    await this.row(registrationId).locator('td[data-column="name"]').click();
    await expect(this.panel()).toBeVisible();
  }
  /** Shares the list with a volunteer or trustee found by name. */
  async shareWith(user: { id: string; fullName: string }) {
    await this.shareSearch().fill(user.fullName);
    await this.candidate(user.id).getByTestId("attendees-share-add").click();
    await expect(this.share(user.id)).toBeVisible();
  }
  /** The downloaded CSV as text. */
  async downloadCsv(button = this.exportCsv()) {
    const download = this.page.waitForEvent("download");
    await button.click();
    const file = await download;
    const stream = await file.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return { name: file.suggestedFilename(), text: Buffer.concat(chunks).toString("utf8") };
  }
}
