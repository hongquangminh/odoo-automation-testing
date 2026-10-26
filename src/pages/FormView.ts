import { Locator, Page, expect } from '@playwright/test';

/** Thao tác chung với form view của Odoo. Field được tìm theo tên kỹ thuật (name="..."). */
export class FormView {
  readonly root: Locator;
  /** Ô many2one trên form đã chọn bằng bước "Nhập": Enterprise có thể xóa trắng sau đó (partner_autocomplete), nên kiểm tra lại trước khi lưu */
  private readonly picked: { input: Locator; text: string }[] = [];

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
    await this.pickAutocomplete(scope.locator(`.o_field_widget[name="${name}"] input`).first(), text);
  }

  /** Gõ vào ô có gợi ý (many2one) và click gợi ý khớp, chờ Odoo nhận giá trị. */
  async pickAutocomplete(input: Locator, text: string, remember = false) {
    const menu = this.page.locator('.o-autocomplete--dropdown-menu');
    const item = menu.locator('.o-autocomplete--dropdown-item:not(.o_m2o_dropdown_option)').filter({ hasText: text }).first();
    // Enterprise đôi khi trả danh sách rỗng (chỉ dòng Create) khi gõ lúc đang "Searching Autocomplete...": gõ lại tới khi có gợi ý
    await expect(async () => {
      await input.fill('');
      await input.fill(text);
      // chờ hết "Loading...", không click vào dòng Create/Search more
      await expect(menu.locator('.o_loading')).toHaveCount(0, { timeout: 3_000 });
      await expect(item).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    await item.click();
    await expect(menu).toBeHidden();
    await expect(input).toHaveValue(new RegExp(escapeRegex(text)));
    if (remember) this.picked.push({ input, text });
  }

  /** Chọn lại ô many2one nào bị Odoo xóa trắng sau khi đã nhập (vd khi thêm dòng sản phẩm) */
  private async restorePicked() {
    for (const { input, text } of this.picked) {
      if (!new RegExp(escapeRegex(text)).test(await input.inputValue())) await this.pickAutocomplete(input, text);
    }
  }

  /** Thêm dòng sản phẩm vào bảng dòng đầu tiên trên form: đơn bán, đơn mua, phiếu kho... */
  async addProduct(name: string, qty?: number) {
    await this.root.locator('.o_field_x2many_list_row_add a').filter({ visible: true }).first().click();
    const row = this.root.locator('.o_data_row.o_selected_row');
    // Đơn bán Odoo 17+ hiển thị product_template_id trên dòng; đơn mua, phiếu kho dùng product_id
    const productField = row.locator('.o_field_widget[name="product_template_id"], .o_field_widget[name="product_id"]').first();
    await this.selectMany2one((await productField.getAttribute('name'))!, name, row);
    if (qty !== undefined) {
      // product_uom_qty: đơn bán / nhu cầu phiếu kho, product_qty: đơn mua
      const qtyInput = row.locator('.o_field_widget[name="product_uom_qty"] input, .o_field_widget[name="product_qty"] input').first();
      await qtyInput.fill(String(qty));
      await qtyInput.press('Tab');
    }
  }

  /** Ô trong bảng dòng: dòng chứa chữ `rowText`, cột có tiêu đề `column` (vd "Quantity"). */
  async lineCell(rowText: string, column: string): Promise<Locator> {
    const list = this.root.locator('.o_field_x2many .o_list_renderer').filter({ visible: true })
      .filter({ has: this.page.locator('.o_data_row', { hasText: rowText }) }).first();
    await expect(list, `Không thấy dòng có chữ "${rowText}"`).toBeVisible();
    const headers = await list.locator('thead th').allInnerTexts();
    const col = headers.findIndex((h) => h.trim().toLowerCase() === column.trim().toLowerCase());
    if (col < 0) throw new Error(`Không thấy cột "${column}". Các cột: ${headers.map((h) => h.trim()).filter(Boolean).join(', ')}`);
    return list.locator('.o_data_row', { hasText: rowText }).first().locator('td').nth(col);
  }

  async clickButton(name: string) {
    await this.page.locator(`.o_form_view button[name="${name}"]:visible`).first().click();
  }

  async save() {
    await this.restorePicked();
    const save = this.page.locator('.o_form_status_indicator .o_form_button_save');
    // click có thể bị bỏ qua khi Odoo còn đang xử lý onchange của dòng vừa nhập: bấm lại tới khi lưu xong
    await expect(async () => {
      if (await save.isVisible()) await save.click({ timeout: 3_000 });
      await expect(save).toBeHidden({ timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    this.picked.length = 0;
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
