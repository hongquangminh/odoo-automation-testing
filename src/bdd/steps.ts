import { createBdd, test as bddBase } from 'playwright-bdd';
import { Locator, Page } from '@playwright/test';
import { expect, fixtures, Fixtures as OdooFixtures } from '../fixtures';
import { expectPaidIncrease, rememberPaid } from './paid';
import { expectFieldFilled, expectFieldValue, expectLastSessionClosed, expectLineValue, expectPayment, expectReversalEntry, expectStat, expectTextAbsent, expectTotal } from './assertions';
import { expectStockChange, recalledCode, rememberCode, rememberStock } from './stock';
import { escapeRegex, FormView } from '../pages/FormView';
import { LoginPage } from '../pages/LoginPage';
import { PosTerminal } from '../pages/PosTerminal';
import keywords from './keywords.json';
import { buttonLocator, dismissConfirm, OPENS_SAME_LABEL_DIALOG, presentLabel, TEXT_ALIASES, textLocator } from './compat';
import { odooMajor } from '../odoo-version';
import { config } from '../config';
import { OdooRpc } from '../odoo-rpc';
import { aliases, fieldAliases, menuPath } from './i18n';
import { parseQty } from './quantity';
import { uniqueValue } from './unique';

/** Nhãn của ngôn ngữ khác đang có trên máy chủ (vd "New" ↔ "Mới"), để kịch bản chạy được dù tài khoản để tiếng nào. */
const key = `${config.url}|${config.db}`;
const other = (page: Page, text: string) => aliases(page.request, key, text);

/**
 * Bộ từ khóa dùng chung cho Gherkin (features/*.feature) và Excel (testcases/*.xlsx).
 * Mọi thứ tìm theo chữ hiển thị trên màn hình (menu, nút, nhãn field), không cần tên kỹ thuật.
 * Thêm từ khóa: thêm 1 dòng vào keywords.json và 1 hàm ở đây.
 */
export const test = bddBase.extend<OdooFixtures & { vaiTro: void; phien: void }>({
  ...(fixtures as any),
  // kịch bản/tính năng gắn tag @vai-tro-<tên> thì chạy bằng tài khoản của vai trò đó thay cho tài khoản chính (tag của kịch bản đứng sau tag của tính năng nên thắng)
  // phiên đăng nhập lưu từ đầu lần chạy có thể hết hạn giữa chừng (lần chạy dài hàng giờ): mọi test sau đó rơi về trang đăng nhập; kiểm tra và đăng nhập lại trước mỗi test
  phien: [async ({ page }: any, use: () => Promise<void>) => {
    // get_session_info có ở Odoo 17/18/19 (scripts/odoo-matrix.sh kiểm); chưa đăng nhập thì uid rỗng
    const alive = await page.request.post('/web/session/get_session_info', { data: { jsonrpc: '2.0', method: 'call', params: {} } })
      .then(async (r: any) => r.ok() && Number.isInteger((await r.json().catch(() => ({}))).result?.uid), () => true); // lỗi mạng thì để test tự báo lỗi
    if (!alive) {
      const login = new LoginPage(page);
      await login.goto(config.db);
      await login.login(config.user, config.password);
      await login.expectLoggedIn();
    }
    await use();
  }, { auto: true }],
  vaiTro: [async ({ page, $tags, phien }: any, use: () => Promise<void>) => {
    const tag = ($tags as string[]).filter((t) => t.startsWith('@vai-tro-')).at(-1);
    if (tag && tag !== '@vai-tro-mac-dinh') await new LoginPage(page).loginAs(tag.slice('@vai-tro-'.length));
    await use();
  }, { auto: true }],
});
const { Step } = createBdd(test);

type Keyword = keyof typeof keywords;
type Fixtures = Pick<OdooFixtures, 'odoo' | 'form' | 'saleOrder'> & { page: Page };

export const actions: Record<Keyword, (f: Fixtures, ...args: string[]) => Promise<void>> = {
  'Mở menu': async ({ page, odoo, form }, path) => {
    form.clearPicked();
    const [app, section, item] = await menuPath(page.request, key, path.split('>').map((s) => s.trim()));
    await odoo.openApp(app);
    if (section) await odoo.openMenu(section, item);
  },

  'Bấm nút': async ({ page, form }, text) => {
    form.clearPicked();
    // "SHOPEE > Giao dịch": nút nằm trong thẻ có chữ SHOPEE (bảng điều khiển Kế toán có một thẻ cho mỗi sổ nhật ký, nút cùng nhãn lặp ở mọi thẻ)
    const [cardText, inCard] = text.split('>').map((t) => t.trim());
    if (inCard) {
      const card = page.locator('.o_kanban_record').filter({ hasText: cardText });
      await expect(card, `Cần đúng 1 thẻ có chữ "${cardText}" trên màn hình`).toHaveCount(1);
      await buttonLocator(card, inCard, await other(page, inCard)).click();
      return;
    }
    const major = await odooMajor(page.request);
    // hộp thoại xác nhận "Ok" chỉ có từ Odoo 19; bản cũ hủy luôn nên bỏ qua nếu không thấy hộp thoại
    if (await dismissConfirm(page, text, major)) return;
    // hộp thoại đang mở thì nút trong hộp thoại thắng nút cùng nhãn nằm sau lớp phủ
    const dialog = page.locator('.modal:visible');
    const names = await other(page, text);
    // nút cùng nhãn với lựa chọn trong hộp thoại (Thanh lý: ô chọn "Tác vụ" và nút ở chân hộp thoại): ưu tiên nút ở chân hộp thoại
    // (đổi ô chọn thì nhãn nút ở chân hộp thoại đổi theo sau vài trăm ms nên đợi một chút trước khi coi là không có)
    const footer = dialog.last().locator('footer');
    const inFooter = (await dialog.count()) > 0 && (await buttonLocator(footer, text, names, false).waitFor({ state: 'visible', timeout: 1_500 }).then(() => true, () => false));
    const scope = (await dialog.count()) ? (inFooter ? footer : dialog.last()) : page;
    const label = await presentLabel(scope, text);
    await (label ? buttonLocator(scope, label, names, false) : buttonLocator(scope, text, names)).click();
    if (OPENS_SAME_LABEL_DIALOG.has(text) && !(await dialog.count())) await dialog.first().waitFor({ timeout: 10_000 });
    // đổi kiểu xem (List View...): đợi kiểu mới hiện xong, nếu không nút "New" kế tiếp còn bấm vào kiểu cũ (Kanban tạo nhanh) khi máy chủ chậm
    const view = /^(\w+) View$/.exec(text);
    if (view) await page.locator(`.o_switch_view.o_${view[1].toLowerCase()}.active`).waitFor({ timeout: 10_000 }).catch(() => {}); // shortcut: tên class đoán từ nhãn, không khớp thì thôi chờ
  },

  // mở một bản ghi có sẵn trong danh sách đang hiện (hóa đơn, tài sản...) theo chữ trên dòng
  'Mở bản ghi': async ({ page, form }, text) => {
    form.clearPicked();
    let rows = page.locator('.o_list_renderer .o_data_row').filter({ hasText: text });
    await expect(rows.first(), `Không thấy dòng có chữ "${text}" trong danh sách`).toBeVisible();
    // nhiều dòng chứa chữ ("Thuế GTGT" nằm trong "Thuế GTGT phải nộp 10%") thì lấy dòng có ô đầu tiên đúng bằng chữ đó
    if ((await rows.count()) > 1) {
      const exact = rows.filter({ has: page.locator('td:not(.o_list_record_selector):not(.o_handle_cell)').first().filter({ hasText: new RegExp(`^\\s*${escapeRegex(text.trim())}\\s*$`, 'i') }) });
      if ((await exact.count()) === 1) rows = exact;
    }
    // vừa tìm kiếm xong thì danh sách cũ còn hiện vài trăm ms: đợi danh sách thu về một dòng trước khi báo trùng
    if ((await rows.count()) > 1) await expect.poll(() => rows.count(), { timeout: 8_000 }).toBe(1).catch(() => {}); // shortcut: không về 1 dòng thì báo lỗi bên dưới
    if ((await rows.count()) > 1) throw new Error(`Có ${await rows.count()} dòng khớp "${text}". Ghi đầy đủ hơn để chọn đúng một dòng.`);
    await rows.first().locator('td:not(.o_list_record_selector):not(.o_handle_cell)').first().click();
    await expect(page.locator('.o_form_view').first()).toBeVisible();
  },

  // tích ô chọn đầu dòng của mọi dòng có chữ đó (rồi dùng "bấm menu tác vụ" cho thao tác hàng loạt như Phát hành hóa đơn hàng loạt)
  'Chọn các dòng': async ({ page, form }, text) => {
    form.clearPicked();
    const rows = page.locator('.o_list_renderer .o_data_row').filter({ hasText: uniqueValue(page, text) });
    await expect(rows.first(), `Không thấy dòng có chữ "${text}" trong danh sách`).toBeVisible();
    for (let i = 0, n = await rows.count(); i < n; i++) await rows.nth(i).locator('.o_list_record_selector input').check();
  },

  'Nhập': async ({ page, form }, label, value) => {
    // ô "Search" của danh sách (không có nhãn trong form): gõ vào thanh tìm kiếm rồi Enter
    if (/^(search|tìm kiếm)$/i.test(label.trim())) {
      const box = page.locator('.o_searchview_input').first();
      await box.fill(value);
      // Enter gõ trước khi danh sách gợi ý hiện thì Odoo bỏ qua: đợi gợi ý rồi mới Enter
      await page.locator('.o_searchview_autocomplete .o-dropdown-item').first().waitFor({ timeout: 10_000 }).catch(() => {}); // shortcut: không thấy gợi ý thì vẫn thử Enter
      await box.press('Enter');
      return;
    }
    const input = await fieldInput(page, label);
    if (await input.evaluate((el) => el.matches('.o_field_analytic_distribution'))) return pickAnalytic(page, input, value);
    // many2one (cả biến thể avatar như Customer trên đơn bán): chọn gợi ý khớp trong danh sách thả xuống, không chỉ gõ chữ
    // ô tên đầu form của Liên hệ cũng là ô gợi ý (partner_autocomplete) nhưng tên mới không có trong gợi ý: chỉ gõ chữ
    if (await input.evaluate((el) => !el.closest('h1') && (el.matches('.o-autocomplete--input') || !!el.closest('[class*="many2one"]')))) {
      const clears = await input.evaluate((el) => !!el.closest('[name="purchase_vendor_bill_id"]'));
      // Odoo 17 không gắn id lên <input> nên fieldInput trả cả ô widget: lấy <input> bên trong
      const box = (await input.evaluate((el) => el.matches('input'))) ? input : input.locator('input').first();
      return form.pickAutocomplete(box, value, clears ? undefined : label, clears);
    }
    // field ngày (Bill Date...) là ô bao quanh một <input>
    const field = (await input.evaluate((el) => el.matches('input, textarea, select'))) ? input : input.locator('input').first();
    // khoảng ngày (Giai đoạn của ngân sách: hai ô ngày liền nhau): "2026-01-01 → 2026-12-31"
    const range = /^(\S+)\s*(?:→|->)\s*(\S+)$/.exec(value);
    if (range) {
      // nhập xong ô đầu rồi Tab thì ô đầu thành nút ngày và ô cuối nhận focus (id ô cũng đổi): điền ô đang focus
      await field.fill(await localDate(page, range[1]));
      await field.press('Tab');
      const end = page.locator('.o_row input[data-field]:focus');
      await expect(end, `"${label}" không phải hai ô ngày liền nhau, không nhập được dạng "ngày → ngày"`).toBeVisible();
      await end.fill(await localDate(page, range[2]));
      await end.press('Tab');
      return;
    }
    const text = await localDate(page, uniqueValue(page, value));
    const kind = await field.evaluate((el) => (el as HTMLInputElement).type);
    // nhóm nút chọn (Loại sản phẩm: Hàng hóa / Dịch vụ / Combo): bấm nhãn khớp
    if (kind === 'radio') {
      const option = field.locator('xpath=ancestor::*[contains(@class,"o_field_widget")][1]').locator('label').filter({ hasText: new RegExp(`^\\s*${escapeRegex(text.trim())}\\s*$`, 'i') }).first();
      await expect(option, `Không có lựa chọn "${text}" cho "${label}"`).toBeVisible();
      await option.click();
      return;
    }
    // ô tích chọn: chỉ nhận có/không
    if (kind === 'checkbox') {
      const on = /^(true|yes|có|tích|bật)$/i.test(text.trim());
      if (!on && !/^(false|no|không|bỏ tích|tắt)$/i.test(text.trim())) throw new Error(`"${label}" là ô tích chọn: nhập "có" hoặc "không", không nhập "${text}"`);
      await field.setChecked(on);
      return;
    }
    await field.fill(text);
    // field lựa chọn (Selection, vd "Loại Liên Hệ") ở Odoo 19 là ô nhập mở danh sách thả xuống: chữ gõ vào chưa phải giá trị, phải bấm dòng khớp
    const items = page.locator('.o-dropdown--menu [role="menuitem"]').filter({ visible: true });
    const isSelection = await field.evaluate((el) => !!el.closest('.o_field_selection'));
    if (await items.first().waitFor({ state: 'visible', timeout: isSelection ? 3_000 : 300 }).then(() => true, () => false)) {
      const names = (await items.allInnerTexts()).map((t) => t.trim());
      const same = (t: string) => t.toLowerCase() === text.trim().toLowerCase();
      const at = names.findIndex(same);
      if (at < 0 && isSelection) throw new Error(`Không có lựa chọn "${text}" cho "${label}". Các lựa chọn: ${names.join(', ')}`);
      if (at >= 0) {
        await items.nth(at).click();
        await expect(items).toHaveCount(0);
        return;
      }
    }
    await field.press('Tab');
  },

  // menu bánh răng cạnh tên màn hình (Nhân bản, Lưu trữ, Xoá...)
  'Bấm menu tác vụ': async ({ page, form }, item) => {
    form.clearPicked();
    await page.locator('.o_cp_action_menus .dropdown-toggle, .o_cp_action_menus > button').filter({ visible: true }).first().click();
    const names = [item, ...(await other(page, item))].map(escapeRegex).join('|');
    await page.locator('.o-dropdown--menu .dropdown-item').filter({ hasText: new RegExp(`^\\s*(${names})\\s*$`, 'i') }).first().click();
  },

  'Ghi nhớ mã': async ({ page }) => rememberCode(page),

  'Nhập mã đã ghi nhớ': async (f, label) => actions['Nhập'](f, label, recalledCode(f.page)),

  'Thêm dòng sản phẩm': async ({ form }, product, qty) => {
    await form.addProduct(product, qty ? parseQty(qty) : undefined);
  },

  'Sửa dòng': async ({ page, form }, target, value) => {
    const cell = await lineCell(page, form, target);
    await cell.click();
    const input = cell.locator('input, select').first();
    // cột lựa chọn (vd Phương thức tách của Chi phí nhập kho) là ô <select>: chọn theo chữ hiển thị
    await input.waitFor();
    if (await input.evaluate((el) => el.tagName === 'SELECT')) {
      await input.selectOption({ label: value });
      return input.press('Tab');
    }
    // ô chọn bản ghi (Product, Mold 1...): phải bấm gợi ý khớp; để trống thì xóa giá trị
    if (value && (await input.evaluate((el) => el.matches('.o-autocomplete--input')))) return form.pickAutocomplete(input, uniqueValue(page, value));
    await input.fill(value);
    await input.press('Tab');
  },

  'Lưu': async ({ form }) => form.save(),

  // vd: đang ở phiếu nhận hàng, quay lại đơn mua vừa mở nó ra
  'Quay lại': async ({ page, form }) => {
    form.clearPicked();
    await page.locator('.o_breadcrumb .breadcrumb-item:not(.active) a, .o_breadcrumb .o_back_button').filter({ visible: true }).last().click();
  },

  'Kiểm tra trạng thái': async ({ form }, status) => form.expectStatus(status),

  'Kiểm tra trường': async ({ page }, label, value) => {
    const field = await fieldInput(page, label);
    if (value.trim().toLowerCase() === '{có giá trị}') return expectFieldFilled(field); // số hóa đơn, mã cơ quan thuế... do hệ thống sinh
    // ô tích chọn: kiểm bật/tắt, kịch bản ghi "Bật"/"Tắt" (hoặc có/không)
    const box = (await field.evaluate((el) => el.matches('input[type="checkbox"]'))) ? field : field.locator('input[type="checkbox"]').first();
    if (await box.count()) {
      const on = /^(true|yes|có|bật|tích)$/i.test(value.trim());
      if (!on && !/^(false|no|không|tắt|bỏ tích)$/i.test(value.trim())) throw new Error(`"${label}" là ô tích chọn: ghi "Bật" hoặc "Tắt", không ghi "${value}"`);
      await expect(box).toBeChecked({ checked: on });
      return;
    }
    await expectFieldValue(field, uniqueValue(page, value));
  },

  'Kiểm tra dòng': async ({ page, form }, target, value) => {
    await expectLineValue(await lineCell(page, form, target), value);
  },

  'Kiểm tra tổng': async ({ page }, label, value) => expectTotal(page, [label, ...(await other(page, label))], value),

  'Kiểm tra nút thống kê': async ({ page }, label, value) => expectStat(page, [label, ...(await other(page, label))], value),

  'Kiểm tra thanh toán': async ({ page }, status) => expectPayment(page, [status, ...(await other(page, status))]),

  // hóa đơn/bill đang mở (id từ địa chỉ trang); kiểm mức tăng để không phụ thuộc thuế mặc định của công ty
  'Ghi nhớ số tiền đã thanh toán': async ({ page, form }) => rememberPaid(new OdooRpc(page.request), page, await form.recordId()),

  'Kiểm tra số tiền đã thanh toán': async ({ page, form }, increase) => expectPaidIncrease(new OdooRpc(page.request), page, await form.recordId(), increase),

  'Ghi nhớ tồn kho': async ({ page }, product) => rememberStock(page, product),

  'Kiểm tra tồn kho': async ({ page }, product, delta) => expectStockChange(page, product, delta),

  // 4 từ khóa dưới đây chạy trên màn hình bán hàng tại quầy của Point of Sale (cần mở bằng "Mở quầy" trước)
  'Mở quầy': async ({ page, odoo }, shop) => {
    const [app, dashboard] = await menuPath(page.request, key, ['Point of Sale', 'Dashboard']); // app/menu POS theo ngôn ngữ của tài khoản
    await odoo.openApp(app);
    await odoo.openMenu(dashboard);
    await new PosTerminal(page, (t) => other(page, t)).open(shop);
  },

  'Chọn sản phẩm': async ({ page }, product, qty) => new PosTerminal(page, (t) => other(page, t)).addProduct(product, parseQty(qty || 1)),

  'Thanh toán': async ({ page }, method) => new PosTerminal(page, (t) => other(page, t)).pay(method),

  'Đóng quầy': async ({ page }) => new PosTerminal(page, (t) => other(page, t)).close(),

  // đọc phiên mới nhất qua RPC (không phụ thuộc ngôn ngữ giao diện); kiểm chữ "Closed & Posted" trên danh sách Sessions luôn đúng vì có phiên cũ
  'Kiểm tra phiên quầy': async ({ page }, shop) => expectLastSessionClosed(new OdooRpc(page.request), shop),

  // bản ghi đang mở (id lấy từ địa chỉ trang) phải có hóa đơn gốc; kiểm Draft/khách hàng/số tiền không phân biệt được với hóa đơn nháp thường
  'Kiểm tra bút toán đảo': async ({ page, form }) => expectReversalEntry(new OdooRpc(page.request), await form.recordId()),

  'Kiểm tra thấy chữ': async ({ page }, text) => {
    await expect(textLocator(page, uniqueValue(page, text), await other(page, text)).filter({ visible: true }).first()).toBeVisible();
  },

  // test phân quyền: vai trò này không được thấy menu/nút/ô đó
  'Kiểm tra không thấy chữ': async ({ page }, text) => {
    await expectTextAbsent(page, text, undefined, await other(page, text));
  },

  'Đăng nhập với vai trò': async ({ page }, role) => new LoginPage(page).loginAs(role),
};

/** Phân bổ phân tích: ô thẻ mở bảng nhỏ có một cột cho mỗi kế hoạch phân tích. Gõ tên tài khoản vào cột có tài khoản đó (phần trăm tự điền 100), rồi đóng bảng. */
async function pickAnalytic(page: Page, widget: Locator, account: string) {
  await widget.click();
  const popup = page.locator('.analytic_distribution_popup');
  await popup.waitFor({ timeout: 10_000 });
  const boxes = popup.locator('tbody tr').filter({ has: page.locator('input.o-autocomplete--input') }).last().locator('input.o-autocomplete--input'); // dòng cuối có ô nhập (dòng "Thêm một dòng" cũng là tr)
  const hit = page.locator('.o-autocomplete--dropdown-item').filter({ hasText: new RegExp(`^\\s*${escapeRegex(account)}\\s*$`, 'i') }).first();
  for (let i = 0, n = await boxes.count(); i < n; i++) {
    await boxes.nth(i).fill(account);
    if (await hit.waitFor({ timeout: 5_000 }).then(() => true, () => false)) {
      await hit.click();
      await popup.locator('.popupButtons .o_button').click();
      return;
    }
    await boxes.nth(i).fill('');
  }
  throw new Error(`Không có tài khoản phân tích "${account}" ở kế hoạch phân tích nào của ô "Phân bổ phân tích"`);
}

/** Ngày ghi dạng 2026-01-15 → định dạng ngày của tài khoản (01/15/2026 ở English US, 15/01/2026 ở tiếng Việt), để kịch bản không phụ thuộc ngôn ngữ. Giá trị khác giữ nguyên. */
async function localDate(page: Page, value: string): Promise<string> {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return value;
  const rpc = new OdooRpc(page.request);
  const { lang } = await rpc.call('res.users', 'context_get');
  const [{ date_format }] = await rpc.call('res.lang', 'search_read', [[['code', '=', lang]]], { fields: ['date_format'], limit: 1 });
  return date_format.replace('%Y', m[1]).replace('%y', m[1].slice(2)).replace('%m', m[2]).replace('%d', m[3]);
}

/** Nhãn gọi các ô của dòng thêm nhanh trong Khớp ngân hàng → tên field (ngày là nút chọn ngày, mặc định hôm nay nên chưa hỗ trợ nhập) */
const QUICK_CREATE_FIELDS: Record<string, string> = {
  'diễn giải': 'payment_ref', 'nhãn': 'payment_ref', label: 'payment_ref',
  'đối tượng công nợ': 'partner_id', 'đối tác': 'partner_id', partner: 'partner_id',
  'số tiền': 'amount', amount: 'amount',
};

/** Field trên form theo nhãn hiển thị, vd "Customer" / "Khách hàng". Bỏ qua dấu "?" tooltip sau nhãn. */
async function fieldInput(page: Page, label: string): Promise<Locator> {
  // dòng "Mới" của màn hình Khớp ngân hàng không có nhãn, chỉ có ô gợi ý chữ: ghép nhãn tiếng Việt/Anh với tên field
  const quick = page.locator('.o_bank_reconciliation_quick_create');
  const quickName = QUICK_CREATE_FIELDS[label.trim().toLowerCase()];
  if (quickName && /\/reconciliation/.test(page.url())) await quick.waitFor({ timeout: 10_000 }).catch(() => {}); // dòng này hiện sau khi bấm Mới một lúc
  if (quickName && (await quick.count())) return quick.locator(`.o_field_widget[name="${quickName}"] input`).first();
  const names = [label, ...(TEXT_ALIASES[label] ?? []), ...(await other(page, label)), ...(await fieldAliases(page.request, key, label))];
  // danh sách sửa ngay trên dòng (Mô hình phân bổ phân tích...) không có form: ô của dòng đang sửa ở cột có tiêu đề trùng nhãn
  const editing = page.locator('.o_list_renderer .o_selected_row');
  if (!(await page.locator('.o_form_view').filter({ visible: true }).count()) && (await editing.count())) {
    const heads = (await page.locator('.o_list_renderer thead th').allInnerTexts()).map((h) => h.trim().toLowerCase());
    const at = heads.findIndex((h) => names.some((n) => n.toLowerCase() === h));
    if (at >= 0) {
      const cell = editing.locator('td').nth(at);
      const analytic = cell.locator('.o_field_analytic_distribution');
      return (await analytic.count()) ? analytic : cell.locator('input').first();
    }
  }
  // hộp thoại đang mở (Điều chỉnh tài sản...): nhãn tìm trong hộp thoại, không phải form nằm sau lớp phủ
  const dialog = page.locator('.modal:visible');
  const scope = (await dialog.count()) ? dialog.last() : page;
  const labelEl = scope.locator('.o_form_view label.o_form_label')
    .filter({ hasText: new RegExp(`^\\s*(${names.map(escapeRegex).join('|')})\\s*\\??\\s*$`, 'i') }).first();
  // ô tên ở đầu form (Liên hệ, Nhân viên...) là ô to có placeholder, không có nhãn: "Tên công ty", "Tên pháp lý" nhập vào đó
  if (/^(tên|name)\b/i.test(label) && !(await labelEl.waitFor({ state: 'visible', timeout: 5_000 }).then(() => true, () => false))) {
    const title = page.locator('.o_form_view h1 input:visible').first();
    if (await title.count()) return title;
  }
  // Email/Điện thoại ở đầu form là ô có icon và placeholder, không có nhãn
  const icon = /^e-?mail$/i.test(label) ? 'email' : /^(phone|mobile|điện thoại|di động)$/i.test(label) ? 'phone|mobile' : '';
  if (icon && !(await labelEl.waitFor({ state: 'visible', timeout: 5_000 }).then(() => true, () => false))) {
    const field = page.locator('.o_form_view .o_field_widget').filter({ has: page.locator('input') }).and(page.locator(icon.split('|').map((n) => `[name*="${n}"]`).join(', '))).first();
    if (await field.count()) return field.locator('input').first();
  }
  // field nằm ở tab khác của form (Chi Tiết Liên Hệ...): kịch bản của QC không có bước bấm tab nên mở lần lượt từng tab tới khi thấy nhãn
  if (!(await labelEl.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false))) {
    const tabs = scope.locator('.o_form_view .o_notebook .nav-link:visible');
    for (let i = 0, n = await tabs.count(); i < n; i++) {
      await tabs.nth(i).click();
      if (await labelEl.waitFor({ state: 'visible', timeout: 1_500 }).then(() => true, () => false)) break;
    }
  }
  // ô địa chỉ (Đường..., Phường/Xã...) chỉ có chữ mờ trong ô, không có nhãn
  if (!(await labelEl.isVisible())) {
    const bare = new RegExp(`^\\s*${escapeRegex(label.replace(/\.{3}$|…$/, '').trim())}(\\.{3}|…)?\\s*$`, 'i');
    const box = page.locator('.o_form_view input, .o_form_view textarea').and(page.getByPlaceholder(bare)).filter({ visible: true }).first();
    if (await box.count()) return box;
  }
  await expect(labelEl, `Không thấy field có nhãn "${label}" trên màn hình`).toBeVisible({ timeout: 20_000 });
  const id =await labelEl.getAttribute('for');
  // field chỉ đọc không có input: lấy cả ô widget
  const target = page.locator(`[id="${id}"]`);
  return (await target.count()) ? target : page.locator(`.o_field_widget[name="${id?.replace(/_\d+$/, '')}"]`).first();
}

/** Ô của dòng theo "chữ trên dòng > tên cột"; tên cột ghi tiếng Anh vẫn khớp tiêu đề đã dịch của giao diện. */
async function lineCell(page: Page, form: FormView, target: string) {
  const [row, column] = lineTarget(target);
  return form.lineCell(row, column, await other(page, column));
}

/** "Mực in (hộp) > Quantity" → dòng có chữ "Mực in (hộp)", cột "Quantity". */
function lineTarget(target: string): [string, string] {
  const i = target.lastIndexOf('>');
  if (i < 0) throw new Error(`Ghi dạng "chữ trên dòng > tên cột", vd "Mực in (hộp) > Quantity". Đang ghi: "${target}"`);
  return [target.slice(0, i).trim(), target.slice(i + 1).trim()];
}

// playwright-bdd kiểm tra destructuring ở tham số đầu và số tham số khớp với số {string}
for (const [name, pattern] of Object.entries(keywords) as [Keyword, string][]) {
  const run = actions[name];
  const slots = pattern.split('{string}').length - 1;
  if (slots === 0) Step(pattern, async ({ page, odoo, form, saleOrder }) => run({ page, odoo, form, saleOrder }));
  else if (slots === 1) Step(pattern, async ({ page, odoo, form, saleOrder }, a: string) => run({ page, odoo, form, saleOrder }, a));
  else Step(pattern, async ({ page, odoo, form, saleOrder }, a: string, b: string) => run({ page, odoo, form, saleOrder }, a, b));
}
