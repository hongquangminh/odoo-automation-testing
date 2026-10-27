// npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Invalid, openStore } from './projects.mjs';
import { dueSlot, runMessage, sendNotify } from './schedule.mjs';

const vn = (iso) => Date.parse(iso + '+07:00'); // 2026-10-27 là thứ Ba (getUTCDay = 2)
const sch = (o = {}) => ({ enabled: true, time: '02:00', days: [0, 1, 2, 3, 4, 5, 6], ...o });

test('đến hạn đúng giờ VN, mỗi ngày 1 lần', () => {
  assert.equal(dueSlot(sch(), vn('2026-10-27T01:59:00')), null);
  assert.deepEqual(dueSlot(sch(), vn('2026-10-27T02:00:00')), { key: '2026-10-27', expired: false });
  assert.equal(dueSlot(sch({ lastKey: '2026-10-27' }), vn('2026-10-27T02:05:00')), null);
  assert.equal(dueSlot(sch({ lastKey: '2026-10-26' }), vn('2026-10-27T02:05:00')).key, '2026-10-27');
});

test('quá hạn 3 giờ thì expired; tắt hoặc sai thứ thì không chạy', () => {
  assert.equal(dueSlot(sch(), vn('2026-10-27T05:00:00')).expired, false);
  assert.equal(dueSlot(sch(), vn('2026-10-27T05:01:00')).expired, true);
  assert.equal(dueSlot(sch({ enabled: false }), vn('2026-10-27T02:00:00')), null);
  assert.equal(dueSlot(sch({ days: [1] }), vn('2026-10-27T02:00:00')), null); // thứ Ba, lịch chỉ thứ Hai
  assert.equal(dueSlot(sch({ days: [2] }), vn('2026-10-27T02:00:00')).key, '2026-10-27');
});

test('00:30 giờ VN vẫn tính đúng ngày VN (đã sang ngày mới theo UTC lùi 7 giờ)', () => {
  assert.equal(dueSlot(sch({ time: '00:30' }), vn('2026-10-27T00:30:00')).key, '2026-10-27');
});

const ctx = { project: { name: 'KH A' }, schedule: { name: 'Đêm' }, baseUrl: 'https://qc.vn' };
test('tin kết quả: đạt, lỗi (liệt kê kịch bản), không chạy được', () => {
  const ok = { id: '20261027-020000', status: 'passed', envName: 'UAT', stats: { passed: 2, failed: 0, flaky: 0 }, tests: [{ status: 'passed' }, { status: 'passed' }] };
  assert.equal(runMessage(ok, ctx), '✅ Đêm · KH A · UAT\nĐạt 2/2, lỗi 0\nBáo cáo: https://qc.vn/runs/20261027-020000/report/index.html');
  const bad = { ...ok, status: 'failed', stats: { passed: 1, failed: 1, flaky: 0 }, tests: [{ status: 'passed' }, { status: 'failed', title: 'Tạo đơn', error: 'Không thấy nút' }] };
  assert.match(runMessage(bad, ctx), /^❌ .*\nĐạt 1\/2, lỗi 1\n• Tạo đơn: Không thấy nút\n/);
  assert.equal(runMessage({ status: 'failed', envName: 'UAT', note: 'Chưa đủ thông tin' }, { ...ctx, baseUrl: '' }), '❌ Đêm · KH A · UAT\nChưa đủ thông tin');
  const login = { ...ok, status: 'failed', stats: { passed: 0, failed: 0, skipped: 2, flaky: 0, loginFailed: true } };
  assert.match(runMessage(login, ctx), /Không đăng nhập được Odoo .*, 2 kịch bản không chạy/);
  const many = { ...bad, tests: Array.from({ length: 30 }, (_, i) => ({ status: 'failed', title: 'T'.repeat(200), error: 'E'.repeat(500) + i })), stats: { passed: 0, failed: 30, flaky: 0 } };
  assert.ok(runMessage(many, ctx).length <= 1900);
});

test('lưu lịch và nơi nhận: kiểm tra dữ liệu, mã hoá token', () => {
  const store = openStore({ root: mkdtempSync(join(tmpdir(), 'qc-')), qcUser: 'qc' });
  const pid = store.createProject('P');
  store.saveEnv(pid, { name: 'UAT', url: 'https://o.vn', user: 'qc', password: 'x1' });
  const envId = store.project(pid).envs[0].id;
  const ok = { name: 'Đêm', envId, time: '02:00', days: [1, 2] };
  assert.throws(() => store.saveSchedule(pid, { ...ok, time: '25:00' }), Invalid);
  assert.throws(() => store.saveSchedule(pid, { ...ok, days: [] }), Invalid);
  assert.throws(() => store.saveSchedule(pid, { ...ok, envId: 'nope' }), Invalid);
  store.saveSchedule(pid, ok);
  const [s] = store.project(pid).schedules;
  store.markSchedule(pid, s.id, { lastKey: '2026-10-27' });
  store.saveSchedule(pid, { ...ok, id: s.id, name: 'Đêm 2', days: [1, 2] }); // sửa tên, giữ giờ → giữ lastKey
  assert.deepEqual([store.project(pid).schedules[0].name, store.project(pid).schedules[0].lastKey], ['Đêm 2', '2026-10-27']);
  store.saveSchedule(pid, { ...ok, id: s.id, time: '03:00' }); // đổi giờ → cho chạy lại
  assert.equal(store.project(pid).schedules[0].lastKey, undefined);
  store.deleteEnv(pid, envId);
  assert.equal(store.project(pid).schedules.length, 0, 'xoá môi trường thì xoá lịch của nó');

  const secret = 'tg' + Math.random().toString(36).slice(2);
  store.saveNotify(pid, { telegramToken: secret, telegramChat: '-100', webhookUrl: 'https://hook.vn/x', baseUrl: 'https://qc.vn/' });
  assert.doesNotMatch(JSON.stringify(store.project(pid).notify), new RegExp(secret));
  assert.deepEqual(store.notifyConf(store.project(pid)), { telegramChat: '-100', telegramToken: secret, webhookUrl: 'https://hook.vn/x', baseUrl: 'https://qc.vn' });
  store.saveNotify(pid, { telegramChat: '-100', baseUrl: '' }); // để trống = giữ token và webhook cũ
  assert.equal(store.notifyConf(store.project(pid)).telegramToken, secret);
  assert.throws(() => store.saveNotify(pid, { webhookUrl: 'http://x' }), Invalid);
  store.saveNotify(pid, { telegramChat: '', clearWebhook: true });
  assert.deepEqual(store.notifyConf(store.project(pid)), { telegramChat: '', telegramToken: '', webhookUrl: '', baseUrl: '' });
});

test('gửi webhook; lỗi HTTP báo lại, không ném', async () => {
  let got;
  const srv = createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)).on('end', () => { got = JSON.parse(b); res.writeHead(req.url === '/bad' ? 500 : 200).end('no'); }); });
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  // webhook thật phải https; test gọi thẳng sendNotify nên dùng http nội bộ
  const [okR] = await sendNotify({ webhookUrl: base + '/ok' }, 'xin chào');
  assert.deepEqual([okR.ok, got], [true, { text: 'xin chào', content: 'xin chào' }]);
  const [badR] = await sendNotify({ webhookUrl: base + '/bad' }, 'x');
  assert.deepEqual([badR.ok, badR.message], [false, 'HTTP 500 no']);
  assert.deepEqual(await sendNotify({}, 'x'), []);
  srv.close();
});
