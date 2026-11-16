// Tạo dữ liệu mẫu mà templates/ cần (khách, nhà cung cấp, sản phẩm, cửa hàng POS) trên Odoo trống.
// Dùng: node scripts/matrix/seed.mjs <url> <db> [user] [password]   (chạy lại được, có rồi thì bỏ qua)
import { readFileSync } from 'node:fs';
const [url, db, user = 'admin', password = 'admin'] = process.argv.slice(2);
const manifest = JSON.parse(readFileSync(new URL('../../templates/manifest.json', import.meta.url)));
const names = (group) => manifest.data.filter((d) => d.group === group).map((d) => d.demo);

let cookie = '';
async function rpc(path, params) {
  const res = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params }) });
  cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') || cookie;
  const body = await res.json();
  if (body.error) throw new Error(`${path}: ${body.error.data?.message || body.error.message}`);
  return body.result;
}
const call = (model, method, args, kwargs = {}) => rpc('/web/dataset/call_kw', { model, method, args, kwargs });
const find = async (model, domain) => (await call(model, 'search', [domain], { limit: 1 }))[0];
const ensure = async (model, domain, vals) => (await find(model, domain)) ?? call(model, 'create', [vals]);

await rpc('/web/session/authenticate', { db, login: user, password });
const { server_version_info: [major] } = await rpc('/web/webclient/version_info', {});

// Odoo 18+ hiện gợi ý "tour" đè lên menu và chặn click của test: tắt cho tài khoản chạy test (người dùng thật cũng nên tắt: Preferences > Onboarding hints)
if (major >= 18) await call('res.users', 'write', [await call('res.users', 'search', [[['login', '=', user]]]), { tour_enabled: false }]);

for (const name of names('Khách hàng')) await ensure('res.partner', [['name', '=', name]], { name, is_company: true });
for (const name of names('Nhà cung cấp')) await ensure('res.partner', [['name', '=', name]], { name, is_company: true });

const goods = names('Sản phẩm').filter((n) => !n.startsWith('Dịch vụ'));  // gồm cả hàng tồn kho và thành phẩm
const services = names('Sản phẩm').filter((n) => n.startsWith('Dịch vụ'));
// Hai sản phẩm cho mẫu tồn kho / định mức: "Hàng tồn kho Demo" theo dõi tồn kho (Odoo 17: loại lưu kho, 18+: Track Inventory), "Thành phẩm lắp ráp Demo" có BoM 3 nguyên liệu cho 1 thành phẩm
const tracked = goods.find((n) => n.startsWith('Hàng tồn kho'));
const assembled = goods.find((n) => n.startsWith('Thành phẩm'));
// Hàng hóa "consu" (không theo dõi tồn) như môi trường mẫu: phiếu giao luôn ở trạng thái Ready dù kho trống
const base = { sale_ok: true, purchase_ok: true, available_in_pos: true, list_price: 100000 };
const storable = major >= 18 ? { type: 'consu', is_storable: true } : { detailed_type: 'product' };
for (const name of goods) await ensure('product.template', [['name', '=', name]], { ...base, ...(name === tracked ? storable : { type: 'consu' }), name });
for (const name of services) await ensure('product.template', [['name', '=', name]], { ...base, type: 'service', name });

const tmpl = (name) => find('product.template', [['name', '=', name]]);
if (tracked && assembled && !(await find('mrp.bom', [['product_tmpl_id', '=', await tmpl(assembled)]]))) {
  const component = await find('product.product', [['name', '=', tracked]]);
  await call('mrp.bom', 'create', [{ product_tmpl_id: await tmpl(assembled), product_qty: 1, bom_line_ids: [[0, 0, { product_id: component, product_qty: 3 }]] }]);
}

// Cửa hàng POS: mẫu dùng "Cửa Hàng POS" (tên lấy từ manifest) với phương thức "Cash" và "Card". Odoo 17 chỉ có sẵn Cash/Bank và mỗi Cash chỉ gắn được 1 cửa hàng, nên tạo phương thức riêng cho cửa hàng này
const [shop] = names('Cửa hàng POS');
const pos = await ensure('pos.config', [['name', '=', shop]], { name: shop });
const have = await call('pos.payment.method', 'search_read', [[['config_ids', 'in', [pos]]]], { fields: ['name'] });
for (const [name, type] of [['Cash', 'cash'], ['Card', 'bank']]) {
  if (have.some((m) => m.name === name)) continue;
  // Odoo 18: type suy ra từ sổ nhật ký (không có thì thành "pay_later" và POS Enterprise báo lỗi total_due khi thanh toán); mỗi sổ Cash chỉ gắn được 1 phương thức nên lấy sổ chưa dùng hoặc tạo mới
  let journal;
  if (major === 18) {
    const [{ company_id: [company] }] = await call('pos.config', 'read', [[pos], ['company_id']]); // DB nhiều công ty: sổ phải cùng công ty với cửa hàng
    const used = (await call('pos.payment.method', 'search_read', [[['journal_id', '!=', false]]], { fields: ['journal_id'] })).map((m) => m.journal_id[0]);
    journal = type === 'cash' ? await find('account.journal', [['type', '=', 'cash'], ['company_id', '=', company], ['id', 'not in', used]]) : await find('account.journal', [['type', '=', type], ['company_id', '=', company]]);
    journal ??= await call('account.journal', 'create', [{ name: `${name} POS`, type, company_id: company, code: type === 'cash' ? 'CSHP' : 'CRDP' }]);
  }
  const id = await call('pos.payment.method', 'create', [{ name, type, ...(journal && { journal_id: journal }) }]);
  await call('pos.config', 'write', [[pos], { payment_method_ids: [[4, id]] }]);
}

console.log(`seed Odoo ${major} OK (pos.config ${pos})`);
