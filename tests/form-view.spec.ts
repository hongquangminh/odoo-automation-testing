import { test, expect } from '@playwright/test';
import { FormView } from '../src/pages/FormView';
import { parseQty } from '../src/bdd/quantity';
import { actions } from '../src/bdd/steps';

const MOCK_HTML = `<!DOCTYPE html>
<html>
<head><style>.hidden { display: none; }</style></head>
<body>
<div class="o_form_view">
  <div class="o_field_widget" name="partner_id">
    <input id="partner_input" class="o-autocomplete--input" value="" />
  </div>
  <button name="action_confirm">Confirm</button>
</div>
<div class="o_form_status_indicator">
  <button class="o_form_button_save">Save</button>
</div>
<div class="o-autocomplete--dropdown-menu" style="display:none"></div>
<script>
const input = document.getElementById('partner_input');
const menu = document.querySelector('.o-autocomplete--dropdown-menu');
const saveBtn = document.querySelector('.o_form_button_save');
const allPartners = ['Công ty A', 'Công ty A VIP', 'Công ty B'];

input.addEventListener('input', () => {
  const val = input.value.trim();
  if (val) {
    const matches = allPartners.filter(p => p.toLowerCase().includes(val.toLowerCase()));
    matches.sort((a, b) => (a === val ? -1 : b === val ? 1 : 0));
    menu.innerHTML = matches.map(m => '<div class="o-autocomplete--dropdown-item">' + m + '</div>').join('');
    menu.style.display = 'block';
  } else {
    menu.style.display = 'none';
    menu.innerHTML = '';
  }
});

menu.addEventListener('click', (e) => {
  const item = e.target.closest('.o-autocomplete--dropdown-item');
  if (item) {
    input.value = item.textContent;
    menu.style.display = 'none';
  }
});

saveBtn.addEventListener('click', () => {
  saveBtn.style.display = 'none';
});
</script>
</body>
</html>`;

test.describe('FormView.picked (#114)', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('sửa 2 lần cùng một trường many2one không bị điền đè lại giá trị cũ khi lưu', async ({ page }) => {
    await page.setContent(MOCK_HTML);
    const form = new FormView(page);
    const input1 = page.locator('#partner_input');

    // 1. Nhập lần đầu: "Công ty A VIP"
    await form.pickAutocomplete(input1, 'Công ty A VIP', 'partner_id');
    await expect(input1).toHaveValue('Công ty A VIP');

    // 2. Sửa lại thành "Công ty A" bằng một Locator MỚI (không phải cùng object)
    const input2 = page.locator('.o_field_widget[name="partner_id"] input');
    await form.pickAutocomplete(input2, 'Công ty A', 'partner_id');
    await expect(input2).toHaveValue('Công ty A');

    // Xóa trắng ô trước save để restorePicked thực sự chạy
    await input2.fill('');
    await expect(input2).toHaveValue('');

    // 3. Bấm Lưu -> restorePicked() chạy
    await form.save();

    // Giá trị sau khi lưu phải là giá trị mới nhất "Công ty A", không bị "Công ty A VIP" đè lại
    await expect(input2).toHaveValue('Công ty A');
  });

  test('restorePicked chỉ điền lại khi ô input thực sự bị Odoo xóa trắng', async ({ page }) => {
    await page.setContent(MOCK_HTML);
    const form = new FormView(page);
    const input = page.locator('#partner_input');

    // Nhập "Công ty A"
    await form.pickAutocomplete(input, 'Công ty A', 'partner_id');
    await expect(input).toHaveValue('Công ty A');

    // Giả lập Odoo xóa trắng ô input (vd do partner_autocomplete khi thêm dòng sản phẩm)
    await input.fill('');
    await expect(input).toHaveValue('');

    // Bấm Lưu -> restorePicked() phải khôi phục lại "Công ty A"
    await form.save();
    await expect(input).toHaveValue('Công ty A');
  });

  test('bấm nút hành động (clickButton) xóa danh sách picked để không tràn sang màn hình sau', async ({ page }) => {
    await page.setContent(MOCK_HTML);
    const form = new FormView(page);
    const input = page.locator('#partner_input');

    // Nhập "Công ty A" nhưng không bấm Lưu
    await form.pickAutocomplete(input, 'Công ty A', 'partner_id');
    await expect(input).toHaveValue('Công ty A');

    // Bấm nút Confirm (chuyển trạng thái / màn hình mà không qua Lưu)
    await form.clickButton('action_confirm');

    // Giả lập chuyển sang màn hình 2 có ô input trống
    await input.fill('');

    // Bấm Lưu trên màn hình 2: không được điền đè "Công ty A" của màn hình trước
    await form.save();
    await expect(input).toHaveValue('');
  });

  test('clearPicked() xóa danh sách ô đã nhớ khi chuyển màn hình', async ({ page }) => {
    await page.setContent(MOCK_HTML);
    const form = new FormView(page);
    const input = page.locator('#partner_input');

    // Nhập "Công ty A"
    await form.pickAutocomplete(input, 'Công ty A', 'partner_id');
    await expect(input).toHaveValue('Công ty A');

    // Chuyển màn hình (Mở menu / Bấm nút / Quay lại): gọi clearPicked()
    form.clearPicked();

    // Mở form mới có ô input trống
    await input.fill('');

    // Bấm Lưu: không bị điền đè giá trị cũ
    await form.save();
    await expect(input).toHaveValue('');
  });
});

test.describe('FormView.lineCell theo tên kỹ thuật (#195)', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  const VI_LIST_HTML = `<div class="o_form_view"><div class="o_field_x2many"><div class="o_list_renderer"><table>
    <thead><tr><th data-name="product_id">Sản phẩm</th><th data-name="product_uom_qty">Số lượng</th><th data-name="price_unit">Đơn giá</th></tr></thead><tbody>
    <tr class="o_data_row"><td name="product_id">Mực in (hộp)</td><td>2</td><td>20.000</td></tr>
    </tbody></table></div></div></div>`;

  test('tìm cột theo tên field khi giao diện dịch tiêu đề (Số lượng ↔ product_uom_qty)', async ({ page }) => {
    await page.setContent(VI_LIST_HTML);
    const form = new FormView(page);
    await expect(await form.lineCell('Mực in (hộp)', 'product_uom_qty')).toHaveText('2');
  });

  test('vẫn tìm được cột theo tiêu đề hiển thị nguyên văn', async ({ page }) => {
    await page.setContent(VI_LIST_HTML);
    const form = new FormView(page);
    await expect(await form.lineCell('Mực in (hộp)', 'Số lượng')).toHaveText('2');
  });

  test('cột ghi bằng chữ tiếng Anh tìm được qua alias dịch (Quantity → Số lượng)', async ({ page }) => {
    await page.setContent(VI_LIST_HTML);
    const form = new FormView(page);
    await expect(await form.lineCell('Mực in (hộp)', 'Quantity', ['Số lượng'])).toHaveText('2');
    await expect(form.lineCell('Mực in (hộp)', 'Quantity')).rejects.toThrow(/Không thấy cột "Quantity"/);
  });

  test('báo lỗi kèm danh sách tiêu đề đang thấy khi không có cột', async ({ page }) => {
    await page.setContent(VI_LIST_HTML);
    const form = new FormView(page);
    await expect(form.lineCell('Mực in (hộp)', 'quantity')).rejects.toThrow(/Không thấy cột "quantity".*Sản phẩm, Số lượng, Đơn giá/);
  });
});

test.describe('parseQty (#195)', () => {
  test('nhận số thập phân kiểu Việt Nam và số nguyên', () => {
    expect(parseQty('2,5')).toBe(2.5);
    expect(parseQty('2.5')).toBe(2.5);
    expect(parseQty('3')).toBe(3);
    expect(parseQty(' 10 ')).toBe(10);
    expect(parseQty(1.5)).toBe(1.5);
  });

  test('báo lỗi rõ ràng với giá trị không phải số', () => {
    expect(() => parseQty('abc')).toThrow(/abc/);
    expect(() => parseQty('1.234,5')).toThrow(/1\.234,5/);
    expect(() => parseQty('')).toThrow();
    expect(() => parseQty('NaN')).toThrow(/NaN/);
  });
});

test.use({ storageState: { cookies: [], origins: [] } });

test('form trong hộp thoại: trạng thái đọc ở hộp thoại, Lưu ở chân hộp thoại (Hóa đơn thuế sau "Tạo hóa đơn thuế")', async ({ page }) => {
  await page.setContent(`
    <div class="o_form_view"><div class="o_statusbar_status"><button class="o_arrow_button_current">Đã vào sổ</button></div></div>
    <div class="modal" style="display:block"><div class="o_form_view"><div class="o_statusbar_status"><button class="o_arrow_button_current">Nháp</button></div></div>
      <footer><button class="o_form_button_save" onclick="this.style.display='none'">Lưu</button></footer></div>`);
  const form = new FormView(page);
  await form.expectStatus('Nháp'); // hộp thoại, không phải form phía sau
  await form.save();
  await expect(page.locator('.o_form_button_save')).toBeHidden();
  await page.locator('.modal').evaluate((el) => el.remove());
  await form.expectStatus('Đã vào sổ'); // hộp thoại đóng thì về form chính
});

test('Sửa dòng khi hộp thoại đang mở: sửa bảng trong hộp thoại, ô chọn bản ghi thì bấm gợi ý khớp', async ({ page }) => {
  const table = (id: string) => `<div class="o_form_view"><div class="o_field_x2many"><div class="o_list_renderer"><table>
    <thead><tr><th data-name="name">Description</th><th data-name="product_id">Product</th></tr></thead><tbody>
    <tr class="o_data_row"><td>Vật tư</td><td><input id="${id}" class="o-autocomplete--input"></td></tr></tbody></table></div></div></div>`;
  await page.setContent(`${table('behind')}<div class="modal" style="display:block">${table('dialog')}</div>
    <div class="o-autocomplete--dropdown-menu"><div class="o-autocomplete--dropdown-item">Hộp mực A3</div><div class="o-autocomplete--dropdown-item">Hộp mực</div></div>`);
  await page.evaluate(() => {
    const menu = document.querySelector<HTMLElement>('.o-autocomplete--dropdown-menu')!;
    let input: HTMLInputElement;
    menu.style.display = 'none';
    document.addEventListener('input', (e) => { input = e.target as HTMLInputElement; menu.style.display = input.value ? 'block' : 'none'; });
    menu.addEventListener('click', (e) => { input.value = (e.target as HTMLElement).textContent!; input.dataset.picked = 'yes'; menu.style.display = 'none'; });
  });
  const fixtures = { page, form: new FormView(page) } as Parameters<(typeof actions)['Sửa dòng']>[0];
  await actions['Sửa dòng'](fixtures, 'Vật tư > Product', 'Hộp mực');
  await expect(page.locator('#dialog')).toHaveValue('Hộp mực');
  await expect(page.locator('#dialog')).toHaveAttribute('data-picked', 'yes'); // đã bấm gợi ý, không chỉ gõ chữ
  await expect(page.locator('#behind')).toHaveValue('');
});

test('Chọn gợi ý khi tooltip của ô đang che danh sách: đưa chuột ra khỏi ô rồi bấm', async ({ page }) => {
  await page.setContent(`<style>body { margin: 40px } #tip { position: fixed; inset: 60px 0 0 0; display: none } #cell:hover ~ #tip { display: block }</style>
    <input id="cell" style="display:block;height:20px"><div class="o-autocomplete--dropdown-menu"><div class="o-autocomplete--dropdown-item">Hộp mực</div></div><div id="tip"></div>`);
  await page.evaluate(() => {
    const menu = document.querySelector<HTMLElement>('.o-autocomplete--dropdown-menu')!;
    menu.addEventListener('click', () => { menu.style.display = 'none'; });
  });
  await page.locator('#cell').click();
  await expect(page.locator('#tip')).toBeVisible();
  page.setDefaultTimeout(5_000);
  await new FormView(page).pickAutocomplete(page.locator('#cell'), 'Hộp mực');
});
