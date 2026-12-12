import { expect, type Page } from "@playwright/test";
import { APP_LOAD_TIMEOUT } from "../app";

/** /e/feedback?t= (the thank-you email's feedback link): the form while it is open, else a state message. */
export class FeedbackLinkPage {
  constructor(readonly page: Page) {}

  readonly root = () => this.page.getByTestId("feedback-link-page");
  readonly state = () => this.page.getByTestId("feedback-link-state");
  readonly form = () => this.page.getByTestId("feedback-form");

  /** An app path such as /e/feedback?t=… */
  async open(path: string) {
    await this.page.goto(path);
    await expect(this.root()).toBeVisible({ timeout: APP_LOAD_TIMEOUT });
  }

  async expectState(state: string) {
    await expect(this.state()).toHaveAttribute("data-state", state, { timeout: APP_LOAD_TIMEOUT });
  }
}
