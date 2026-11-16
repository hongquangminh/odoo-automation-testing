import { Page, expect } from '@playwright/test';
import { escapeRegex } from './FormView';

/** Màn hình bán hàng tại quầy (app "Open Register" của Point of Sale), tách biệt với giao diện quản lý. */
export class PosTerminal {
  /** `alias`: cách ghi khác của một nhãn theo ngôn ngữ giao diện của tài khoản (POS tiếng Việt: "Open Register" → "Mở sổ"...). */
  constructor(private readonly page: Page, private readonly alias: (text: string) => Promise<string[]> = async () => []) {}

  /** Nhãn tiếng Anh + các bản dịch → một biểu thức khớp nguyên từ, không phân biệt hoa/thường. */
  private async word(...texts: string[]) {
    const all = [...texts, ...(await Promise.all(texts.map(this.alias))).flat()];
    return new RegExp(`(?<![\\p{L}])(?:${all.map(escapeRegex).join('|')})(?![\\p{L}])`, 'iu');
  }

  /** Từ bảng điều khiển POS: mở quầy của cửa hàng (hoặc vào tiếp nếu phiên đang mở dở) rồi đợi màn hình bán hàng. */
  async open(shop: string) {
    const card = this.page.locator('.o_kanban_record').filter({ hasText: shop }).first();
    const start = card.getByRole('button', { name: await this.word('Open Register', 'New Session', 'Continue Selling') });
    // phiên mới (nút Open Register/New Session) thì có hộp thoại Opening Control nếu cửa hàng bật đếm tiền, nhưng máy chủ chậm (Enterprise) hiện nó sau cả chục giây; phiên đang mở dở thì không có
    const isNew = !(await this.word('Continue Selling')).test(await start.innerText());
    await start.click();
    const opening = this.page.getByRole('dialog').getByRole('button', { name: await this.word('Open Register', 'Open Session') });
    await expect(opening.or(this.products().first()).first()).toBeVisible({ timeout: 30_000 });
    // hộp thoại "Opening Control": từ 18 lưới sản phẩm hiện trước hộp thoại (máy chậm như CI hiện sau cả màn hình loading), phiên đang mở dở thì không có hộp thoại
    await expect(this.page.locator('.pos-loader')).toHaveCount(0, { timeout: 30_000 });
    if (await opening.waitFor({ state: 'visible', timeout: isNew ? 20_000 : 5_000 }).then(() => true, () => false)) await opening.click();
    await expect(this.products().first()).toBeVisible();
  }

  /** Bấm sản phẩm trên lưới, rồi gõ số lượng bằng bàn phím số của POS (mặc định mỗi lần bấm là 1). */
  async addProduct(name: string, qty = 1) {
    await this.products().filter({ hasText: name }).first().click();
    // đợi dòng hàng được chọn rồi mới gõ số, nếu không số gõ sớm bị mất
    const line = this.page.locator('.orderline.selected').filter({ hasText: name });
    await expect(line).toBeVisible();
    // bàn phím số: 18+ là .numpad-button[value], 17 là nút thường; số lượng hiển thị "1" (19) hoặc "1.00" (17)
    if (qty !== 1) for (const digit of String(qty)) await this.page.locator(`.numpad-button[value="${digit}"], .numpad button`).filter({ hasText: new RegExp(`^${escapeRegex(digit)}$`) }).first().click();
    await expect(line.locator('.qty')).toHaveText(new RegExp(`^${escapeRegex(String(qty))}(\\.0+)?$`));
  }

  /** Payment → chọn phương thức → Validate, đợi màn hình "Payment Successful" rồi sang đơn mới. */
  async pay(method: string) {
    // nút có thêm biểu tượng nên tên đầy đủ không chỉ là "Payment" (17)
    await this.page.getByRole('button', { name: await this.word('Payment') }).first().click();
    await this.page.locator('.paymentmethod').filter({ hasText: method }).first().click();
    // 17: nút Validate là <div> chứ không phải <button>
    await this.page.getByRole('button', { name: await this.word('Validate') }).or(this.page.locator('.button.next.validation')).first().click();
    await expect(this.page.getByText(await this.word('Payment Successful'))).toBeVisible();
    await this.page.getByRole('button', { name: await this.word('New Order') }).click();
    await expect(this.products().first()).toBeVisible();
  }

  /** Menu ≡ → Close Register. Số tiền đếm để trống nên POS hỏi "Proceed Anyway" khi lệch, bấm tiếp để ghi sổ. */
  async close() {
    await this.page.locator('.pos-rightheader .fa-bars').or(this.page.locator('.fa-bars, .oi-bars')).first().click(); // 17: không có .pos-rightheader
    // 17 gọi là "Close Session" và hộp thoại đóng quầy không có class .close-pos-popup
    const close = await this.word('Close Register', 'Close Session');
    await this.page.getByText(close).first().click();
    await this.page.locator('.close-pos-popup, .modal').getByRole('button', { name: close }).click();
    const proceed = this.page.getByRole('button', { name: await this.word('Proceed Anyway') });
    // đóng xong POS tải lại và quay về màn hình đăng nhập quầy (/pos/ui/<id>/login), máy chủ chậm có thể mất cả phút
    await expect(async () => {
      if (await proceed.isVisible()) await proceed.click();
      // 17 đóng xong về giao diện quản lý; 18 về màn hình có nút "Open Register" ngay tại /pos/ui
      if (/\/login$|\/web|\/odoo/.test(this.page.url())) return;
      await expect(this.page.getByText(await this.word('Open Register')).first()).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 90_000 });
  }

  private products() {
    return this.page.locator('article.product');
  }
}
