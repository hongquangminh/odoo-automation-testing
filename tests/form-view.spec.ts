import { test, expect } from '@playwright/test';
import { FormView } from '../src/pages/FormView';
import { OdooApp } from '../src/pages/OdooApp';

const MOCK_HTML = `<!DOCTYPE html>
<html>
<head><style>.hidden { display: none; }</style></head>
<body>
<div class="o_action_manager">
  <div class="o_view_controller" style="min-height: 50px;">Main Content</div>
</div>
<div class="o_menu_sections">
  <button type="button">Orders</button>
</div>
<div class="o-dropdown--menu" style="display:none">
  <div class="dropdown-item">Quotations</div>
</div>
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
    const input = page.locator('#partner_input');

    // 1. Nhập lần đầu: "Công ty A VIP"
    await form.pickAutocomplete(input, 'Công ty A VIP', true);
    await expect(input).toHaveValue('Công ty A VIP');

    // 2. Sửa lại thành "Công ty A"
    await form.pickAutocomplete(input, 'Công ty A', true);
    await expect(input).toHaveValue('Công ty A');

    // 3. Bấm Lưu -> restorePicked() chạy
    await form.save();

    // Giá trị sau khi lưu phải là giá trị mới nhất "Công ty A", không bị "Công ty A VIP" đè lại
    await expect(input).toHaveValue('Công ty A');
  });

  test('restorePicked chỉ điền lại khi ô input thực sự bị Odoo xóa trắng', async ({ page }) => {
    await page.setContent(MOCK_HTML);
    const form = new FormView(page);
    const input = page.locator('#partner_input');

    // Nhập "Công ty A"
    await form.pickAutocomplete(input, 'Công ty A', true);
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
    await form.pickAutocomplete(input, 'Công ty A', true);
    await expect(input).toHaveValue('Công ty A');

    // Bấm nút Confirm (chuyển trạng thái / màn hình mà không qua Lưu)
    await form.clickButton('action_confirm');

    // Giả lập chuyển sang màn hình 2 có ô input trống
    await input.fill('');

    // Bấm Lưu trên màn hình 2: không được điền đè "Công ty A" của màn hình trước
    await form.save();
    await expect(input).toHaveValue('');
  });

  test('mở menu (OdooApp.openMenu) xóa danh sách picked', async ({ page }) => {
    await page.setContent(MOCK_HTML);
    const form = new FormView(page);
    const odoo = new OdooApp(page);
    const input = page.locator('#partner_input');

    // Nhập "Công ty A" (remember = true)
    await form.pickAutocomplete(input, 'Công ty A', true);
    await expect(input).toHaveValue('Công ty A');

    // Thêm xử lý click mở dropdown menu con trong mock
    await page.evaluate(() => {
      document.querySelector('.o_menu_sections button')?.addEventListener('click', () => {
        const dd = document.querySelector('.o-dropdown--menu') as HTMLElement;
        if (dd) dd.style.display = 'block';
      });
      document.querySelector('.o-dropdown--menu .dropdown-item')?.addEventListener('click', () => {
        const dd = document.querySelector('.o-dropdown--menu') as HTMLElement;
        if (dd) dd.style.display = 'none';
        window.history.pushState({}, '', '#quotations');
      });
    });

    // Mở menu: FormView.clearPicked(this.page) được gọi
    await odoo.openMenu('Orders', 'Quotations');

    // Mở form mới có ô input trống
    await input.fill('');

    // Bấm Lưu: không bị điền đè giá trị cũ
    await form.save();
    await expect(input).toHaveValue('');
  });
});
