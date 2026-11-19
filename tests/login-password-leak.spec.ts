import { test, expect } from '@playwright/test';
import { LoginPage } from '../src/pages/LoginPage';

// #229: ô mật khẩu lỗi lúc điền thì thông báo của Playwright mang theo giá trị mật khẩu (nhật ký của fill)
test.describe('Đăng nhập: lỗi điền mật khẩu', () => {
  test.use({ storageState: { cookies: [], origins: [] }, actionTimeout: 1000 });

  test('không đưa mật khẩu vào thông báo lỗi', async ({ page }) => {
    const PASSWORD = 'MATKHAUGIA-QWERTY123';
    await page.setContent(`<form class="oe_login_form"><input name="login"><input name="password" disabled><button type="submit">Log in</button></form>`);
    const err = await new LoginPage(page).login('u', PASSWORD).then(() => null, (e: Error) => e);
    expect(err, 'điền ô mật khẩu bị vô hiệu hoá phải lỗi').not.toBeNull();
    expect(`${err!.message}\n${err!.stack}`).not.toContain(PASSWORD);
  });
});
