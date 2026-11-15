import { test, expect } from '@playwright/test';
import { expectFieldValue, expectLineValue, expectPayment, expectStat, expectTotal } from '../src/bdd/assertions';

test.use({ storageState: { cookies: [], origins: [] } });

test('field assertions reject longer input and readonly values', async ({ page }) => {
  await page.setContent('<input value="10"><div class="readonly">Company A VIP</div>');
  await expect(expectFieldValue(page.locator('input'), '1', 100)).rejects.toThrow();
  await expect(expectFieldValue(page.locator('.readonly'), 'Company A', 100)).rejects.toThrow();
});

test('field assertions can verify an empty input and an Odoo 17 nested input', async ({ page }) => {
  await page.setContent('<input id="empty"><div class="widget"><input value="Company A"></div>');
  await expectFieldValue(page.locator('#empty'), '');
  await expectFieldValue(page.locator('.widget'), 'Company A');
});

test('line assertions compare the entire numeric value while allowing Odoo formatting', async ({ page }) => {
  await page.setContent('<div id="wrong">10.00</div><div id="decimal">1.00</div><div id="grouped">1,000.00</div>');
  await expect(expectLineValue(page.locator('#wrong'), '1', 100)).rejects.toThrow();
  await expectLineValue(page.locator('#decimal'), '1');
  await expectLineValue(page.locator('#grouped'), '1000');
});

test('line assertions reject partial text and verify an active edit input', async ({ page }) => {
  await page.setContent('<div id="text">Company A VIP</div><div id="editing"><input value="2.00"></div>');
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
});
