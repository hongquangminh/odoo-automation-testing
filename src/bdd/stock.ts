import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { OdooRpc } from '../odoo-rpc';
import { odooMajor } from '../odoo-version';

const memo = new WeakMap<Page, Map<string, number>>();

/** Tồn kho hiện có (On Hand) của đúng 1 sản phẩm theo tên; báo rõ khi sản phẩm không theo dõi tồn kho vì khi đó Odoo luôn trả 0. */
export async function onHand(page: Page, name: string): Promise<number> {
  const major = await odooMajor(page.request);
  const kind = major >= 18 ? 'is_storable' : 'detailed_type';
  const rows = await new OdooRpc(page.request).call<Record<string, any>[]>('product.product', 'search_read', [[['name', '=', name]]], { fields: ['qty_available', kind], limit: 3 });
  if (rows.length !== 1) throw new Error(rows.length ? `Có ${rows.length} sản phẩm tên "${name}", cần đúng 1 để kiểm tồn kho` : `Không thấy sản phẩm "${name}"`);
  const [row] = rows;
  if (major >= 18 ? !row.is_storable : row.detailed_type !== 'product') throw new Error(`Sản phẩm "${name}" không theo dõi tồn kho (bật "Track Inventory" trên sản phẩm) nên Odoo không tính tồn.`);
  return row.qty_available;
}

export async function rememberStock(page: Page, name: string) {
  const map = memo.get(page) ?? memo.set(page, new Map()).get(page)!;
  map.set(name, await onHand(page, name));
}

/** Tồn kho bây giờ so với lúc "ghi nhớ tồn kho": delta ghi "10", "+10" hoặc "-4". */
export async function expectStockChange(page: Page, name: string, delta: string, timeout = 10_000) {
  const before = memo.get(page)?.get(name);
  if (before === undefined) throw new Error(`Chưa "ghi nhớ tồn kho của "${name}"" trước bước này`);
  await expect.poll(async () => (await onHand(page, name)) - before, { timeout, message: `Tồn kho "${name}" thay đổi so với lúc ghi nhớ (${before})` }).toBe(Number(delta));
}

const codes = new WeakMap<Page, string>();

/** Mã chứng từ đang mở (P00008, S00012...) lấy từ thanh đường dẫn, để kịch bản chọn đúng chứng từ vừa tạo thay vì đoán tên. */
export async function rememberCode(page: Page) {
  const crumb = page.locator('.o_breadcrumb .breadcrumb-item.active, .o_breadcrumb .o_last_breadcrumb_item').filter({ visible: true }).first();
  await expect(crumb).toHaveText(/\S/);
  codes.set(page, (await crumb.innerText()).trim());
}

export function recalledCode(page: Page): string {
  const code = codes.get(page);
  if (!code) throw new Error('Chưa có bước "ghi nhớ mã chứng từ hiện tại" trước bước này');
  return code;
}
