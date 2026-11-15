import { test, expect } from '@playwright/test';
import { expectFieldValue, expectLineValue } from '../src/bdd/assertions';

test.use({ storageState: { cookies: [], origins: [] } });

test('field assertions: reject longer input and readonly values; verify an empty input and an Odoo 17 nested input', async ({ page }) => {
  await page.setContent('<input value="10"><div class="readonly">Company A VIP</div><input id="empty"><div class="widget"><input value="Company A"></div>');
  await expect(expectFieldValue(page.locator('input').first(), '1', 100)).rejects.toThrow();
  await expect(expectFieldValue(page.locator('.readonly'), 'Company A', 100)).rejects.toThrow();
  await expectFieldValue(page.locator('#empty'), '');
  await expectFieldValue(page.locator('.widget'), 'Company A');
});

test('line assertions: compare the entire numeric value while allowing Odoo formatting; reject partial text; verify an active edit input', async ({ page }) => {
  await page.setContent('<div id="wrong">10.00</div><div id="decimal">1.00</div><div id="grouped">1,000.00</div><div id="text">Company A VIP</div><div id="editing"><input value="2.00"></div>');
  await expect(expectLineValue(page.locator('#wrong'), '1', 100)).rejects.toThrow();
  await expectLineValue(page.locator('#decimal'), '1');
  await expectLineValue(page.locator('#grouped'), '1000');
  await expect(expectLineValue(page.locator('#text'), 'Company A', 100)).rejects.toThrow();
  await expectLineValue(page.locator('#editing'), '2');
});
