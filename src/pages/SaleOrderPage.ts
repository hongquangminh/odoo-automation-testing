import { expect } from '@playwright/test';
import { FormView } from './FormView';

/** Form Báo giá / Đơn bán hàng (sale.order). */
export class SaleOrderPage extends FormView {
  async setCustomer(name: string) {
    await this.selectMany2one('partner_id', name);
  }

  async confirm() {
    await this.clickButton('action_confirm');
    await expect(this.root.locator('button[name="action_confirm"]:visible')).toHaveCount(0);
  }
}
