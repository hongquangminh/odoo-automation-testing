import { Page, expect } from '@playwright/test';
import type { OdooRpc } from '../odoo-rpc';
import { parseQty } from './quantity';

const before = new WeakMap<Page, number>();

/**
 * Số tiền đã thanh toán của hóa đơn/bill: lớn hơn giữa (tổng − còn lại) và tổng các khoản thanh toán đang xử lý hoặc đã trả có invoice_ids chứa nó.
 * Odoo 19 không trừ khoản thanh toán in_process (chưa đối soát ngân hàng) khỏi amount_residual, còn bản cũ trừ ngay; lấy cả hai để đúng cả hai kiểu.
 * Kiểm bằng mức TĂNG chứ không bằng số tuyệt đối vì tổng tiền phụ thuộc thuế mặc định của công ty (#194).
 */
async function paid(rpc: Pick<OdooRpc, 'call'>, id: number): Promise<number> {
  const [move] = await rpc.call<{ amount_total: number; amount_residual: number }[]>('account.move', 'read', [[id], ['amount_total', 'amount_residual']]);
  const byResidual = move.amount_total - move.amount_residual;
  // bản Odoo không có account.payment.invoice_ids thì bản đó trừ khoản trả khỏi amount_residual ngay, nên byResidual đã đủ
  const payments = await rpc.call<{ amount: number }[]>('account.payment', 'search_read', [[['invoice_ids', 'in', [id]], ['state', 'in', ['in_process', 'paid']]]], { fields: ['amount'] }).catch(() => []);
  return Math.max(byResidual, payments.reduce((sum, p) => sum + p.amount, 0));
}

export async function rememberPaid(rpc: Pick<OdooRpc, 'call'>, page: Page, id: number) {
  before.set(page, await paid(rpc, id));
}

export async function expectPaidIncrease(rpc: Pick<OdooRpc, 'call'>, page: Page, id: number, increase: string, timeout = 15_000) {
  const start = before.get(page);
  if (start === undefined) throw new Error('Chưa có bước "ghi nhớ số tiền đã thanh toán" trước bước này');
  const want = parseQty(increase);
  let now = start;
  // thanh toán ghi sổ sau khi bấm Create Payment một lúc, nên chờ tới khi số đã trả tăng đúng mức
  await expect.poll(async () => { now = await paid(rpc, id); return Math.abs(now - start - want) < 0.005; }, { timeout, message: `Số tiền đã thanh toán: lúc ghi nhớ ${start}, hiện tại ${now}, mong đợi tăng ${want}` }).toBe(true);
}
