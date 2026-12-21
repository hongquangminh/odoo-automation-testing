import { test, expect } from '@playwright/test';
import { FormView } from '../src/pages/FormView';
import { OdooApp } from '../src/pages/OdooApp';
import { PosTerminal } from '../src/pages/PosTerminal';
import { expectTextAbsent } from '../src/bdd/assertions';

test.use({ storageState: { cookies: [], origins: [] } });

async function autocomplete(page: import('@playwright/test').Page, names: string[]) {
  await page.setContent('<div class="o_form_view"><input></div><div class="o-autocomplete--dropdown-menu"></div>');
  await page.evaluate((names) => {
    const menu = document.querySelector<HTMLElement>('.o-autocomplete--dropdown-menu')!;
    names.forEach((name) => {
      const item = document.createElement('div');
      item.className = 'o-autocomplete--dropdown-item';
      item.textContent = name;
      item.onclick = () => {
        document.querySelector('input')!.value = name;
        menu.style.display = 'none';
      };
      menu.append(item);
    });
  }, names);
  return new FormView(page);
}

test('autocomplete prefers the exact partner over a preceding substring match', async ({ page }) => {
  const form = await autocomplete(page, ['Company A VIP', 'Company A']);
  await form.pickAutocomplete(page.locator('input'), 'Company A');
  await expect(page.locator('input')).toHaveValue('Company A');
});

test('autocomplete allows a unique decorated name and rejects ambiguous partial names', async ({ page }) => {
  let form = await autocomplete(page, ['[CODE] Product']);
  await form.pickAutocomplete(page.locator('input'), 'Product');
  await expect(page.locator('input')).toHaveValue('[CODE] Product');
  form = await autocomplete(page, ['Company A VIP', 'Company A Branch']);
  await expect(form.pickAutocomplete(page.locator('input'), 'Company A')).rejects.toThrow(/Company A/);
  await expect(page.locator('input')).toHaveValue('Company A');
});

test('autocomplete matches names regardless of letter case like the field assertion', async ({ page }) => {
  let form = await autocomplete(page, ['NCC Công Ty VIP', 'NCC Công Ty']);
  await form.pickAutocomplete(page.locator('input'), 'ncc công ty');
  await expect(page.locator('input')).toHaveValue('NCC Công Ty');
  form = await autocomplete(page, ['[CODE] Mực In']);
  await form.pickAutocomplete(page.locator('input'), 'mực in');
  await expect(page.locator('input')).toHaveValue('[CODE] Mực In');
});

test('product column shown under a translated header is not looked up in the optional column menu', async ({ page }) => {
  await page.setContent(`<div class="o_form_view"><div class="o_field_x2many"><div class="o_list_renderer"><table>
    <thead><tr><th data-name="product_id">Sản phẩm</th><th><button class="o_optional_columns_dropdown_toggle" onclick="this.dataset.clicked=1"></button></th></tr></thead>
    <tbody></tbody></table></div></div></div>`);
  const form = new FormView(page);
  await (form as any).showProductColumn(page.locator('.o_list_renderer'));
  await expect(page.locator('.o_optional_columns_dropdown_toggle')).not.toHaveAttribute('data-clicked', '1');
});

// Menu cột tuỳ chọn mở ra khi bấm nút; `items` là các cột tuỳ chọn Odoo liệt kê trong đó
async function optionalColumns(page: import('@playwright/test').Page, items: string[]) {
  await page.setContent(`<div class="o_form_view"><div class="o_field_x2many"><div class="o_list_renderer"><table>
    <thead><tr><th>Description</th><th><button class="o_optional_columns_dropdown_toggle"></button></th></tr></thead>
    <tbody></tbody></table></div></div></div>`);
  await page.evaluate((items) => {
    document.querySelector<HTMLElement>('.o_optional_columns_dropdown_toggle')!.onclick = () => {
      const menu = document.createElement('div');
      menu.className = 'o-dropdown--menu';
      for (const name of items) {
        const item = document.createElement('span');
        item.className = 'dropdown-item';
        item.textContent = name;
        item.onclick = () => (document.body.dataset.picked = name);
        menu.append(item);
      }
      document.body.append(menu);
      document.addEventListener('keydown', (e) => e.key === 'Escape' && menu.remove(), { once: true });
    };
  }, items);
  return new FormView(page);
}

test('optional Product column hidden: turned on from the column menu', async ({ page }) => {
  const form = await optionalColumns(page, ['Product Variant', 'Product']);
  await (form as any).showProductColumn(page.locator('.o_list_renderer'));
  await expect(page.locator('body')).toHaveAttribute('data-picked', 'Product');
});

// Odoo 17, báo giá mở từ cơ hội CRM: bảng dòng chưa vẽ xong cột Product lúc kiểm tra, menu chỉ có "Product Variant" (matrix #77 chờ 30s rồi đỏ)
test('Product is not an optional column: no wait for a menu item that does not exist, Product Variant untouched', async ({ page }) => {
  test.setTimeout(10_000);
  const form = await optionalColumns(page, ['Product Variant', 'Discount']);
  await (form as any).showProductColumn(page.locator('.o_list_renderer'));
  await expect(page.locator('body')).not.toHaveAttribute('data-picked', /.*/);
  await expect(page.locator('.o-dropdown--menu')).toHaveCount(0);
});

test('menu item prefers the exact name over a preceding item containing it', async ({ page }) => {
  await page.setContent(`<div class="o_menu_sections"><button>Configuration</button></div>
    <div class="o-dropdown--menu"><a class="dropdown-item" onclick="location.hash='putaway'">Putaway Rules</a><a class="dropdown-item" onclick="location.hash='rules'">Rules</a></div>
    <div class="o_action_manager"><div class="o_view_controller">x</div></div>`);
  await new OdooApp(page).openMenu('Configuration', 'Rules');
  await expect(page).toHaveURL(/#rules$/);
});

test('autocomplete matches regardless of letter case and names the missing record', async ({ page }) => {
  let form = await autocomplete(page, ['NHẬP HÀNG MẪU']);
  await form.pickAutocomplete(page.locator('input'), 'Hàng mẫu');
  await expect(page.locator('input')).toHaveValue('NHẬP HÀNG MẪU');
  form = await autocomplete(page, ['Khác']);
  await expect(form.pickAutocomplete(page.locator('input'), 'Customers', 'Vị trí nhận')).rejects.toThrow(/Customers.*Vị trí nhận.*Khác/);
});

test('autocomplete accepts "[code] name" when the UI shows the name followed by the code', async ({ page }) => {
  const form = await autocomplete(page, ['XE ĐẠP RAPTOR 2B (26 INCH)6918068024026', 'XE ĐẠP RAPTOR 2B (26 INCH)6918068024099']);
  await form.pickAutocomplete(page.locator('input'), '[6918068024026] XE ĐẠP RAPTOR 2B (26 INCH)');
  await expect(page.locator('input')).toHaveValue('XE ĐẠP RAPTOR 2B (26 INCH)6918068024026');
});

test('line selection prefers an exact product label and rejects ambiguous partial rows', async ({ page }) => {
  await page.setContent(`<div class="o_form_view"><div class="o_field_x2many"><div class="o_list_renderer"><table>
    <thead><tr><th>Product</th><th>Quantity</th></tr></thead><tbody>
    <tr class="o_data_row"><td name="product_id">Item VIP</td><td>10</td></tr>
    <tr class="o_data_row"><td name="product_id">Item</td><td>1</td></tr>
    </tbody></table></div></div></div>`);
  const form = new FormView(page);
  await expect(await form.lineCell('Item', 'Quantity')).toHaveText('1');
  await page.locator('td[name="product_id"]').last().evaluate((el) => { el.textContent = 'Item Branch'; });
  await expect(form.lineCell('Item', 'Quantity')).rejects.toThrow(/Item/);
});

test('legacy POS decimal quantity presses the decimal key', async ({ page }) => {
  await page.setContent(`<article class="product">Item</article><div class="orderline selected">Item <span class="qty">1</span></div>
    <div class="numpad"><button>1</button><button>.</button><button>5</button></div>
    <script>let digits='';document.querySelectorAll('.numpad button').forEach(button=>button.onclick=()=>{digits+=button.textContent;document.querySelector('.qty').textContent=digits;});</script>`);
  await new PosTerminal(page).addProduct('Item', 1.5);
  await expect(page.locator('.qty')).toHaveText('1.5');
});

test('absence assertions reject visible old-version aliases', async ({ page }) => {
  await page.setContent('<button>New Session</button>');
  await expect(expectTextAbsent(page, 'Open Register', 100)).rejects.toThrow();
  await page.locator('button').evaluate((el) => { el.style.display = 'none'; });
  await expectTextAbsent(page, 'Open Register');
});
