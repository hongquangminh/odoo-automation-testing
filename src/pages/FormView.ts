import { Locator, Page, expect } from '@playwright/test';

/** Thao tác chung với form view của Odoo. Field được tìm theo tên kỹ thuật (name="..."). */
export class FormView {
  readonly root: Locator;
  /** Ô many2one trên form đã chọn bằng bước "Nhập": Enterprise có thể xóa trắng sau đó (partner_autocomplete), nên kiểm tra lại trước khi lưu */
  private readonly picked = new Map<string, { input: Locator; text: string }>();

  constructor(protected readonly page: Page) {
    this.root = page.locator('.o_form_view').first();
  }

  /** Xóa danh sách ô đã nhớ khi chuyển màn hình hoặc sau khi lưu */
  clearPicked() {
    this.picked.clear();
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
  async pickAutocomplete(input: Locator, text: string, key?: string, clears = false) {
    const menu = this.page.locator('.o-autocomplete--dropdown-menu');
    // "[mã] Tên" (cách Odoo 17 hiện sản phẩm): giao diện khác hiện "Tên" rồi mã ở cuối, nên so theo tên và mã riêng
    const coded = /^\[([^\]]+)\]\s*(.+)$/.exec(text);
    const name = coded ? coded[2] : text;
    let matches = menu.locator('.o-autocomplete--dropdown-item:not(.o_m2o_dropdown_option)').filter({ hasText: name });
    if (coded) matches = matches.filter({ hasText: coded[1] });
    // Enterprise đôi khi trả danh sách rỗng (chỉ dòng Create) khi gõ lúc đang "Searching Autocomplete...": gõ lại tới khi có gợi ý
    await expect(async () => {
      await input.fill('');
      await input.fill(text);
      // chờ hết "Loading...", không click vào dòng Create/Search more
      await expect(menu.locator('.o_loading')).toHaveCount(0, { timeout: 3_000 });
      await expect(matches.first()).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 20_000 }).catch(async () => {
      const shown = (await menu.locator('.o-autocomplete--dropdown-item:not(.o_m2o_dropdown_option)').allInnerTexts()).map((t) => t.trim()).filter(Boolean);
      throw new Error(`Không có gợi ý nào khớp "${text}"${key ? ` ở ô "${key}"` : ''}: bản ghi này chưa có trong Odoo hoặc tên khác${shown.length ? `. Gợi ý đang hiện: ${shown.slice(0, 5).join(', ')}` : ''}`);
    });
    // hasText không phân biệt hoa/thường nên so khớp chính xác và kiểm tra giá trị cũng vậy (kịch bản ghi "ncc công ty", Odoo hiện "NCC Công Ty")
    const exact = matches.filter({ hasText: new RegExp(`^\\s*${escapeRegex(name)}\\s*$`, 'i') });
    // không có dòng trùng hẳn thì thử theo mã sản phẩm đứng trước (trong ngoặc vuông) hoặc cuối dòng gợi ý: "XD-DV-BTD" không chọn nhầm "XD-DV-BTD2"
    const byCode = matches.filter({ hasText: new RegExp(`^\\s*((.*[^\\w-])?${escapeRegex(text)}|\\[${escapeRegex(text)}\\].*)\\s*$`, 'is') });
    const candidates = await exact.count() ? exact : (await byCode.count()) ? byCode : matches;
    if (await candidates.count() !== 1) throw new Error(`Có nhiều gợi ý khớp "${text}". Nhập tên đầy đủ để chọn đúng bản ghi.`);
    const item = candidates.first();
    // chuột còn nằm trên ô vừa bấm thì tooltip của Odoo hiện ra che gợi ý: đưa chuột đi chỗ khác
    await this.page.mouse.move(0, 0);
    await item.click();
    await expect(menu).toBeHidden();
    // Auto-Complete trên hóa đơn mua nạp dữ liệu từ đơn mua rồi tự xóa ô nên không so lại giá trị
    // ô nhiều giá trị (Lệnh chuyển hàng của Chi phí nhập kho...): chọn xong ô nhập trống và giá trị hiện thành thẻ bên cạnh
    const tags = input.locator('xpath=ancestor::*[contains(@class,"o_field_many2many_tags")][1]');
    if (await tags.count()) await expect(tags.locator('.o_tag').filter({ hasText: new RegExp(escapeRegex(text), 'i') }).first()).toBeVisible();
    else if (!clears) await expect(input).toHaveValue(new RegExp(escapeRegex(name), 'i'));
    if (key) this.picked.set(key, { input, text });
  }

  /** Chọn lại ô many2one nào bị Odoo xóa trắng sau khi đã nhập (vd khi thêm dòng sản phẩm) */
  private async restorePicked() {
    for (const [key, { input, text }] of this.picked) {
      if (!(await input.inputValue()).trim()) await this.pickAutocomplete(input, text, key);
    }
  }

  /** Thêm dòng sản phẩm vào bảng dòng đầu tiên trên form: đơn bán, đơn mua, phiếu kho... */
  async addProduct(name: string, qty?: number) {
    const list = this.root.locator('.o_field_x2many .o_list_renderer').filter({ visible: true }).first();
    await this.showProductColumn(list);
    const before = await list.locator('.o_data_row').count();
    await this.root.locator('.o_field_x2many_list_row_add a').filter({ visible: true }).first().click();
    // dòng mới là dòng thứ before+1: dòng trước còn đang đóng lại thì `.o_selected_row` chưa chắc là dòng mới (thêm dòng thứ 2 bị gõ đè vào dòng 1)
    const row = list.locator('.o_data_row').nth(before);
    await expect(row).toHaveClass(/o_selected_row/);
    const productField = row.locator('.o_field_widget[name="product_template_id"], .o_field_widget[name="product_id"]').first();
    await this.selectMany2one((await productField.getAttribute('name'))!, name, row);
    if (qty !== undefined) {
      // product_uom_qty: đơn bán / nhu cầu phiếu kho, product_qty: đơn mua
      // quantity: dòng hóa đơn (chỉ dùng khi không có cột nhu cầu, vì phiếu kho cũng có cột quantity là số đã làm)
      const demand = row.locator('.o_field_widget[name="product_uom_qty"] input, .o_field_widget[name="product_qty"] input');
      const qtyInput = ((await demand.count()) ? demand : row.locator('.o_field_widget[name="quantity"] input')).first();
      await qtyInput.fill(String(qty));
      await qtyInput.press('Tab');
    }
  }

  /** Dòng hóa đơn mua ẩn cột Product (cột tùy chọn): bật lên để chọn sản phẩm */
  private async showProductColumn(list: Locator) {
    // cột đang hiện (nhận theo tên kỹ thuật để không phụ thuộc ngôn ngữ: "Sản phẩm" ở tiếng Việt)
    if (await list.locator('thead th[data-name="product_id"], thead th[data-name="product_template_id"]').count()) return;
    if (await list.locator('thead th').filter({ hasText: /^\s*(Product|Sản phẩm)\s*$/ }).count()) return;
    if (await list.locator('thead th[data-name="product_id"], thead th[data-name="product_template_id"]').count()) return; // giao diện không phải tiếng Anh: cột sản phẩm đã hiện
    const toggle = list.locator('.o_optional_columns_dropdown_toggle, .o_optional_columns_dropdown button').first();
    if (!(await toggle.count())) return;
    await toggle.click();
    // Product không phải cột tuỳ chọn (đơn bán: cột luôn hiện, chỉ chưa vẽ xong lúc kiểm tra ở trên) thì menu không có mục này: đóng menu, không chờ
    const items = this.page.locator('.o-dropdown--menu .dropdown-item');
    await items.first().waitFor();
    const product = items.filter({ hasText: /^\s*(Product|Sản phẩm)\s*$/ }).first();
    if (await product.count()) await product.click();
    await this.page.keyboard.press('Escape');
  }

  /** Ô trong bảng dòng: dòng chứa chữ `rowText`, cột có tiêu đề `column` (vd "Quantity") hoặc một trong `aliases` (bản dịch của giao diện). */
  async lineCell(rowText: string, column: string, aliases: string[] = []): Promise<Locator> {
    // vừa bấm nút/nút thống kê sang màn hình khác thì bảng dòng cũ còn hiện thêm vài trăm ms: thử lại tới khi thấy bảng mới
    let cell!: Locator;
    await expect(async () => { cell = await this.findCell(rowText, column, aliases); }).toPass({ timeout: 10_000, intervals: [250, 500, 1_000] });
    return cell;
  }

  private async findCell(rowText: string, column: string, aliases: string[]): Promise<Locator> {
    // hộp thoại đang mở (Create RFQ...): bảng dòng trong hộp thoại, không phải bảng của form nằm sau lớp phủ
    const dialog = this.page.locator('.modal:visible .o_form_view');
    const root = (await dialog.count()) ? dialog.last() : this.root;
    const lists = root.locator('.o_field_x2many .o_list_renderer').filter({ visible: true });
    // chọn bảng và dòng theo số thứ tự: dòng đang sửa (đơn bán) có ô sản phẩm là ô nhập nên chữ nằm trong value của input, không có trong innerText
    const target = rowText.trim().toLowerCase();
    const productCells = 'td[name="product_id"], td[name="product_template_id"], .o_field_widget[name="product_id"], .o_field_widget[name="product_template_id"]';
    const shown = async (loc: Locator) => [...(await loc.allInnerTexts()), ...(await loc.locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value)))].map((t) => t.trim().toLowerCase());
    const candidates: { list: Locator; row: Locator; exact: boolean }[] = [];
    for (const list of await lists.all()) {
      for (const row of await list.locator('.o_data_row').all()) {
        if (!(await shown(row)).some((text) => text.includes(target))) continue;
        candidates.push({ list, row, exact: (await shown(row.locator(productCells))).some((label) => label === target) });
      }
    }
    if (!candidates.length) throw new Error(`Không thấy dòng có chữ "${rowText}"`);
    const exact = candidates.filter((candidate) => candidate.exact);
    const matches = exact.length ? exact : candidates;
    if (matches.length !== 1) throw new Error(`Có ${matches.length} dòng khớp "${rowText}". Nhập tên đầy đủ để chọn đúng dòng.`);
    const { list, row } = matches[0];
    const headers = list.locator('thead th');
    const titles = await headers.allInnerTexts();
    const wants = [column, ...aliases].map((c) => c.trim().toLowerCase());
    // ưu tiên tiêu đề hiển thị; không khớp thì nhận tên field (th[data-name]) để chạy được trên giao diện đã dịch ("Số lượng")
    const names = await headers.evaluateAll((els) => els.map((el) => (el.getAttribute('data-name') ?? '').toLowerCase()));
    const col = titles.findIndex((h) => wants.includes(h.trim().toLowerCase()));
    const at = col < 0 ? names.findIndex((name) => wants.includes(name)) : col;
    if (at < 0) throw new Error(`Không thấy cột "${column}". Các cột: ${titles.map((h) => h.trim()).filter(Boolean).join(', ')}`);
    return row.locator('td').nth(at);
  }

  async clickButton(name: string) {
    this.clearPicked();
    await this.page.locator(`.o_form_view button[name="${name}"]:visible`).first().click();
  }

  async save() {
    await this.restorePicked();
    // form mở trong hộp thoại (Hóa đơn thuế sau "Tạo hóa đơn thuế"): nút Lưu nằm ở chân hộp thoại
    const dialogSave = this.page.locator('.modal:visible footer .o_form_button_save');
    if (await dialogSave.count()) {
      await expect(async () => {
        if (await dialogSave.isVisible()) await dialogSave.click({ timeout: 3_000 });
        await expect(dialogSave).toBeHidden({ timeout: 3_000 });
      }).toPass({ timeout: 20_000 });
      this.clearPicked();
      return;
    }
    // danh sách sửa ngay trên dòng: nút lưu dòng nằm trên thanh công cụ, không phải ở form
    const rowSave = this.page.locator('.o_list_button_save');
    if (await rowSave.isVisible()) {
      await rowSave.click();
      await expect(rowSave).toBeHidden();
      this.clearPicked();
      return;
    }
    const save = this.page.locator('.o_form_status_indicator .o_form_button_save');
    // click có thể bị bỏ qua khi Odoo còn đang xử lý onchange của dòng vừa nhập: bấm lại tới khi lưu xong
    await expect(async () => {
      if (await save.isVisible()) await save.click({ timeout: 3_000 });
      await expect(save).toBeHidden({ timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    this.clearPicked();
  }

  async expectStatus(text: string | RegExp) {
    // 30s: sau nút Confirm/Validate/Reverse, Odoo Enterprise chậm có khi xử lý hơn 10s mới đổi trạng thái
    // form trong hộp thoại thì thanh trạng thái của nó, không phải của form nằm sau lớp phủ; hộp thoại hiện chậm sau khi bấm nút nên chọn lại ở mỗi lần thử
    await expect(async () => {
      const dialog = this.page.locator('.modal:visible .o_form_view');
      const form = (await dialog.count()) ? dialog.last() : this.root;
      await expect(form.locator('.o_statusbar_status .o_arrow_button_current')).toHaveText(text, { timeout: 1_000 });
    }).toPass({ timeout: 30_000, intervals: [250, 500, 1_000] });
  }

  /** ID bản ghi lấy từ URL: 18+ là /odoo/action-sale.action_quotations/42, 17 là /web#id=42&... → 42. */
  async recordId(): Promise<number> {
    await expect(this.page).toHaveURL(RECORD_URL);
    const m = this.page.url().match(RECORD_URL)!;
    return Number(m[1] ?? m[2]);
  }
}

const RECORD_URL = /\/(\d+)(?:[?#]|$)|[#&?]id=(\d+)/;

export function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

