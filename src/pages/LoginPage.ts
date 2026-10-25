import { Page, expect } from '@playwright/test';

export class LoginPage {
  constructor(private readonly page: Page) {}

  async goto(db?: string) {
    await this.page.goto(db ? `/web/login?db=${encodeURIComponent(db)}` : '/web/login');
  }

  async login(user: string, password: string) {
    await this.page.locator('input[name="login"]').fill(user);
    await this.page.locator('input[name="password"]').fill(password);
    await this.page.locator('form.oe_login_form button[type="submit"]').click();
  }

  async expectLoggedIn() {
    await expect(this.page.locator('.o_main_navbar')).toBeVisible();
  }

  async expectError() {
    await expect(this.page.locator('.oe_login_form .alert-danger')).toBeVisible();
  }
}
