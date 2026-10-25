import { Locator, Page, expect } from '@playwright/test';

/** Thao tác chung với form view của Odoo. Field được tìm theo tên kỹ thuật (name="..."). */
export class FormView {
  readonly root: Locator;

  constructor(protected readonly page: Page) {
    this.root = page.locator('.o_form_view').first();
  }

  field(name: string): Locator {
    return this.root.locator(`.o_field_widget[name="${name}"]`).first();
  }

  async fill(name: string, value: string) {
    await this.field(name).locator('input, textarea').first().fill(value);
  }

  /** Chọn giá trị cho many2one: gõ text rồi click gợi ý khớp. */
  async selectMany2one(name: string, text: string, scope: Locator = this.root) {
    const input = scope.locator(`.o_field_widget[name="${name}"] input`).first();
    await input.fill(text);
    await this.page.locator('.o-autocomplete--dropdown-menu .o-autocomplete--dropdown-item')
      .filter({ hasText: text }).first().click();
    await expect(input).toHaveValue(new RegExp(escapeRegex(text)));
  }

  async clickButton(name: string) {
    await this.page.locator(`.o_form_view button[name="${name}"]:visible`).first().click();
  }

  async save() {
    const save = this.page.locator('.o_form_button_save');
    if (await save.isVisible()) await save.click();
    await expect(this.page.locator('.o_form_status_indicator .o_form_button_save')).toBeHidden();
  }

  async expectStatus(text: string | RegExp) {
    await expect(this.root.locator('.o_statusbar_status .o_arrow_button_current')).toHaveText(text);
  }

  /** ID bản ghi lấy từ URL, vd /odoo/action-sale.action_quotations/42 → 42. */
  async recordId(): Promise<number> {
    await expect(this.page).toHaveURL(/\/\d+(\?|$)/);
    return Number(this.page.url().match(/\/(\d+)(?:\?|$)/)![1]);
  }
}

export function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
