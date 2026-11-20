import { test, expect } from '@playwright/test';
import { uniqueValue } from '../src/bdd/unique';
import { expectPaidIncrease, rememberPaid } from '../src/bdd/paid';
import { expectFieldFilled, expectFieldValue, expectLastSessionClosed, expectLineValue, expectPayment, expectReversalEntry, expectStat, expectTotal } from '../src/bdd/assertions';

test.use({ storageState: { cookies: [], origins: [] } });

test('field assertions: reject longer input and readonly values; verify an empty input and an Odoo 17 nested input', async ({ page }) => {
  await page.setContent('<input value="10"><div class="readonly">Company A VIP</div><input id="empty"><div class="widget"><input value="Company A"></div>');
  await expect(expectFieldValue(page.locator('input').first(), '1', 100)).rejects.toThrow();
  await expect(expectFieldValue(page.locator('.readonly'), 'Company A', 100)).rejects.toThrow();
  await expectFieldValue(page.locator('#empty'), '');
  await expectFieldValue(page.locator('.widget'), 'Company A');
  await expectFieldValue(page.locator('.widget'), 'company a'); // hoa/thường không tính
});

test('field filled assertion accepts any text and rejects an empty field', async ({ page }) => {
  await page.setContent('<input id="a" value="M1-26-ABC"><input id="b" value=""><div id="c" class="ro">00000024</div><div id="d" class="ro"></div>');
  await expectFieldFilled(page.locator('#a'));
  await expectFieldFilled(page.locator('#c'));
  await expect(expectFieldFilled(page.locator('#b'), 100)).rejects.toThrow();
  await expect(expectFieldFilled(page.locator('#d'), 100)).rejects.toThrow();
});

test('field assertion accepts a partner name followed by its address on later lines (Odoo 19 Enterprise)', async ({ page }) => {
  await page.setContent('<div id="addr"><a>Company A</a><br>Ho Chi Minh<br>Vietnam</div>');
  await expectFieldValue(page.locator('#addr'), 'Company A');
  await expect(expectFieldValue(page.locator('#addr'), 'Ho Chi Minh', 100)).rejects.toThrow();
});

test('field assertions: Vietnamese number format and letter case', async ({ page }) => {
  await page.setContent('<input id="a" value="1,00000"><input id="b" value="1.234,50"><input id="c" value="NCC Công Ty">');
  await expectFieldValue(page.locator('#a'), '1');
  await expectFieldValue(page.locator('#b'), '1234.5');
  await expectFieldValue(page.locator('#c'), 'ncc công ty');
});

test('line assertions: compare the entire numeric value while allowing Odoo formatting; reject partial text; verify an active edit input', async ({ page }) => {
  await page.setContent('<div id="wrong">10.00</div><div id="decimal">1.00</div><div id="grouped">1,000.00</div><div id="text">Company A VIP</div><div id="editing"><input value="2.00"></div>');
  await expect(expectLineValue(page.locator('#wrong'), '1', 100)).rejects.toThrow();
  await expectLineValue(page.locator('#decimal'), '1');
  await expectLineValue(page.locator('#grouped'), '1000');
  await expect(expectLineValue(page.locator('#text'), 'Company A', 100)).rejects.toThrow();
  await expectLineValue(page.locator('#editing'), '2');
});

test('total assertion compares the whole amount of the named row and lists rows when missing', async ({ page }) => {
  await page.setContent(`<div class="o_form_view"><div name="tax_totals"><table><tbody>
    <tr><td><label>Untaxed Amount</label></td><td><span>$&nbsp;300,000.00</span></td></tr>
    <tr><td><label>Total</label></td><td><span>$&nbsp;345,000.00</span></td></tr></tbody></table></div></div>`);
  await expectTotal(page, ['Untaxed Amount'], '300000');
  await expectTotal(page, ['Total'], '345,000');
  await expect(expectTotal(page, ['Untaxed Amount'], '30000', 100)).rejects.toThrow();
  await expect(expectTotal(page, ['Amount Due'], '1', 100)).rejects.toThrow(/Untaxed Amount, Total/);
});

test('stat button and payment assertions read the number and the ribbon', async ({ page }) => {
  await page.setContent(`<div class="o_form_view"><button class="oe_stat_button"><span class="o_stat_value">2</span><span class="o_stat_text">Receipts</span></button>
    <div class="o_widget_web_ribbon"><span class="ribbon">Partial</span></div></div>`);
  await expectStat(page, ['Receipts'], '2');
  await expect(expectStat(page, ['Receipts'], '1', 100)).rejects.toThrow();
  await expectPayment(page, ['Partial']);
  await expect(expectPayment(page, ['Paid'], 100)).rejects.toThrow();
  await expect(expectPayment(page, ['Not Paid'], 100)).rejects.toThrow();
  // Enterprise: chưa khớp sao kê ngân hàng thì Paid và Partial đều hiện "In Payment"
  await page.locator('.ribbon').evaluate((el) => { el.textContent = 'In Payment'; });
  await expectPayment(page, ['Paid']);
  await expectPayment(page, ['Partial']);
  await expect(expectPayment(page, ['Not Paid'], 100)).rejects.toThrow();
});

test('payment assertion accepts In Payment for Paid and a translated ribbon; stat compares numbers like lines', async ({ page }) => {
  await page.setContent(`<div class="o_form_view"><button class="oe_stat_button"><span class="o_stat_value">5.00</span><span class="o_stat_text">Units</span></button>
    <div class="o_widget_web_ribbon"><span class="ribbon">In Payment</span></div></div>`);
  await expectPayment(page, ['Paid']);
  await expectStat(page, ['Units'], '5');
  await page.locator('.ribbon').evaluate((el) => { el.textContent = 'Đã thanh toán'; });
  await expectPayment(page, ['Paid', 'Đã thanh toán']);
  await expect(expectPayment(page, ['Partial', 'Thanh toán một phần'], 100)).rejects.toThrow();
  await page.locator('.ribbon').evaluate((el) => el.remove());
  await expectPayment(page, ['Not Paid']);
});

// #194: danh sách Sessions đã có nhiều phiên "Closed & Posted" từ lần chạy trước nên kiểm chữ trên màn hình luôn đúng; phải kiểm đúng phiên mới nhất của quầy
test.describe('expectLastSessionClosed (#194)', () => {
  const rpc = (rows: unknown[]) => ({ calls: [] as unknown[][], async call(...a: unknown[]) { this.calls.push(a); return rows; } });

  test('phiên đã bắt đầu gần nhất đã đóng và ghi sổ thì đạt, và chỉ hỏi đúng quầy, bỏ qua phiên rỗng vừa tự tạo', async () => {
    const r = rpc([{ name: 'Cửa Hàng POS/00039', state: 'closed' }]);
    await expectLastSessionClosed(r as never, 'Cửa Hàng POS');
    // POS tải lại màn đăng nhập quầy sau khi đóng nên Odoo tạo sẵn một phiên rỗng "opening_control" mới nhất: phải bỏ qua phiên chưa từng mở
    expect(r.calls[0].slice(0, 3)).toEqual(['pos.session', 'search_read', [[['config_id.name', '=', 'Cửa Hàng POS'], ['state', '!=', 'opening_control']]]]);
    expect(r.calls[0][3]).toMatchObject({ order: 'id desc', limit: 1 });
  });

  test('phiên mới nhất vẫn mở thì lỗi, nêu tên phiên và trạng thái, dù các phiên cũ đã đóng', async () => {
    const r = rpc([{ name: 'Cửa Hàng POS/00039', state: 'opened' }]);
    await expect(expectLastSessionClosed(r as never, 'Cửa Hàng POS')).rejects.toThrow(/Cửa Hàng POS\/00039.*opened/);
  });

  test('quầy chưa có phiên nào thì lỗi rõ', async () => {
    await expect(expectLastSessionClosed(rpc([]) as never, 'Quầy lạ')).rejects.toThrow(/Quầy lạ/);
  });
});

// #194: một hóa đơn nháp thường cũng qua được kiểm Draft/khách hàng/số tiền; bút toán đảo thì phải có hóa đơn gốc (reversed_entry_id)
test.describe('expectReversalEntry (#194)', () => {
  const rpc = (row: unknown) => ({ calls: [] as unknown[][], async call(...a: unknown[]) { this.calls.push(a); return [row]; } });

  test('có hóa đơn gốc thì đạt, và đọc đúng bản ghi đang mở', async () => {
    const r = rpc({ id: 19488, move_type: 'out_refund', reversed_entry_id: [19487, 'INV/2026/15736'] });
    await expectReversalEntry(r as never, 19488);
    expect(r.calls[0].slice(0, 3)).toEqual(['account.move', 'read', [[19488], ['move_type', 'reversed_entry_id']]]);
  });

  test('hóa đơn nháp thường (không có hóa đơn gốc) thì lỗi, nêu id và loại', async () => {
    await expect(expectReversalEntry(rpc({ id: 7, move_type: 'out_invoice', reversed_entry_id: false }) as never, 7)).rejects.toThrow(/#7.*out_invoice.*hóa đơn gốc/);
  });
});

// #194 mục 3: tổng tiền phụ thuộc thuế mặc định của công ty, nên kiểm số tiền ĐÃ THANH TOÁN tăng đúng mức đã trả, không cần biết thuế.
// Odoo 19: khoản thanh toán in_process không làm giảm amount_residual nên phải cộng cả các khoản thanh toán có invoice_ids chứa hóa đơn.
test.describe('số tiền đã thanh toán (#194)', () => {
  type Inv = { amount_total: number; amount_residual: number };
  type Pay = { amount: number; state: string };
  /** Mỗi lần đọc hóa đơn lấy phần tử kế tiếp; tìm account.payment trả danh sách khoản trả của lần đọc hóa đơn đó (hoặc ném lỗi như bản không có invoice_ids) */
  const rpc = (invoices: Inv[], payments: (Pay[] | Error)[]) => {
    let reads = 0, at = 0;
    return { calls: [] as unknown[][], async call(model: string, ...rest: unknown[]) {
      this.calls.push([model, ...rest]);
      if (model === 'account.move') { at = Math.min(reads++, invoices.length - 1); return [invoices[at]]; }
      const list = payments[Math.min(at, payments.length - 1)];
      if (list instanceof Error) throw list;
      return list;
    } };
  };
  const page = () => ({}) as never;

  test('Odoo 19: trả 100000 trên hóa đơn có thuế (khoản in_process, residual không đổi) thì đã thanh toán tăng 100000', async () => {
    const r = rpc([{ amount_total: 440000, amount_residual: 440000 }, { amount_total: 440000, amount_residual: 440000 }], [[], [{ amount: 100000, state: 'in_process' }]]);
    const p = page();
    await rememberPaid(r as never, p, 55);
    await expectPaidIncrease(r as never, p, 55, '100000');
    expect(r.calls.find((c) => c[0] === 'account.payment')?.slice(1, 3)).toEqual(['search_read', [[['invoice_ids', 'in', [55]], ['state', 'in', ['in_process', 'paid']]]]]);
  });

  test('bản cũ: residual giảm ngay thì đạt, kể cả khi account.payment không có invoice_ids', async () => {
    const r = rpc([{ amount_total: 440000, amount_residual: 440000 }, { amount_total: 440000, amount_residual: 340000 }], [new Error('Invalid field invoice_ids')]);
    const p = page();
    await rememberPaid(r as never, p, 55);
    await expectPaidIncrease(r as never, p, 55, '100000');
  });

  test('tăng sai mức thì lỗi nêu số lúc đầu, hiện tại và mong đợi', async () => {
    const r = rpc([{ amount_total: 440000, amount_residual: 440000 }], [[]]);
    const p = page();
    await rememberPaid(r as never, p, 55);
    await expect(expectPaidIncrease(r as never, p, 55, '100000', 300)).rejects.toThrow(/0.*100000/s);
  });

  test('chưa ghi nhớ thì lỗi rõ; nhận số thập phân dấu phẩy', async () => {
    await expect(expectPaidIncrease(rpc([{ amount_total: 1, amount_residual: 1 }], [[]]) as never, page(), 1, '1')).rejects.toThrow(/ghi nhớ/);
    const r = rpc([{ amount_total: 10, amount_residual: 10 }, { amount_total: 10, amount_residual: 7.5 }], [[], []]);
    const p = page();
    await rememberPaid(r as never, p, 1);
    await expectPaidIncrease(r as never, p, 1, '2,5');
  });
});

test('ô tích chọn so với true/false, không phải "on"', async ({ page }) => {
  await page.setContent('<input id="on" type="checkbox" checked><input id="off" type="checkbox"><div id="w"><input type="checkbox" checked></div>');
  await expectFieldValue(page.locator('#on'), 'true');
  await expectFieldValue(page.locator('#off'), 'false');
  await expectFieldValue(page.locator('#w'), 'True');
  await expect(expectFieldValue(page.locator('#off'), 'true', 100)).rejects.toThrow();
});

test('{mã duy nhất}: cùng một chuỗi trong một kịch bản, khác nhau giữa hai lần chạy', async ({ page, browser }) => {
  const a = uniqueValue(page, 'Thuế {mã duy nhất}');
  expect(a).toMatch(/^Thuế [0-9A-Z]{6}$/);
  expect(uniqueValue(page, 'Thuế {mã duy nhất}')).toBe(a);
  expect(uniqueValue(page, 'không có mã')).toBe('không có mã');
  const other = await (await browser.newContext()).newPage();
  await new Promise((r) => setTimeout(r, 5));
  expect(uniqueValue(other, 'Thuế {mã duy nhất}')).not.toBe(a);
});
