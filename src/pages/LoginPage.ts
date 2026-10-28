import { Page, expect } from '@playwright/test';
import { config, findRole } from '../config';

export class LoginPage {
  constructor(private readonly page: Page) {}

  async goto(db?: string) {
    await this.page.goto(db ? `/web/login?db=${encodeURIComponent(db)}` : '/web/login');
  }

  async login(user: string, password: string) {
    // Odoo 19 nhớ các tài khoản đã đăng nhập trên trình duyệt và hiện màn hình "Choose a user" thay cho form: bấm "Use another user" để ra form
    const form = this.page.locator('input[name="login"]');
    const another = this.page.getByRole('button', { name: 'Use another user' });
    await expect(form.or(another).filter({ visible: true }).first()).toBeVisible();
    if (await another.isVisible()) await another.click();
    await this.page.locator('input[name="login"]').fill(user);
    await this.page.locator('input[name="password"]').fill(password);
    await this.page.locator('form.oe_login_form button[type="submit"]').click();
  }

  /** Đăng nhập lại bằng tài khoản của một vai trò (bỏ phiên đang dùng) để test phân quyền. */
  async loginAs(role: string) {
    const { user, password } = findRole(role);
    await this.page.context().clearCookies();
    await this.goto(config.db);
    await this.login(user, password);
    await this.expectLoggedIn();
  }

  async expectLoggedIn() {
    await expect(this.page.locator('.o_main_navbar')).toBeVisible();
  }

  async expectError() {
    await expect(this.page.locator('.oe_login_form .alert-danger')).toBeVisible();
  }
}
