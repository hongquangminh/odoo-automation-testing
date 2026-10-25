import { Page, expect } from '@playwright/test';

/** Thanh menu chính: mở ứng dụng, mở menu con, đi thẳng tới action. */
export class OdooApp {
  constructor(private readonly page: Page) {}

  /** Mở action theo XML ID, vd 'sale.action_quotations_with_onboarding'. Không phụ thuộc ngôn ngữ. */
  async gotoAction(xmlId: string) {
    await this.page.goto(`/odoo/action-${xmlId}`);
    await this.waitReady();
  }

  /** Mở app theo tên hiển thị (Enterprise: home menu, Community: dropdown apps). */
  async openApp(name: string) {
    await this.page.goto('/odoo');
    const homeMenu = this.page.locator('.o_home_menu');
    await expect(homeMenu.or(this.page.locator('.o_navbar_apps_menu button')).first()).toBeVisible();
    if (!(await homeMenu.isVisible())) await this.page.locator('.o_navbar_apps_menu button').click();
    await this.page.locator('.o_app, .o_navbar_apps_menu .dropdown-item').filter({ hasText: name }).first().click();
    await this.waitReady();
  }

  /** Mở menu con, vd openMenu('Orders', 'Quotations'). */
  async openMenu(section: string, item?: string) {
    await this.page.locator('.o_menu_sections').getByRole('button', { name: section, exact: true })
      .or(this.page.locator('.o_menu_sections').getByRole('menuitem', { name: section, exact: true }))
      .first().click();
    if (item) await this.page.locator('.o-dropdown--menu .dropdown-item').filter({ hasText: item }).first().click();
    await this.waitReady();
  }

  async waitReady() {
    await expect(this.page.locator('.o_action_manager .o_view_controller').first()).toBeVisible();
  }

  async expectBreadcrumb(text: string | RegExp) {
    await expect(this.page.locator('.o_breadcrumb')).toContainText(text);
  }
}
