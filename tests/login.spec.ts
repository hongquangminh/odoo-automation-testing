import { test } from '@playwright/test';
import { config } from '../src/config';
import { LoginPage } from '../src/pages/LoginPage';

test.describe('Đăng nhập', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('sai mật khẩu thì báo lỗi', async ({ page }) => {
    const login = new LoginPage(page);
    await login.goto(config.db);
    await login.login(config.user, 'wrong-password');
    await login.expectError();
  });
});
