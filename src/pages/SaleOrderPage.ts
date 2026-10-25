import { expect } from '@playwright/test';
import { FormView } from './FormView';

/** Form Báo giá / Đơn bán hàng (sale.order). */
export class SaleOrderPage extends FormView {
  async setCustomer(name: string) {
    await this.selectMany2one('partner_id', name);
  }

  async addProduct(name: string, qty?: number) {
    await this.field('order_line').locator('.o_field_x2many_list_row_add a').first().click();
    const row = this.field('order_line').locator('.o_data_row.o_selected_row');
    // Odoo 17+ hiển thị product_template_id trên dòng; product_id là cột ẩn tùy chọn
    const productField = row.locator('.o_field_widget[name="product_template_id"], .o_field_widget[name="product_id"]').first();
    const fieldName = await productField.getAttribute('name');
    await this.selectMany2one(fieldName!, name, row);
    if (qty !== undefined) {
      const qtyInput = row.locator('.o_field_widget[name="product_uom_qty"] input');
      await qtyInput.fill(String(qty));
      await qtyInput.press('Tab');
    }
  }

  async confirm() {
    await this.clickButton('action_confirm');
    await expect(this.root.locator('button[name="action_confirm"]:visible')).toHaveCount(0);
  }
}
