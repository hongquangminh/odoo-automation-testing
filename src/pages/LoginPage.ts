import { Page, expect } from '@playwright/test';
import { config, findRole } from '../config';
import { forgetLang } from '../bdd/i18n';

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
    // lỗi gốc của fill mang giá trị mật khẩu trong nhật ký thao tác nên không ném lại (#229)
    await this.page.locator('input[name="password"]').fill(password).catch(() => {
      throw new Error('Không điền được ô mật khẩu trên màn hình đăng nhập Odoo (ô không hiện hoặc bị vô hiệu hoá).');
    });
    await this.page.locator('form.oe_login_form button[type="submit"]').click();
  }

  /** Đăng nhập lại bằng tài khoản của một vai trò (bỏ phiên đang dùng) để test phân quyền. */
  async loginAs(role: string) {
    const { user, password } = findRole(role);
    await this.page.context().clearCookies();
    await this.goto(config.db);
    await this.login(user, password);
    await this.expectLoggedIn();
    forgetLang(this.page.request); // tài khoản vai trò có thể để ngôn ngữ khác tài khoản chính
  }

  async expectLoggedIn() {
    const navbar = this.page.locator('.o_main_navbar');
    const error = this.page.locator('.oe_login_form .alert-danger');
    // máy chủ chậm có thể mất cả phút để nạp giao diện sau đăng nhập; gặp thông báo lỗi của Odoo thì dừng ngay và nói rõ nguyên nhân
    try {
      await expect(navbar.or(error).first()).toBeVisible({ timeout: 60_000 });
    } catch {
      throw new Error(`Đăng nhập Odoo không vào được màn hình chính sau 60 giây (đang ở ${this.page.url()}). Kiểm tra lại đường dẫn Odoo, tên database và tài khoản ở Cấu hình dự án > Môi trường, hoặc tài khoản có đang bật xác thực 2 bước không.`);
    }
    if (await error.isVisible()) throw new Error(`Odoo từ chối đăng nhập: "${(await error.innerText()).trim()}". Kiểm tra lại tài khoản/mật khẩu và tên database ở Cấu hình dự án > Môi trường.`);
  }

  async expectError() {
    await expect(this.page.locator('.oe_login_form .alert-danger')).toBeVisible();
  }
}
