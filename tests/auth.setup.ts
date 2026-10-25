import { test as setup } from '@playwright/test';
import { config } from '../src/config';
import { LoginPage } from '../src/pages/LoginPage';
import { STORAGE_STATE } from '../playwright.config';

// Đăng nhập 1 lần, lưu session để các test khác dùng lại.
setup('đăng nhập Odoo', async ({ page }) => {
  const login = new LoginPage(page);
  await login.goto(config.db);
  await login.login(config.user, config.password);
  await login.expectLoggedIn();
  await page.context().storageState({ path: STORAGE_STATE });
});
