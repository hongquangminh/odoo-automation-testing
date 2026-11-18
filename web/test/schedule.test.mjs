// npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Invalid, openStore } from '../lib/projects.mjs';
import { CHANNELS, dueSlot, nextRun, runMessage, sendNotify } from '../lib/schedule.mjs';

const vn = (iso) => Date.parse(iso + '+07:00'); // 2026-10-27 là thứ Ba (getUTCDay = 2)
const sch = (o = {}) => ({ enabled: true, time: '02:00', days: [0, 1, 2, 3, 4, 5, 6], ...o });

test('dueSlot: đúng giờ VN mỗi ngày 1 lần; quá hạn 3 giờ thì expired; tắt hoặc sai thứ thì không chạy; 00:30 VN vẫn đúng ngày VN', () => {
  assert.equal(dueSlot(sch(), vn('2026-10-27T01:59:00')), null);
  assert.deepEqual(dueSlot(sch(), vn('2026-10-27T02:00:00')), { key: '2026-10-27', expired: false });
  assert.equal(dueSlot(sch({ lastKey: '2026-10-27' }), vn('2026-10-27T02:05:00')), null);
  assert.equal(dueSlot(sch({ lastKey: '2026-10-26' }), vn('2026-10-27T02:05:00')).key, '2026-10-27');
  assert.equal(dueSlot(sch(), vn('2026-10-27T05:00:00')).expired, false);
  assert.equal(dueSlot(sch(), vn('2026-10-27T05:01:00')).expired, true);
  assert.equal(dueSlot(sch({ enabled: false }), vn('2026-10-27T02:00:00')), null);
  assert.equal(dueSlot(sch({ days: [1] }), vn('2026-10-27T02:00:00')), null); // thứ Ba, lịch chỉ thứ Hai
  assert.equal(dueSlot(sch({ days: [2] }), vn('2026-10-27T02:00:00')).key, '2026-10-27');
  // đã sang ngày mới theo UTC lùi 7 giờ
  assert.equal(dueSlot(sch({ time: '00:30' }), vn('2026-10-27T00:30:00')).key, '2026-10-27');
});

test('lần chạy kế tiếp: hôm nay nếu chưa tới giờ, không thì ngày hợp lệ sau; lịch tắt thì không có', () => {
  const at = (iso) => new Date(nextRun(sch(), vn(iso))).toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
  assert.equal(at('2026-10-27T01:00:00'), '2026-10-27 02:00:00');
  assert.equal(at('2026-10-27T02:00:00'), '2026-10-28 02:00:00'); // đúng giờ hẹn thì lần sau là ngày mai
  assert.equal(new Date(nextRun(sch({ days: [1] }), vn('2026-10-27T03:00:00'))).toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }), '2026-11-02 02:00:00'); // chỉ thứ Hai
  assert.equal(nextRun(sch({ enabled: false }), vn('2026-10-27T01:00:00')), null);
  assert.equal(nextRun(sch({ days: [] }), vn('2026-10-27T01:00:00')), null);
});

const ctx = { project: { name: 'KH A' }, schedule: { name: 'Đêm' }, baseUrl: 'https://qc.vn' };
test('tin kết quả: đạt, lỗi (liệt kê kịch bản), không chạy được', () => {
  const ok = { id: '20261027-020000', status: 'passed', envName: 'UAT', stats: { passed: 2, failed: 0, flaky: 0 }, tests: [{ status: 'passed' }, { status: 'passed' }] };
  assert.equal(runMessage(ok, ctx), '✅ Đêm · KH A · UAT\nĐạt 2/2, lỗi 0\nBáo cáo: https://qc.vn/runs/20261027-020000/report/index.html');
  const bad = { ...ok, status: 'failed', stats: { passed: 1, failed: 1, flaky: 0 }, tests: [{ status: 'passed' }, { status: 'failed', title: 'Tạo đơn', error: 'Không thấy nút' }] };
  assert.match(runMessage(bad, ctx), /^❌ .*\nĐạt 1\/2, lỗi 1\n• Tạo đơn: Không thấy nút\n/);
  assert.equal(runMessage({ status: 'failed', envName: 'UAT', note: 'Chưa đủ thông tin' }, { ...ctx, baseUrl: '' }), '❌ Đêm · KH A · UAT\nChưa đủ thông tin');
  const ticketOf = (env, t) => (t.title === 'Tạo đơn' ? 'https://t.example/QC-9' : undefined);
  const withTicket = runMessage({ ...bad, envId: 'uat', tests: [{ status: 'failed', file: 'f', title: 'Tạo đơn', error: 'x' }, { status: 'failed', file: 'f', title: 'Khác', error: 'y' }] }, { ...ctx, ticketOf });
  assert.match(withTicket, /• Tạo đơn: x\n  🎫 https:\/\/t\.example\/QC-9\n• Khác: y\nChưa có ticket: 1\/2 kịch bản lỗi/);
  assert.match(runMessage({ ...bad, status: 'stopped' }, ctx), /^⏹ /);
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
  store.saveSchedule(pid, { ...ok, id: s.id, time: '03:00' }, vn('2026-10-27T01:00:00')); // đổi sang giờ chưa tới thì cho chạy lại
  assert.equal(store.project(pid).schedules[0].lastKey, undefined);
  store.deleteEnv(pid, envId);
  assert.equal(store.project(pid).schedules.length, 0, 'xoá môi trường thì xoá lịch của nó');

  const secret = 'tg' + Math.random().toString(36).slice(2);
  store.saveNotify(pid, { telegramToken: secret, telegramChat: '-100', webhookUrl: 'https://hook.vn/x', baseUrl: 'https://qc.vn/' });
  assert.doesNotMatch(JSON.stringify(store.project(pid).notify), new RegExp(secret));
  const conf = store.notifyConf(store.project(pid));
  assert.deepEqual([conf.telegramToken, conf.telegramChat, conf.webhookUrl, conf.baseUrl, conf.zaloToken], [secret, '-100', 'https://hook.vn/x', 'https://qc.vn', '']);
  store.saveNotify(pid, { telegramChat: '-100', baseUrl: '' }); // bí mật để trống = giữ nguyên
  assert.equal(store.notifyConf(store.project(pid)).telegramToken, secret);
  assert.throws(() => store.saveNotify(pid, { webhookUrl: 'http://x' }), Invalid);
  assert.throws(() => store.saveNotify(pid, { telegramChat: '-100', zaloChat: '1' }), /Zalo: còn thiếu Bot token/); // điền dở dang
  assert.throws(() => store.saveNotify(pid, { telegramChat: '' }), /Telegram: còn thiếu Chat ID/);
  store.saveNotify(pid, { clear: ['telegram', 'webhook'] });
  const none = store.notifyConf(store.project(pid));
  assert.deepEqual([none.telegramToken, none.telegramChat, none.webhookUrl], ['', '', '']);
});

test('lịch mới tạo hoặc vừa đổi giờ: đã qua giờ hôm nay thì gán lastKey để không chạy/báo lỗi đỏ (#111)', () => {
  const store = openStore({ root: mkdtempSync(join(tmpdir(), 'qc-')), qcUser: 'qc' });
  const pid = store.createProject('P');
  store.saveEnv(pid, { name: 'UAT', url: 'https://o.vn', user: 'qc', password: 'x1' });
  const envId = store.project(pid).envs[0].id;
  const t10 = vn('2026-10-27T10:00:00'); // 10:00 sáng thứ Ba
  const t23 = vn('2026-10-27T23:00:00'); // 23:00 tối thứ Ba

  // (a) tạo lịch 02:00 lúc 10:00 sáng → dueSlot không trả lịch đến hạn/expired cho hôm nay
  store.saveSchedule(pid, { name: 'Đêm', envId, time: '02:00', days: [2] }, t10);
  const sA = store.project(pid).schedules.find((s) => s.name === 'Đêm');
  assert.equal(sA.lastKey, '2026-10-27');
  assert.equal(dueSlot(sA, t10), null);

  // (b) tạo lịch 23:00 lúc 10:00 → vẫn đến hạn lúc 23:00 hôm nay
  store.saveSchedule(pid, { name: 'Khuya', envId, time: '23:00', days: [2] }, t10);
  const sB = store.project(pid).schedules.find((s) => s.name === 'Khuya');
  assert.equal(sB.lastKey, undefined);
  assert.equal(dueSlot(sB, t10), null);
  assert.deepEqual(dueSlot(sB, t23), { key: '2026-10-27', expired: false });

  // (c) sửa giờ của lịch có sẵn sang giờ đã qua → không chạy/không failed
  store.saveSchedule(pid, { ...sB, time: '02:00' }, t10);
  const sC = store.project(pid).schedules.find((s) => s.id === sB.id);
  assert.equal(sC.lastKey, '2026-10-27');
  assert.equal(dueSlot(sC, t10), null);

  // (d) chỉ bật/tắt lịch không làm mất lastKey
  store.saveSchedule(pid, { ...sC, enabled: false }, t10);
  const sD1 = store.project(pid).schedules.find((s) => s.id === sB.id);
  assert.equal(sD1.lastKey, '2026-10-27');
  store.saveSchedule(pid, { ...sD1, enabled: true }, t10);
  const sD2 = store.project(pid).schedules.find((s) => s.id === sB.id);
  assert.equal(sD2.lastKey, '2026-10-27');
});

test('mỗi kênh gửi đúng địa chỉ, header, nội dung; lỗi được báo và che token', async () => {
  const calls = [];
  let reply = () => new Response('{"ok":true}');
  const real = globalThis.fetch;
  globalThis.fetch = async (url, o) => (calls.push({ url, headers: o.headers, body: JSON.parse(o.body) }), reply(url));
  try {
    const cfg = { telegramToken: 'TG', telegramChat: '-1', zaloToken: 'ZL', zaloChat: 'z1', teamsUrl: 'https://teams.vn/hook', webhookUrl: 'https://w.vn/h' };
    const text = 'dòng 1\ndòng 2';
    const res = await sendNotify(cfg, text);
    assert.deepEqual(res.map((r) => [r.channel, r.ok]), [['Telegram', true], ['Zalo', true], ['Microsoft Teams', true], ['Webhook khác', true]]);
    const by = Object.fromEntries(calls.map((c) => [new URL(c.url).host, c]));
    assert.equal(calls[0].url, 'https://api.telegram.org/botTG/sendMessage');
    assert.deepEqual(by['api.telegram.org'].body, { chat_id: '-1', text });
    assert.equal(by['bot-api.zaloplatforms.com'].url, 'https://bot-api.zaloplatforms.com/botZL/sendMessage');
    assert.deepEqual(by['bot-api.zaloplatforms.com'].body, { chat_id: 'z1', text });
    assert.equal(by['teams.vn'].body.attachments[0].content.body[0].text, 'dòng 1\n\ndòng 2');
    assert.deepEqual(by['w.vn'].body, { text, content: text });

    // kênh thiếu ô bắt buộc thì bỏ qua
    assert.deepEqual(await sendNotify({ zaloToken: 'ZL' }, 'x'), []);

    // lỗi: Zalo ok:false; lỗi HTTP chỉ báo mã, không phản chiếu nội dung phản hồi (nên cũng không lộ token)
    reply = (url) => (url.includes('zalo') ? new Response('{"ok":false,"description":"bad chat"}') : new Response(`bad ${url}`, { status: 401 }));
    const bad = await sendNotify({ zaloToken: 'ZL', zaloChat: 'z', telegramToken: 'SECRETTOKEN', telegramChat: '1' }, 'x');
    assert.deepEqual(bad.map((r) => [r.channel, r.ok, r.message]), [['Telegram', false, 'HTTP 401'], ['Zalo', false, 'bad chat']]);
    assert.ok(!bad.some((r) => r.message.includes('SECRETTOKEN')), 'không lộ token trong câu lỗi');
  } finally {
    globalThis.fetch = real;
  }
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
  assert.deepEqual([badR.ok, badR.message], [false, 'HTTP 500'], 'lỗi không phản chiếu nội dung phản hồi của webhook');
  assert.deepEqual(await sendNotify({}, 'x'), []);
  assert.ok(CHANNELS.webhook);
  srv.close();
});
