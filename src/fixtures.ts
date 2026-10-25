import { test as base } from '@playwright/test';
import { OdooRpc } from './odoo-rpc';
import { OdooApp } from './pages/OdooApp';
import { FormView } from './pages/FormView';
import { ListView } from './pages/ListView';
import { SaleOrderPage } from './pages/SaleOrderPage';

export type Fixtures = {
  rpc: OdooRpc;
  odoo: OdooApp;
  form: FormView;
  list: ListView;
  saleOrder: SaleOrderPage;
};

/** Dùng chung cho test code (tests/) và test cho QC (src/bdd/steps.ts). */
export const fixtures: Parameters<typeof base.extend<Fixtures>>[0] = {
  rpc: async ({ page }, use) => use(new OdooRpc(page.request)),
  odoo: async ({ page }, use) => use(new OdooApp(page)),
  form: async ({ page }, use) => use(new FormView(page)),
  list: async ({ page }, use) => use(new ListView(page)),
  saleOrder: async ({ page }, use) => use(new SaleOrderPage(page)),
};

export const test = base.extend<Fixtures>(fixtures);

export { expect } from '@playwright/test';

/** Tên duy nhất cho dữ liệu test, tránh trùng giữa các lần chạy. */
export const uniq = (prefix: string) => `${prefix} ${Date.now().toString(36)}`;
