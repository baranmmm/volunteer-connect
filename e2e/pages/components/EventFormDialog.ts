import { expect, type Page } from "@playwright/test";
import { pickOption } from "./select";

export type RepeatFreq = "none" | "daily" | "weekly" | "monthly" | "yearly" | "custom";
export type RepeatEnds = "never" | "on" | "after";
/** Collapsible sections of the form; all start collapsed every time the form opens. */
export type EventFormSection = "description" | "location" | "registration" | "tickets" | "questions" | "audience" | "files" | "repeat";
export type MeetingRepeatFreq = "none" | "weekly" | "monthly";

/**
 * The create/edit event form (EventForm), including the repeat controls. Title, category, date/time and place are
 * always visible; open a section (openSection) before using its fields (capacity, audience, files, repeat, ...).
 * With the category "meeting" it becomes the meeting form (invitees, meeting repeat).
 */
export class EventFormDialog {
  constructor(readonly page: Page) {}

  get root() {
    return this.page.getByTestId("event-form");
  }
  readonly title = () => this.root.getByTestId("event-form-title");
  readonly location = () => this.root.getByTestId("event-form-location");
  readonly address = () => this.root.getByTestId("event-form-address");
  readonly postcode = () => this.root.getByTestId("event-form-postcode");
  readonly venueSearch = () => this.root.getByTestId("event-form-venue-search");
  readonly venueSuggestions = () => this.root.getByTestId("event-form-venue-suggestion");
  readonly venueSearchNone = () => this.root.getByTestId("event-form-venue-search-none");
  readonly pinMap = () => this.root.getByTestId("event-form-pin-map");
  /** Timed Start/End: a date input plus a quarter-hour time list (London wall clock). */
  readonly startDate = () => this.root.getByTestId("event-form-start-date");
  readonly startTime = () => this.root.getByTestId("event-form-start-time");
  readonly endDate = () => this.root.getByTestId("event-form-end-date");
  readonly endTime = () => this.root.getByTestId("event-form-end-time");
  /** An option of an open time list, e.g. timeOption("start", "18:00"). */
  timeOption(side: "start" | "end", time: string) {
    return this.page.getByTestId(`event-form-${side}-time-option-${time}`);
  }
  readonly repeat = () => this.root.getByTestId("event-form-repeat");
  readonly repeatEnds = () => this.root.getByTestId("event-form-repeat-ends");
  readonly repeatCount = () => this.root.getByTestId("event-form-repeat-count");
  readonly repeatUntil = () => this.root.getByTestId("event-form-repeat-until");
  readonly summary = () => this.root.getByTestId("event-repeat-summary");
  readonly publishButton = () => this.root.getByTestId("event-form-publish");
  readonly capacity = () => this.root.getByTestId("event-form-capacity");
  readonly registrationEnabled = () => this.root.getByTestId("event-form-registration-enabled");
  readonly category = () => this.root.getByTestId("event-form-category");
  readonly invitees = () => this.root.getByTestId("event-form-invitees");
  readonly meetingRepeatCount = () => this.root.getByTestId("event-form-meeting-repeat-count");
  /** Files section (open it first): the file input, the listed files and each image's "Show in public gallery". */
  readonly fileInput = () => this.root.getByTestId("event-form-file-input");
  readonly fileItems = () => this.root.getByTestId("event-form-file-item");
  readonly filesError = () => this.root.locator("#event-form-files-error");
  readonly galleryTick = (index: number) => this.fileItems().nth(index).getByTestId("event-form-file-gallery");
  /** "Choose from Media" (branch events whose branch gallery has photos) and its picker dialog. */
  readonly coverFromMedia = () => this.root.getByTestId("event-form-cover-from-media");
  readonly mediaPicker = () => this.page.getByTestId("event-form-cover-media-dialog");
  readonly mediaPickerPhoto = (photoId: string) =>
    this.mediaPicker().locator(`[data-testid="event-form-cover-media-photo"][data-photo-id="${photoId}"]`);
  /** "Location to be announced" (single in-person events). */
  readonly locationTba = () => this.root.getByTestId("event-form-location-tba");
  /** Places per registration (registration section, single events with registration on). */
  readonly maxPlaces = () => this.root.getByTestId("event-form-max-places");
  /** Attaches an image through the files section and waits until it is listed. */
  async attachImage(name: string, buffer: Buffer, mimeType = "image/png") {
    await this.openSection("files");
    const before = await this.fileItems().count();
    await this.fileInput().setInputFiles({ name, mimeType, buffer });
    await expect(this.fileItems()).toHaveCount(before + 1);
  }
  section(name: EventFormSection) {
    return this.root.getByTestId(`event-form-section-${name}`);
  }
  sectionToggle(name: EventFormSection) {
    return this.root.getByTestId(`event-form-section-${name}-toggle`);
  }

  /** Expands a section (no-op when it is already open). */
  async openSection(name: EventFormSection) {
    const toggle = this.sectionToggle(name);
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  }
  async chooseCategory(category: string) {
    await pickOption(this.page, "event-form-category", "event-form-category-option", category);
  }
  /** Meeting form: picks an invitee in the people combobox by user id. */
  async invite(userId: string) {
    await this.root.getByTestId("event-form-invitees-open").click();
    await this.page.locator(`[data-testid="event-form-invitees-option"][data-user-id="${userId}"]`).click();
    await this.page.keyboard.press("Escape");
    await expect(this.invitees().locator(`[data-testid="event-form-invitees-chip"][data-user-id="${userId}"]`)).toBeVisible();
  }
  /** Meeting form: repeat weekly/monthly every `interval`, `count` occurrences. */
  async meetingRepeat(freq: MeetingRepeatFreq, interval = 1, count?: number) {
    await this.openSection("repeat");
    await pickOption(this.page, "event-form-meeting-repeat-freq", "event-form-meeting-repeat-freq-option", freq);
    if (freq === "none") return;
    await pickOption(this.page, "event-form-meeting-repeat-interval", "event-form-meeting-repeat-interval-option", String(interval));
    if (count !== undefined) await this.meetingRepeatCount().fill(String(count));
  }

  async chooseTime(side: "start" | "end", time: string) {
    await pickOption(this.page, `event-form-${side}-time`, `event-form-${side}-time-option`, time);
  }
  /** Fills the date and picks the time; `local` is "YYYY-MM-DDTHH:mm". */
  async setStart(local: string) {
    await this.startDate().fill(local.slice(0, 10));
    await this.chooseTime("start", local.slice(11, 16));
  }

  async chooseRepeat(freq: RepeatFreq) {
    await this.openSection("repeat");
    await pickOption(this.page, "event-form-repeat", "event-form-repeat-option", freq);
  }
  async chooseEnds(ends: RepeatEnds) {
    await this.openSection("repeat");
    await pickOption(this.page, "event-form-repeat-ends", "event-form-repeat-ends-option", ends);
  }

  // Registration questions (questions section).
  readonly questions = () => this.root.getByTestId("event-questions-item");
  readonly question = (index: number) => this.questions().nth(index);
  readonly addQuestion = () => this.root.getByTestId("event-questions-add");
  readonly questionTemplate = () => this.root.getByTestId("event-questions-template");
  readonly questionsError = () => this.root.locator("#event-form-questions-error");
  /** Adds a question at the end and fills it; `options` one per entry (choice types). */
  async addQuestionOf(question: { label: string; type?: string; required?: boolean; options?: string[]; help?: string }) {
    await this.openSection("questions");
    const index = await this.questions().count();
    await this.addQuestion().click();
    const item = this.question(index);
    if (question.type) await item.getByTestId("event-questions-type").selectOption(question.type);
    await item.getByTestId("event-questions-label").fill(question.label);
    if (question.help) await item.getByTestId("event-questions-help").fill(question.help);
    if (question.options) await item.getByTestId("event-questions-options").fill(question.options.join("\n"));
    if (question.required) await item.getByTestId("event-questions-required").click();
  }
  // Ticket types (tickets section).
  readonly ticketTypes = () => this.root.getByTestId("ticket-types-item");
  readonly ticketType = (index: number) => this.ticketTypes().nth(index);
  readonly collectNames = () => this.root.getByTestId("ticket-types-collect-names");
  readonly ticketsError = () => this.root.locator("#event-form-tickets-error");
  /** Adds a ticket type at the end and fills it (price in pounds, empty for free). */
  async addTicketType(type: { name: string; price?: string; capacity?: number; countsTowardCapacity?: boolean; membersOnly?: boolean }) {
    await this.openSection("tickets");
    const index = await this.ticketTypes().count();
    await this.root.getByTestId("ticket-types-add").click();
    const item = this.ticketType(index);
    await item.getByTestId("ticket-types-name").fill(type.name);
    if (type.price) await item.getByTestId("ticket-types-price").fill(type.price);
    if (type.capacity) await item.getByTestId("ticket-types-capacity").fill(String(type.capacity));
    if (type.countsTowardCapacity === false) await item.getByTestId("ticket-types-counts").click();
    if (type.membersOnly) await item.getByTestId("ticket-types-members-only").click();
  }
  /** "Public" in the audience section. */
  async choosePublic() {
    await this.openSection("audience");
    await pickOption(this.page, "event-form-audience", "event-form-audience-option", "public");
  }
  /** "Your event is live" (EventLiveDialog), shown when a public event goes live. */
  readonly liveDialog = () => this.page.getByTestId("event-live-dialog");
  /** Publishes and waits for the form to close; "Your event is live" is closed too, unless the test needs it. */
  async publish({ keepLiveDialog = false } = {}) {
    await this.publishButton().click();
    await expect(this.root).toBeHidden({ timeout: 20_000 });
    // The dialog opens in the same update that closes the form, so one look is enough.
    if (keepLiveDialog || !(await this.liveDialog().isVisible())) return;
    await this.liveDialog().getByTestId("event-live-close").click();
    await expect(this.liveDialog()).toHaveCount(0);
  }
  /** "Save draft" (also unpublishes a published event). */
  async saveDraft() {
    await this.root.getByTestId("event-form-save-draft").click();
    await expect(this.root).toBeHidden({ timeout: 20_000 });
  }
}
