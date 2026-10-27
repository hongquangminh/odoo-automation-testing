import { Page, expect } from '@playwright/test';

/** Màn hình bán hàng tại quầy (app "Open Register" của Point of Sale), tách biệt với giao diện quản lý. */
export class PosTerminal {
  constructor(private readonly page: Page) {}

  /** Từ bảng điều khiển POS: mở quầy của cửa hàng (hoặc vào tiếp nếu phiên đang mở dở) rồi đợi màn hình bán hàng. */
  async open(shop: string) {
    const card = this.page.locator('.o_kanban_record').filter({ hasText: shop }).first();
    await card.getByRole('button', { name: /^(Open Register|Continue Selling)$/ }).click();
    const opening = this.page.getByRole('button', { name: 'Open Register', exact: true });
    await expect(opening.or(this.products().first())).toBeVisible({ timeout: 30_000 });
    if (await opening.isVisible()) await opening.click(); // hộp thoại "Opening Control"
    await expect(this.products().first()).toBeVisible();
  }

  /** Bấm sản phẩm trên lưới, rồi gõ số lượng bằng bàn phím số của POS (mặc định mỗi lần bấm là 1). */
  async addProduct(name: string, qty = 1) {
    await this.products().filter({ hasText: name }).first().click();
    // đợi dòng hàng được chọn rồi mới gõ số, nếu không số gõ sớm bị mất
    const line = this.page.locator('.orderline.selected').filter({ hasText: name });
    await expect(line).toBeVisible();
    if (qty !== 1) for (const digit of String(qty)) await this.page.locator(`.numpad-button[value="${digit}"]`).click();
    await expect(line.locator('.qty')).toHaveText(String(qty));
  }

  /** Payment → chọn phương thức → Validate, đợi màn hình "Payment Successful" rồi sang đơn mới. */
  async pay(method: string) {
    await this.page.getByRole('button', { name: 'Payment', exact: true }).click();
    await this.page.locator('.paymentmethod').filter({ hasText: method }).first().click();
    await this.page.getByRole('button', { name: 'Validate', exact: true }).click();
    await expect(this.page.getByText('Payment Successful')).toBeVisible();
    await this.page.getByRole('button', { name: 'New Order', exact: true }).click();
    await expect(this.products().first()).toBeVisible();
  }

  /** Menu ≡ → Close Register. Số tiền đếm để trống nên POS hỏi "Proceed Anyway" khi lệch, bấm tiếp để ghi sổ. */
  async close() {
    await this.page.locator('.pos-rightheader .fa-bars').click();
    await this.page.getByText('Close Register', { exact: true }).click();
    await this.page.locator('.close-pos-popup').getByRole('button', { name: 'Close Register', exact: true }).click();
    const proceed = this.page.getByRole('button', { name: 'Proceed Anyway' });
    await expect(proceed.or(this.page.locator('.o_login_screen, .login-overlay, [class*=login]').first())).toBeVisible();
    if (await proceed.isVisible()) await proceed.click();
    // đóng xong POS quay về màn hình đăng nhập quầy (/pos/ui/<id>/login)
    await expect(this.page).toHaveURL(/\/login$/);
  }

  private products() {
    return this.page.locator('article.product');
  }
}
