import { Page, expect } from '@playwright/test';
import { odooMajor, usesOdooPath } from '../odoo-version';
import { escapeRegex } from './FormView';

/** Thanh menu chính: mở ứng dụng, mở menu con, đi thẳng tới action. */
export class OdooApp {
  constructor(private readonly page: Page) {}

  /** Mở action theo XML ID, vd 'sale.action_quotations_with_onboarding'. Không phụ thuộc ngôn ngữ. */
  async gotoAction(xmlId: string) {
    const modern = usesOdooPath(await odooMajor(this.page.request));
    await this.page.goto(modern ? `/odoo/action-${xmlId}` : `/web#action=${xmlId}`);
    await this.waitReady();
  }

  /** Mở app theo tên hiển thị (Enterprise: home menu, Community: dropdown apps). */
  async openApp(name: string) {
    await this.page.goto(usesOdooPath(await odooMajor(this.page.request)) ? '/odoo' : '/web');
    const homeMenu = this.page.locator('.o_home_menu');
    await expect(homeMenu.or(this.page.locator('.o_navbar_apps_menu button')).first()).toBeVisible();
    if (!(await homeMenu.isVisible())) await this.page.locator('.o_navbar_apps_menu button').click();
    // Community không có app "Accounting" (của Enterprise) mà có "Invoicing" với cùng menu hóa đơn
    const label = name === 'Accounting' ? /Accounting|Invoicing/ : name;
    // khớp nguyên tên trước: "Purchase" / "Mua hàng" không được nhận nhầm app "Purchase Requests" / "Yêu cầu mua hàng" chứa tên đó
    const apps = this.page.locator('.o_app, .o_navbar_apps_menu .dropdown-item');
    const exact = apps.filter({ hasText: new RegExp(`^\\s*(${typeof label === 'string' ? escapeRegex(label) : label.source})\\s*$`, 'i') });
    await ((await exact.count()) ? exact : apps.filter({ hasText: label })).first().click();
    await this.waitReady();
  }

  /** Mở menu con, vd openMenu('Orders', 'Quotations'). */
  async openMenu(section: string, item?: string) {
    const top = this.page.locator('.o_menu_sections').getByRole('button', { name: section, exact: true })
      .or(this.page.locator('.o_menu_sections').getByRole('menuitem', { name: section, exact: true }))
      .first();
    // thanh menu hẹp (Kế toán có nhiều mục) thì Odoo gom bớt mục vào nút "+": mở rộng cửa sổ cho hiện đủ
    const visible = () => top.waitFor({ state: 'visible', timeout: 5_000 }).then(() => true, () => false);
    if (!(await visible())) await this.page.setViewportSize({ width: 1920, height: 1080 });
    // vẫn không đủ chỗ (nhiều mục / nhãn tiếng Việt dài): mục nằm trong nút "+", mở nút đó rồi bấm thẳng mục con, Odoo liệt kê phẳng cả mục con trong đó
    if (!(await visible()) && (await this.page.locator('.o_menu_sections_more button').count())) {
      await this.page.locator('.o_menu_sections_more button').click();
      // shortcut: nhận theo chữ trong menu "+" nên 2 mục trùng tên ở 2 nhóm khác nhau sẽ bấm mục đầu tiên
      await this.page.locator('.o-dropdown--menu .dropdown-item').filter({ hasText: item ?? new RegExp(`^\\s*${escapeRegex(section)}\\s*$`) }).first().click();
      return this.waitReady();
    }
    await top.click();
    if (item) {
      // đợi màn hình đổi sang menu mới: nếu không, Accounting còn dashboard cũ thì bước kế tiếp bấm nhầm nút của dashboard
      const before = this.page.url();
      // khớp nguyên tên trước như openApp: mục ghi "Rules" không được nhận nhầm một mục chứa chữ đó đứng trước (vd "Putaway Rules")
      const items = this.page.locator('.o-dropdown--menu .dropdown-item');
      const exact = items.filter({ hasText: new RegExp(`^\\s*${escapeRegex(item)}\\s*$`, 'i') });
      await items.first().waitFor();
      await ((await exact.count()) ? exact : items.filter({ hasText: item })).first().click();
      await expect(this.page).not.toHaveURL(before).catch(() => {}); // menu trùng màn hình đang mở thì URL không đổi
    }
    await this.waitReady();
  }

  async waitReady() {
    // báo cáo kế toán động (Bảng cân đối thử, Công nợ quá hạn...) không dùng list/form/kanban mà có màn hình riêng
    await expect(this.page.locator('.o_action_manager .o_view_controller, .o_action_manager .o_action.account_report').first()).toBeVisible();
  }

  async expectBreadcrumb(text: string | RegExp) {
    await expect(this.page.locator('.o_breadcrumb')).toContainText(text);
  }
}
