import { test, expect } from '@playwright/test';
import { expectFieldValue, expectLineValue, expectPayment, expectStat, expectTotal } from '../src/bdd/assertions';

test.use({ storageState: { cookies: [], origins: [] } });

test('field assertions: reject longer input and readonly values; verify an empty input and an Odoo 17 nested input', async ({ page }) => {
  await page.setContent('<input value="10"><div class="readonly">Company A VIP</div><input id="empty"><div class="widget"><input value="Company A"></div>');
  await expect(expectFieldValue(page.locator('input').first(), '1', 100)).rejects.toThrow();
  await expect(expectFieldValue(page.locator('.readonly'), 'Company A', 100)).rejects.toThrow();
  await expectFieldValue(page.locator('#empty'), '');
  await expectFieldValue(page.locator('.widget'), 'Company A');
  await expectFieldValue(page.locator('.widget'), 'company a'); // hoa/thường không tính
});

test('field assertion accepts a partner name followed by its address on later lines (Odoo 19 Enterprise)', async ({ page }) => {
  await page.setContent('<div id="addr"><a>Company A</a><br>Ho Chi Minh<br>Vietnam</div>');
  await expectFieldValue(page.locator('#addr'), 'Company A');
  await expect(expectFieldValue(page.locator('#addr'), 'Ho Chi Minh', 100)).rejects.toThrow();
});

test('field assertions: Vietnamese number format and letter case', async ({ page }) => {
  await page.setContent('<input id="a" value="1,00000"><input id="b" value="1.234,50"><input id="c" value="NCC Công Ty">');
  await expectFieldValue(page.locator('#a'), '1');
  await expectFieldValue(page.locator('#b'), '1234.5');
  await expectFieldValue(page.locator('#c'), 'ncc công ty');
});

test('line assertions: compare the entire numeric value while allowing Odoo formatting; reject partial text; verify an active edit input', async ({ page }) => {
  await page.setContent('<div id="wrong">10.00</div><div id="decimal">1.00</div><div id="grouped">1,000.00</div><div id="text">Company A VIP</div><div id="editing"><input value="2.00"></div>');
  await expect(expectLineValue(page.locator('#wrong'), '1', 100)).rejects.toThrow();
  await expectLineValue(page.locator('#decimal'), '1');
  await expectLineValue(page.locator('#grouped'), '1000');
  await expect(expectLineValue(page.locator('#text'), 'Company A', 100)).rejects.toThrow();
  await expectLineValue(page.locator('#editing'), '2');
});

test('total assertion compares the whole amount of the named row and lists rows when missing', async ({ page }) => {
  await page.setContent(`<div class="o_form_view"><div name="tax_totals"><table><tbody>
    <tr><td><label>Untaxed Amount</label></td><td><span>$&nbsp;300,000.00</span></td></tr>
    <tr><td><label>Total</label></td><td><span>$&nbsp;345,000.00</span></td></tr></tbody></table></div></div>`);
  await expectTotal(page, ['Untaxed Amount'], '300000');
  await expectTotal(page, ['Total'], '345,000');
  await expect(expectTotal(page, ['Untaxed Amount'], '30000', 100)).rejects.toThrow();
  await expect(expectTotal(page, ['Amount Due'], '1', 100)).rejects.toThrow(/Untaxed Amount, Total/);
});

test('stat button and payment assertions read the number and the ribbon', async ({ page }) => {
  await page.setContent(`<div class="o_form_view"><button class="oe_stat_button"><span class="o_stat_value">2</span><span class="o_stat_text">Receipts</span></button>
    <div class="o_widget_web_ribbon"><span class="ribbon">Partial</span></div></div>`);
  await expectStat(page, ['Receipts'], '2');
  await expect(expectStat(page, ['Receipts'], '1', 100)).rejects.toThrow();
  await expectPayment(page, ['Partial']);
  await expect(expectPayment(page, ['Paid'], 100)).rejects.toThrow();
  await expect(expectPayment(page, ['Not Paid'], 100)).rejects.toThrow();
  // Enterprise: chưa khớp sao kê ngân hàng thì Paid và Partial đều hiện "In Payment"
  await page.locator('.ribbon').evaluate((el) => { el.textContent = 'In Payment'; });
  await expectPayment(page, ['Paid']);
  await expectPayment(page, ['Partial']);
  await expect(expectPayment(page, ['Not Paid'], 100)).rejects.toThrow();
});

test('payment assertion accepts In Payment for Paid and a translated ribbon; stat compares numbers like lines', async ({ page }) => {
  await page.setContent(`<div class="o_form_view"><button class="oe_stat_button"><span class="o_stat_value">5.00</span><span class="o_stat_text">Units</span></button>
    <div class="o_widget_web_ribbon"><span class="ribbon">In Payment</span></div></div>`);
  await expectPayment(page, ['Paid']);
  await expectStat(page, ['Units'], '5');
  await page.locator('.ribbon').evaluate((el) => { el.textContent = 'Đã thanh toán'; });
  await expectPayment(page, ['Paid', 'Đã thanh toán']);
  await expect(expectPayment(page, ['Partial', 'Thanh toán một phần'], 100)).rejects.toThrow();
  await page.locator('.ribbon').evaluate((el) => el.remove());
  await expectPayment(page, ['Not Paid']);
});
