// npm run test:web — Odoo giả lập bằng cách thay fetch
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autofill, client, isPlaceholder, labelHint, labelWarnings, menuPaths, nearest, sample, scanLabels, suggest } from '../lib/odoo-labels.mjs';

const ARCH = `<form><header><button string="Confirm" name="action_confirm" type="object"/><button string="Hidden" invisible="1"/>
<field name="state" widget="statusbar"/></header><sheet><group><field name="partner_id"/><field name="note" nolabel="1"/></group>
<label for="date" string="Delivery Date"/><field name="order_line"><list><field name="product_id"/></list></field></sheet></form>`;
const FIELDS = {
  partner_id: { string: 'Customer', type: 'many2one', relation: 'res.partner' }, note: { string: 'Note', type: 'char' },
  date: { string: 'Commitment', type: 'date' }, order_line: { string: 'Lines', type: 'one2many' }, product_id: { string: 'Product', type: 'many2one' },
  state: { string: 'Status', type: 'selection', selection: [['draft', 'Quotation'], ['sale', 'Sales Order']] },
};
globalThis.fetch = async (url, opts = {}) => {
  const path = new URL(url).pathname;
  const params = opts.body && JSON.parse(opts.body).params;
  const result = {
    '/web/session/authenticate': { uid: 2, user_context: { lang: 'en_US' } },
    '/web/action/load': { res_model: 'sale.order', views: [[false, 'list'], [false, 'form']] },
    '/web/dataset/call_kw/sale.order/get_views': { views: { form: { arch: ARCH } }, models: { 'sale.order': { fields: FIELDS } } },
    '/web/dataset/call_kw/product.product/name_search': [[1, 'Máy in laser A4']].filter((r) => r[1].includes(params?.kwargs?.name ?? '')),
    '/web/dataset/call_kw/res.partner/name_search': [[7, 'Công ty An Phát'], [8, 'Công ty Bình Minh']].filter((r) => r[1].includes(params?.kwargs?.name ?? '')),
  }[path];
  const menus = { root: { children: [1] }, 1: { name: 'Sales', children: [2], actionID: 0 }, 2: { name: 'Orders', children: [3], actionID: 0 }, 3: { name: 'Quotations', children: [], actionID: 9 } };
  // không dùng Response vì nó chặn header set-cookie
  return { headers: new Headers([['set-cookie', 'session_id=x; Path=/']]), json: async () => (path === '/web/webclient/load_menus' ? menus : { result }) };
};
const s = { odooUrl: 'odoo.test', odooDb: 'db', odooUser: 'u', odooPassword: 'p' };
const text = 'Kịch bản: A\n    Biết mở menu "Sales > Orders > Quotations"\n    Khi bấm nút "Con"\n    Và nhập "Customer" là "An"\n    Thì kiểm tra trạng thái là "';
const at = (needle) => text.indexOf(needle) + needle.length;

test('gợi ý menu, nút, ô, giá trị many2one, trạng thái', async () => {
  assert.deepEqual((await suggest(s, text, at('"Sales'))).items, ['Sales > Orders > Quotations']);
  const b = await suggest(s, text, at('"Con'));
  assert.deepEqual([b.kind, b.items, text.slice(b.start, b.end), b.closed], ['button', ['Confirm'], 'Con', true]);
  assert.deepEqual((await suggest(s, text, at('nhập "'))).items, ['Customer', 'Delivery Date']); // không có ô nolabel và ô trong dòng chi tiết
  assert.deepEqual((await suggest(s, text, at('là "An'))).items, ['Công ty An Phát']);
  const st = await suggest(s, text, text.length);
  assert.deepEqual([st.kind, st.items, st.closed], ['state', ['Quotation', 'Sales Order'], false]);
  assert.deepEqual((await suggest(s, text, at('Khi bấm'))).items, []); // ngoài dấu ""
});

test('cảnh báo nhãn không có trên Odoo', async () => {
  const w = await labelWarnings(s, text.replace('"Con"', '"Hidden"').replace('"An"', '"Không có"') + 'Sales Order"\n    Và mở menu "Sales > Nope"', 'a.feature');
  assert.equal(w.length, 3);
  assert.match(w[0], /a\.feature \(3\).*nút "Hidden"/);
  assert.match(w[1], /chưa có "Không có"/);
  assert.match(w[2], /menu "Sales > Nope"/);
});

test('nearest: chỉ đề nghị khi có đúng một nhãn gần giống, không đoán bừa', () => {
  assert.equal(nearest(['Confirm', 'Cancel', 'Send by Email'], 'Confirn'), 'Confirm');
  assert.equal(nearest(['Sales > Orders > Quotations', 'Sales > Orders > Orders'], 'Orders > Quotations'), 'Sales > Orders > Quotations'); // thiếu App ở đầu
  assert.equal(nearest(['Confirm', 'Cancel'], 'Create Draft'), undefined); // xa: có thể là nút trong cửa sổ bật lên
  assert.equal(nearest(['Cat', 'Car'], 'Cap'), undefined); // hòa
});

test('gợi ý sửa nhãn: đổi sang nhãn gần giống có trên Odoo, soft, chỉ thay đúng chữ trong dấu ""', async () => {
  const t = 'Kịch bản: A\n    Biết mở menu "Sales > Orders > Quotations"\n    Khi bấm nút "Confirn"\n    Và nhập "Custmer" là "An"\n    Thì kiểm tra trạng thái là "Quotaton"\n    Và bấm nút "Create Draft"\n';
  const { warnings, fixes } = await scanLabels(s, t, 'a.feature');
  assert.equal(warnings.length, 4);
  assert.deepEqual(fixes.map((f) => [f.line, f.text.trim(), f.soft]), [
    [3, 'Khi bấm nút "Confirm"', true], [4, 'Và nhập "Customer" là "An"', true], [5, 'Thì kiểm tra trạng thái là "Quotation"', true],
  ]); // "Create Draft" quá xa nên không đoán
  assert.equal((await scanLabels(s, 'Biết mở menu "Orders > Quotations"', 'a.feature')).fixes[0].text, 'Biết mở menu "Sales > Orders > Quotations"');
  assert.deepEqual((await scanLabels({ ...s, odooUrl: '' }, t)).fixes, []);
});

test('giá trị giữ chỗ "QC điền": gom theo ô, không đối chiếu với Odoo; bước trong màn hình POS không bị đối chiếu với form', async () => {
  ['<QC điền kho>', '[QC điền kho nhận]', 'Kho hàng cần QC điền', '<chi nhánh>'].forEach((v) => assert.equal(isPlaceholder(v), true, v));
  ['Công ty An Phát', '[A1] Bàn ủi', 'KCL/Kho kinh doanh', '6428'].forEach((v) => assert.equal(isPlaceholder(v), false, v));
  const step = (kw, t) => `    ${kw} ${t}\n`;
  const t = 'Kịch bản: A\n' + step('Biết', 'mở menu "Sales > Orders > Quotations"') + step('Khi', 'nhập "Customer" là "<QC điền khách>"') + step('Và', 'nhập "Customer" là "<QC điền khách>"')
    + step('Và', 'thêm dòng sản phẩm "[QC điền sản phẩm]" số lượng "1"') + step('Khi', 'bấm nút "Hidden"') + step('Và', 'nhập "Customer" là "Không có"')
    + 'Kịch bản: B\n' + step('Biết', 'mở menu "Sales > Orders > Quotations"') + step('Khi', 'mở quầy "Quầy 1"') + step('Và', 'bấm nút "Payment"') + step('Thì', 'kiểm tra trường "Customer" là "x"')
    + step('Và', 'đóng quầy') + step('Và', 'bấm nút "Hidden"');
  const r = await scanLabels(s, t, 'a.feature');
  assert.deepEqual(r.placeholders.map((g) => [g.label, g.value, g.lines]), [['ô "Customer"', '<QC điền khách>', [3, 4]], ['thêm dòng sản phẩm', '[QC điền sản phẩm]', [5]]]);
  assert.deepEqual(r.counts, { placeholder: 3, data: 1, popup: 2, other: 0, pos: 2 }); // data = "Không có"; popup = Hidden ở A và sau "đóng quầy" ở B
  assert.equal(r.warnings.filter((w) => /giá trị giữ chỗ/.test(w)).length, 2);
  assert.equal(r.warnings.some((w) => /Payment/.test(w)), false);
});

test('sample: dữ liệu mẫu theo ý nghĩa giá trị giữ chỗ, kèm hậu tố để không trùng', () => {
  assert.equal(sample('ô "Mã"', '<QC điền mã loại NCC>', 'K3F9'), 'TEST-K3F9');
  assert.equal(sample('ô "Phân loại nhóm NCC"', '<QC điền tên loại NCC>', 'K3F9'), 'Test loại NCC K3F9');
  assert.equal(sample('ô "Email"', '<QC điền email>', 'K3F9'), 'test.k3f9@example.com');
  assert.match(sample('ô "Điện thoại"', '<QC điền số điện thoại>', 'K3F9'), /^09\d{8}$/);
  assert.equal(sample('ô "Đơn giá"', '<QC điền giá>', 'K3F9'), '100000');
  assert.equal(sample('ô "Tên"', '[QC điền]', 'K3F9'), 'Test Tên K3F9');
});

test('autofill: many2one lấy bản ghi thật trên Odoo, ô chữ dùng dữ liệu mẫu, tên menu/nút để trống, ngày theo định dạng Odoo', async () => {
  const step = (kw, t) => `    ${kw} ${t}\n`;
  const t = 'Kịch bản: A\n' + step('Biết', 'mở menu "Sales > Orders > Quotations"') + step('Khi', 'nhập "Customer" là "<QC điền khách hàng>"') + step('Và', 'nhập "Customer" là "<QC điền khách hàng>"')
    + step('Và', 'nhập "Note" là "<QC điền ghi chú>"') + step('Và', 'nhập "Delivery Date" là "<QC điền ngày>"') + step('Và', 'thêm dòng sản phẩm "[QC điền sản phẩm]" số lượng "<QC điền số lượng>"')
    + step('Và', 'bấm nút "<QC điền nút>"');
  const r = await autofill(s, t, 36 ** 3 * 20 + 15); // hậu tố cố định "K00F"
  assert.match(r.groups[2].value, /^\d\d\/\d\d\/\d{4}$/); // Odoo giả lập không có res.lang nên dùng MM/DD/YYYY
  r.groups[2].value = 'ngày';
  assert.deepEqual(r.groups.map((g) => [g.value, g.from]), [['Công ty An Phát', 'odoo'], ['Test ghi chú K00F', 'sample'], ['ngày', 'sample'], ['Máy in laser A4', 'odoo'], ['', null]]); // dòng có 2 giá trị giữ chỗ chỉ gom theo giá trị đầu, số lượng hiện ở lần kiểm tra sau
});

test('autofill: khách hàng bỏ qua tài khoản đăng nhập, kèm vài lựa chọn khác; không còn ai thì lấy như cũ', async () => {
  const prev = globalThis.fetch, seen = []; let onlyUsers = false;
  globalThis.fetch = async (url, opts) => {
    const path = new URL(url).pathname, params = opts?.body && JSON.parse(opts.body).params;
    if (path === '/web/dataset/call_kw/res.partner/search_read') {
      seen.push(params.kwargs.domain);
      return { headers: prev.headers, json: async () => ({ result: onlyUsers ? [] : [{ display_name: 'Công ty An Phát' }, { display_name: 'Công ty Bình Minh' }] }) };
    }
    if (path === '/web/dataset/call_kw/res.partner/name_search') return { headers: prev.headers, json: async () => ({ result: [[1, 'Administrator']] }) };
    return prev(url, opts);
  };
  const t = 'Kịch bản: A\n    Biết mở menu "Sales > Orders > Quotations"\n    Khi nhập "Customer" là "<QC điền khách>"\n';
  try {
    const a = await autofill({ ...s, odooUrl: 'partner1.test' }, t);
    assert.deepEqual([a.groups[0].value, a.groups[0].options], ['Công ty An Phát', ['Công ty Bình Minh']]);
    assert.deepEqual(seen[0], [['user_ids', '=', false]]); // chỉ liên hệ không gắn với tài khoản đăng nhập
    onlyUsers = true; // lần 2: không có liên hệ nào ngoài tài khoản → lấy như cũ
    assert.equal((await autofill({ ...s, odooUrl: 'partner2.test' }, t)).groups[0].value, 'Administrator');
  } finally { globalThis.fetch = prev; }
});

test('cảnh báo sản phẩm chưa có khi thêm dòng sản phẩm', async () => {
  const step = (p) => `Biết mở menu "Sales > Orders > Quotations"\n    Và thêm dòng sản phẩm "${p}" số lượng "1"`;
  assert.deepEqual(await labelWarnings(s, step('Máy in laser A4'), 'a.feature'), []);
  const [w] = await labelWarnings(s, step('Bàn ủi'), 'a.feature');
  assert.match(w, /a\.feature \(2\): Odoo chưa có sản phẩm "Bàn ủi"/);
});

test('menu mở bằng server action (không có form) vẫn được báo là có trên Odoo', async () => {
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, opts) => (new URL(url).pathname === '/web/action/load' ? { headers: prev.headers, json: async () => ({ result: { type: 'ir.actions.server' } }) } : prev(url, opts));
  try {
    assert.match(await labelHint({ ...s, odooUrl: 'srv.test' }, 'Biết mở menu "Sales > Orders > Quotations"'), /có trên Odoo \(máy không đọc được/);
    assert.match(await labelHint(s, 'Biết mở menu "Sales > Nope"'), /không có trên Odoo/);
  } finally { globalThis.fetch = prev; }
});

test('Odoo trả trang HTML (502) thì báo lỗi dễ hiểu, không lộ lỗi parse JSON', async () => {
  const prev = globalThis.fetch;
  globalThis.fetch = async () => ({ status: 502, headers: new Map(), json: async () => { throw new SyntaxError('Unexpected token <'); } });
  try {
    const [w] = await labelWarnings({ ...s, odooUrl: 'down.test' }, 'Khi mở menu "Sales > Orders > Quotations"');
    assert.match(w, /^Không kiểm tra được nhãn với Odoo: Odoo đang không phản hồi \(HTTP 502\)/);
  } finally { globalThis.fetch = prev; }
});

test('nhiều Set-Cookie (proxy/Cloudflare): cookie gửi ở request sau chứa session_id', async () => {
  const prev = globalThis.fetch;
  let sentCookie = null;
  globalThis.fetch = async (url, opts) => {
    const path = new URL(url).pathname;
    if (path === '/web/session/authenticate') {
      return {
        headers: new Headers([
          ['set-cookie', '__cf_bm=x; path=/'],
          ['set-cookie', 'session_id=abc; path=/'],
        ]),
        json: async () => ({ result: { uid: 2, user_context: { lang: 'en_US' } } }),
      };
    }
    sentCookie = opts?.headers?.cookie;
    return {
      headers: new Headers(),
      json: async () => ({ root: { children: [] } }),
    };
  };
  try {
    await menuPaths({ odooUrl: 'multi-cookie.test', odooDb: 'db', odooUser: 'u', odooPassword: 'p' });
    assert.match(sentCookie, /session_id=abc/);
    assert.equal(sentCookie, '__cf_bm=x; session_id=abc');
  } finally {
    globalThis.fetch = prev;
  }
});

test('không có Set-Cookie trong phản hồi đăng nhập: không văng TypeError', async () => {
  const prev = globalThis.fetch;
  let sentCookie = null;
  globalThis.fetch = async (url, opts) => {
    const path = new URL(url).pathname;
    if (path === '/web/session/authenticate') {
      return {
        headers: new Headers(),
        json: async () => ({ result: { uid: 2, user_context: { lang: 'en_US' } } }),
      };
    }
    sentCookie = opts?.headers?.cookie;
    return {
      headers: new Headers(),
      json: async () => ({ root: { children: [] } }),
    };
  };
  try {
    await menuPaths({ odooUrl: 'no-cookie.test', odooDb: 'db', odooUser: 'u', odooPassword: 'p' });
    assert.equal(sentCookie, '');
  } finally {
    globalThis.fetch = prev;
  }
});

test('Odoo trả chuyển hướng 3xx: báo lỗi tiếng Việt kèm origin đích, không đọc body', async () => {
  const prev = globalThis.fetch;
  let bodyRead = false;
  globalThis.fetch = async () => ({
    status: 307,
    headers: new Headers([['location', 'https://odoo-new.corp:8069/web/session/authenticate?db=foo']]),
    json: async () => { bodyRead = true; throw new Error('Không được đọc body'); },
  });
  try {
    await assert.rejects(
      () => client({ odooUrl: 'redir.test', odooDb: 'db', odooUser: 'u', odooPassword: 'p' }).req('/web/action/load'),
      (err) => {
        assert.match(err.message, /Địa chỉ Odoo chuyển hướng sang nơi khác \(HTTP 307\)/);
        assert.match(err.message, /ví dụ https:\/\/odoo-new\.corp:8069\)/);
        assert.equal(bodyRead, false);
        return true;
      }
    );
  } finally {
    globalThis.fetch = prev;
  }
});

test('Odoo trả opaqueredirect hoặc không có location: báo HTTP 30x và ví dụ https://…', async () => {
  const prev = globalThis.fetch;
  globalThis.fetch = async () => ({
    status: 0,
    type: 'opaqueredirect',
    headers: new Headers(),
    json: async () => { throw new Error('Không được đọc body'); },
  });
  try {
    await assert.rejects(
      () => client({ odooUrl: 'opaque.test', odooDb: 'db', odooUser: 'u', odooPassword: 'p' }).req('/web/action/load'),
      (err) => {
        assert.match(err.message, /Địa chỉ Odoo chuyển hướng sang nơi khác \(HTTP 30x\)/);
        assert.match(err.message, /ví dụ https:\/\/…\)/);
        return true;
      }
    );
  } finally {
    globalThis.fetch = prev;
  }
});
