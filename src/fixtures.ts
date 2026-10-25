import { test as base } from '@playwright/test';
import { OdooRpc } from './odoo-rpc';
import { OdooApp } from './pages/OdooApp';
import { FormView } from './pages/FormView';
import { ListView } from './pages/ListView';
import { SaleOrderPage } from './pages/SaleOrderPage';

type Fixtures = {
  rpc: OdooRpc;
  odoo: OdooApp;
  form: FormView;
  list: ListView;
  saleOrder: SaleOrderPage;
};

export const test = base.extend<Fixtures>({
  rpc: async ({ page }, use) => use(new OdooRpc(page.request)),
  odoo: async ({ page }, use) => use(new OdooApp(page)),
  form: async ({ page }, use) => use(new FormView(page)),
  list: async ({ page }, use) => use(new ListView(page)),
  saleOrder: async ({ page }, use) => use(new SaleOrderPage(page)),
});

export { expect } from '@playwright/test';

/** Tên duy nhất cho dữ liệu test, tránh trùng giữa các lần chạy. */
export const uniq = (prefix: string) => `${prefix} ${Date.now().toString(36)}`;
