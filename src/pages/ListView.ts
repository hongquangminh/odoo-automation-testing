import { Locator, Page, expect } from '@playwright/test';

export class ListView {
  readonly root: Locator;
  readonly rows: Locator;

  constructor(private readonly page: Page) {
    this.root = page.locator('.o_list_view').first();
    this.rows = this.root.locator('.o_data_row');
  }

  async search(text: string) {
    const input = this.page.locator('.o_searchview_input');
    await input.fill(text);
    await input.press('Enter');
  }

  row(text: string): Locator {
    return this.rows.filter({ hasText: text });
  }

  async openRow(text: string) {
    await this.row(text).first().locator('td.o_data_cell').first().click();
    await expect(this.page.locator('.o_form_view')).toBeVisible();
  }

  async clickNew() {
    await this.page.locator('.o_control_panel .o_list_button_add, .o_control_panel .o-kanban-button-new').filter({ visible: true }).first().click();
    await expect(this.page.locator('.o_form_view')).toBeVisible();
  }

  async expectCount(n: number) {
    await expect(this.rows).toHaveCount(n);
  }
}
