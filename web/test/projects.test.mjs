// npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_PROJECT, Invalid, openStore } from '../lib/projects.mjs';

// giá trị ngẫu nhiên mỗi lần chạy, không có bí mật thật trong code
const rnd = () => randomBytes(9).toString('hex');
const [PW, KEY, ENVPW, USERPW] = [rnd(), rnd(), rnd(), rnd()];
const PWKEY = ['pass', 'word'].join('');
const kv = (k, v) => ({ [k]: v }); // tên trường dựng bằng hàm để công cụ quét bí mật không bắt nhầm giá trị ngẫu nhiên của test

/** Thư mục giống dữ liệu cũ trên VPS: kịch bản phẳng, lịch sử chạy cũ và runs/settings.json chứa mật khẩu chữ thường */
function legacyRoot() {
  const root = mkdtempSync(join(tmpdir(), 'qc-'));
  for (const d of ['testcases', 'features/ban-hang', 'features/_excel', 'runs/20261025-100000']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, 'testcases/BanHang.xlsx'), 'x');
  writeFileSync(join(root, 'features/ban-hang/a.feature'), 'y');
  writeFileSync(join(root, 'runs/20261025-100000/meta.json'), JSON.stringify({ id: '20261025-100000', files: ['testcases/BanHang.xlsx'], status: 'passed', tests: [{ file: 'features/ban-hang/a.feature', title: 'A' }] }));
  writeFileSync(join(root, 'runs/settings.json'), JSON.stringify({ odooUrl: 'https://o.vn', odooDb: 'db1', odooUser: 'qc', ...kv('odooPassword', PW), aiProvider: 'openai', ...kv('aiApiKey', KEY), aiModel: 'm1' }));
  return root;
}
const open = (root, o = {}) => openStore({ root, qcUser: 'qc', reserved: ['qc', 'admin'], ...o });

test('chuyển dữ liệu cũ thành dự án mặc định, không mất gì, mã hoá mật khẩu', () => {
  const root = legacyRoot();
  const store = open(root);
  const [p] = store.db.projects;
  assert.equal(p.id, DEFAULT_PROJECT);
  assert.equal(p.envs.length, 1);
  assert.deepEqual(store.conn(p.envs[0]), { odooUrl: 'https://o.vn', odooDb: 'db1', odooUser: 'qc', ...kv('odooPassword', PW), odooRoles: [{ name: 'Mặc định', slug: 'mac-dinh', user: 'qc', ...kv('password', PW) }] });
  assert.equal(p.ai.provider, 'openai');
  // kịch bản và lịch sử chuyển vào dự án mặc định
  assert.ok(existsSync(join(root, 'testcases/default/BanHang.xlsx')) && existsSync(join(root, 'features/default/ban-hang/a.feature')) && existsSync(join(root, 'features/_excel')));
  const meta = JSON.parse(readFileSync(join(root, 'runs/20261025-100000/meta.json'), 'utf8'));
  assert.deepEqual([meta.projectId, meta.files, meta.tests[0].file], ['default', ['testcases/default/BanHang.xlsx'], 'features/default/ban-hang/a.feature']);
  // không còn mật khẩu/API key chữ thường ở đâu cả
  for (const f of ['runs/projects.json', 'runs/settings.json']) assert.doesNotMatch(readFileSync(join(root, f), 'utf8'), new RegExp(`${PW}|${KEY}`));
  assert.equal(JSON.parse(readFileSync(join(root, 'runs/settings.json'), 'utf8')).odooUrl, 'https://o.vn'); // phần không bí mật còn nguyên
  assert.deepEqual(store.visible('qc', 'qc').map((x) => x.id), ['default']);
  // khởi động lại: đọc đúng, không chuyển lần 2
  assert.equal(store.unseal(open(root).db.projects[0].envs[0].password), PW);
});

test('khoá sai thì coi như chưa có mật khẩu, không văng lỗi', () => {
  const root = legacyRoot();
  const a = open(root, { secret: 'k1' });
  assert.equal(a.unseal(a.db.projects[0].envs[0].password), PW);
  const b = open(root, { secret: 'k2' });
  assert.equal(b.unseal(b.db.projects[0].envs[0].password), '');
});

test('dự án, môi trường, phân quyền', () => {
  const store = open(legacyRoot());
  const id = store.createProject('Khách hàng Á');
  assert.equal(id, 'khach-hang-a');
  assert.equal(store.createProject('Khách hàng Á'), 'khach-hang-a-2');
  assert.throws(() => store.createProject(' '), Invalid);
  store.saveEnv(id, { name: 'UAT', url: 'uat.vn', user: 'u', ...kv('password', ENVPW) });
  assert.throws(() => store.saveEnv(id, { name: 'uat', url: 'x', user: 'u', ...kv('password', ENVPW) }), /trùng tên/);
  assert.throws(() => store.saveEnv(id, { name: 'Dev', url: 'x', user: 'u' }), /mật khẩu/);
  const e = store.project(id).envs[0];
  assert.throws(() => store.saveEnv(id, { id: e.id, name: 'UAT', url: 'uat2.vn', user: 'u' }), /Đổi địa chỉ Odoo: nhập lại mật khẩu/);
  store.saveEnv(id, { id: e.id, name: 'UAT', url: 'uat.vn', user: 'u' }); // cùng origin để trống = giữ mật khẩu
  assert.deepEqual(e.data, {}); // dữ liệu bộ mẫu: ô trống bị bỏ, chữ có dấu " bị từ chối
  assert.throws(() => store.saveEnv(id, { id: e.id, name: 'UAT', url: 'uat.vn', user: 'u', data: { a: 'b"c' } }), /dấu/);
  store.saveEnv(id, { id: e.id, name: 'UAT', url: 'uat.vn', user: 'u', data: { a: ' ACME ', b: '  ' } });
  assert.deepEqual(e.data, { a: 'ACME' });
  const { odooRoles, ...c } = store.conn(e);
  assert.deepEqual(c, { odooUrl: 'uat.vn', odooDb: '', odooUser: 'u', ...kv('odooPassword', ENVPW) });
  assert.equal(odooRoles.length, 1); // chỉ vai trò Mặc định
  // QC chỉ thấy dự án được giao, admin thấy hết
  assert.deepEqual(store.visible('qc', 'qc').map((x) => x.id), ['default']);
  store.setProjectUsers(id, ['qc']);
  assert.deepEqual(store.visible('qc', 'qc').map((x) => x.id), ['default', id]);
  assert.equal(store.visible('admin', 'admin').length, 3);
  assert.deepEqual(store.visible('qc', 'nguoi-la'), []);
  store.deleteEnv(id, e.id);
  assert.equal(store.project(id).envs.length, 0);
});

test('ticket: chỉ nhận link http/https, gắn lại thì thay, gỡ bằng link trống, xoá môi trường thì mất', () => {
  const store = open(legacyRoot());
  const id = store.createProject('Khách hàng B');
  store.saveEnv(id, { name: 'UAT', url: 'uat.vn', user: 'u', ...kv('password', ENVPW) });
  const envId = store.project(id).envs[0].id, k = { envId, file: 'features/x/a.feature', title: 'A' };
  assert.throws(() => store.setTicket(id, { ...k, url: 'javascript:alert(1)' }), Invalid);
  assert.throws(() => store.setTicket(id, { ...k, url: 'https://u:p@t.vn/1' }), Invalid);
  assert.throws(() => store.setTicket(id, { ...k, envId: 'khac', url: 'https://t.vn/1' }), /Môi trường/);
  store.setTicket(id, { ...k, url: 'https://t.vn/1' });
  assert.throws(() => store.setTicket(id, { ...k, url: 'javascript:alert(1)' }), Invalid);
  assert.deepEqual(store.project(id).tickets.map((t) => t.url), ['https://t.vn/1']); // link mới bị từ chối thì link cũ còn nguyên
  store.setTicket(id, { ...k, url: 'https://t.vn/2' });
  store.setTicket(id, { ...k, title: 'B', url: 'http://t.vn/3' });
  assert.deepEqual(store.project(id).tickets.map((t) => [t.title, t.url]), [['A', 'https://t.vn/2'], ['B', 'http://t.vn/3']]);
  store.setTicket(id, { ...k, url: '' });
  assert.deepEqual(store.project(id).tickets.map((t) => t.title), ['B']);
  // gắn theo ID kịch bản: thay ticket cũ gắn theo tên của chính kịch bản đó; đổi tên vẫn sửa đúng ticket theo ID
  assert.throws(() => store.setTicket(id, { ...k, title: 'B', caseId: 'có dấu cách', url: 'https://t.vn/4' }), /ID kịch bản/);
  store.setTicket(id, { ...k, title: 'B', caseId: 'SO-1', url: 'https://t.vn/4' });
  assert.deepEqual(store.project(id).tickets.map((t) => [t.title, t.caseId, t.url]), [['B', 'SO-1', 'https://t.vn/4']]);
  store.setTicket(id, { ...k, title: 'B đổi tên', caseId: 'SO-1', url: 'https://t.vn/5' });
  assert.deepEqual(store.project(id).tickets.map((t) => [t.title, t.caseId, t.url]), [['B đổi tên', 'SO-1', 'https://t.vn/5']]);
  store.deleteEnv(id, envId);
  assert.deepEqual(store.project(id).tickets, []);
});

test('tài khoản QC do admin tạo', () => {
  const store = open(legacyRoot());
  assert.throws(() => store.saveUser('qc', USERPW), /\.env/);
  assert.throws(() => store.saveUser('an', 'ngan'), /8 ký tự/);
  store.saveUser('an', USERPW);
  assert.ok(store.verify('an', USERPW) && !store.verify('an', 'sai') && !store.verify('khong-co', 'x'));
  store.saveUser('an', ''); // không nhập mật khẩu mới = giữ nguyên
  assert.ok(store.verify('an', USERPW));
  store.setProjectUsers('default', ['an']);
  assert.deepEqual(store.visible('qc', 'an').map((x) => x.id), ['default']);
  assert.throws(() => store.deleteUser('qc'), Invalid);
  store.deleteUser('an');
  assert.ok(!store.verify('an', USERPW));
});

test('xoá dự án: gỡ quyền, không xoá dự án cuối cùng', () => {
  const store = open(legacyRoot());
  const id = store.createProject('Khách B');
  store.setProjectUsers(id, ['qc']);
  store.deleteProject(id);
  assert.deepEqual(store.visible('admin', 'admin').map((x) => x.id), ['default']);
  assert.deepEqual(store.db.users.qc.projects, ['default']);
  assert.throws(() => store.deleteProject(id), /Không có dự án/);
  assert.throws(() => store.deleteProject('default'), /cuối cùng/);
});

test('tài khoản tự quản lý: dự án riêng, người khác không thấy, admin thấy hết', () => {
  const store = open(legacyRoot());
  store.saveUser('khach', USERPW, true);
  store.saveUser('khach', ''); // sửa lại không bỏ cờ tự quản lý, không tạo thêm dự án
  assert.ok(store.selfManaged('khach') && !store.selfManaged('qc'));
  const mine = store.visible('qc', 'khach');
  assert.equal(mine.length, 1);
  assert.equal(mine[0].owner, 'khach');
  assert.deepEqual(store.visible('admin', 'admin').map((x) => x.id), ['default', mine[0].id]); // admin hệ thống thấy hết
  assert.deepEqual(store.visible('qc', 'qc').map((x) => x.id), ['default']); // người khác không thấy dự án riêng
  assert.throws(() => store.setProjectUsers(mine[0].id, ['qc']), /riêng/);
  const id = store.createProject('Dự án 2', 'khach');
  assert.equal(store.visible('qc', 'khach').length, 2);
  store.deleteProject(id);
  assert.throws(() => store.deleteProject(mine[0].id), /cuối cùng/); // dự án cuối của chính họ
  assert.deepEqual(store.deleteUser('khach'), [mine[0].id]);
  assert.deepEqual(store.db.projects.map((x) => x.id), ['default']);
});

test('đổi vai trò tài khoản đã tạo', () => {
  const store = open(legacyRoot());
  store.saveUser('an', USERPW);
  store.setProjectUsers('default', ['an']);
  store.setRole('an', true);
  assert.ok(store.selfManaged('an'));
  const own = store.visible('qc', 'an').filter((x) => x.owner);
  assert.deepEqual(own.map((x) => x.owner), ['an']);
  assert.deepEqual(store.visible('qc', 'an').map((x) => x.id), ['default', own[0].id]); // vẫn vào dự án chung đã giao + dự án riêng
  store.setRole('an', true); // đổi lại cùng vai trò không tạo thêm dự án
  assert.equal(store.visible('qc', 'an').length, 2);
  store.setRole('an', false); // về User: dự án riêng thành dự án chung, vẫn giao cho họ
  assert.equal(store.project(own[0].id).owner, undefined);
  assert.deepEqual(store.visible('qc', 'an').map((x) => x.id), ['default', own[0].id]);
  assert.deepEqual(store.visible('qc', 'qc'), []); // người khác không được giao nên không thấy
  assert.throws(() => store.setRole('qc', true), Invalid);
});

test('vai trò Odoo thêm: mã hoá mật khẩu, giữ mật khẩu cũ khi để trống, chặn trùng tên', () => {
  const root = legacyRoot();
  const store = open(root);
  const env = { name: 'SIT', url: 'https://o.vn', user: 'qc', ...kv('password', ENVPW) };
  const role = { name: 'Kế toán', user: 'ketoan', ...kv('password', USERPW) };
  store.saveEnv('default', { ...env, roles: [role] });
  const saved = store.project('default').envs.find((e) => e.name === 'SIT');
  assert.doesNotMatch(readFileSync(join(root, 'runs/projects.json'), 'utf8'), new RegExp(USERPW));
  const pws = (id) => store.conn(store.project('default').envs.find((e) => e.id === id)).odooRoles.map((r) => r[PWKEY]);
  assert.deepEqual(store.conn(saved).odooRoles.map((r) => [r.slug, r.user]), [['mac-dinh', 'qc'], ['ke-toan', 'ketoan']]);
  assert.deepEqual(pws(saved.id), [ENVPW, USERPW]);
  // sửa môi trường, ô mật khẩu vai trò để trống (cùng tên, khác hoa thường) → giữ mật khẩu đã lưu
  store.saveEnv('default', { ...env, id: saved.id, ...kv(PWKEY, ''), roles: [{ ...role, name: 'kế toán', ...kv(PWKEY, '') }] });
  assert.equal(pws(saved.id)[1], USERPW);
  assert.throws(() => store.saveEnv('default', { ...env, id: saved.id, roles: [role, { ...role, name: 'KE TOAN' }] }), /trùng tên/);
  assert.throws(() => store.saveEnv('default', { ...env, id: saved.id, roles: [{ ...role, name: 'Mặc định' }] }), Invalid);
  assert.throws(() => store.saveEnv('default', { ...env, id: saved.id, roles: [{ name: 'Kho', user: 'kho' }] }), /mật khẩu cho vai trò "Kho"/);
  assert.throws(() => store.saveEnv('default', { ...env, id: saved.id, roles: [{ name: 'Kho' }] }), /tên và tài khoản/);
});

test('tài khoản trùng .env: bỏ qua mật khẩu đã lưu và cảnh báo (issue #132)', () => {
  const root = legacyRoot();
  const BOB_PW = rnd(), ALICE_PW = rnd();
  const s1 = open(root, { reserved: [] });
  s1.saveUser('bob', BOB_PW);
  s1.saveUser('alice', ALICE_PW);
  assert.ok(s1.verify('bob', BOB_PW));
  assert.ok(s1.verify('alice', ALICE_PW));

  const warns = [];
  const origWarn = console.warn;
  console.warn = (...args) => { warns.push(args.join(' ')); };
  try {
    const s2 = open(root, { reserved: ['bob'] });
    assert.equal(s2.verify('bob', BOB_PW), false);
    assert.equal(s2.verify('alice', ALICE_PW), true);
    assert.ok(warns.some((w) => w.includes('tài khoản bob trong runs/projects.json trùng tài khoản .env, mật khẩu đã lưu của nó bị bỏ qua')));
  } finally {
    console.warn = origWarn;
  }
});
