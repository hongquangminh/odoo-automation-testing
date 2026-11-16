// npm run test:web — vòng lặp "AI sửa và chạy thử" với bộ chạy và AI giả
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.WEB_PASSWORD ??= 'x';
const { aiFixLoop, fixSummary, askFixes } = await import('../lib/ai-fix.mjs');

const sc = (name, ...steps) => `  Kịch bản: ${name}\n${steps.map((s) => `    * ${s}`).join('\n')}\n`;
const feature = (...blocks) => `Tính năng: Mua hàng\n\n${blocks.join('\n')}`;
const OPEN = 'mở menu "Sales > Orders > Quotations"';
const ORIGINAL = feature(sc('A', OPEN, 'bấm nút "New"', 'kiểm tra thấy chữ "Quotations"'), sc('B', OPEN, 'bấm nút "Nope"', 'kiểm tra thấy chữ "x"'), sc('C', OPEN, 'bấm nút "New"', 'kiểm tra thấy chữ "Quotations"'));
const ALL = ORIGINAL.replaceAll(OPEN, 'mở menu "Sales > Orders"'); // AI sửa cả 3 kịch bản
const pass = (title) => ({ title, status: 'passed' });
const fail = (title, error, step = 'bấm nút "Nope"') => ({ title, status: 'failed', error, raw: error, step });

test('chạy thử chỉ các kịch bản AI đã sửa; lỗi sửa được thì tự sửa và chạy lại đến khi đạt', async () => {
  const start = ORIGINAL.replace('"Nope"', '"New"').replace('bấm nút "New"\n    * kiểm tra thấy chữ "x"', 'bấm nút "New"\n    * kiểm tra thấy chữ "Quotations"'); // AI đã sửa B
  const ran = [];
  let asked = 0;
  const r = await aiFixLoop({
    original: ORIGINAL, start,
    run: async (text, names) => { ran.push(names); return { tests: names.map((n) => (ran.length === 1 ? fail(n, 'Timeout: waiting for getByRole("button", { name: "Save" })', 'lưu') : pass(n))) }; },
    fixer: async (fails, cand) => {
      asked++;
      assert.deepEqual(fails.map((f) => f.name), ['B']);
      assert.match(fails[0].block, /Kịch bản: B/);
      return [{ name: 'B', action: 'fix', text: sc('B', OPEN, 'bấm nút "New"', 'lưu', 'kiểm tra thấy chữ "Quotations"'), reason: 'thêm bước lưu', qcAction: '' }];
    },
  });
  assert.deepEqual(ran, [['B'], ['B']]);
  assert.equal(asked, 1);
  assert.equal(r.rounds, 2);
  assert.deepEqual(r.scenarios.map((s) => [s.name, s.status, s.edits]), [['B', 'pass', 1]]);
  assert.match(r.suggestion, /\* lưu/);
  assert.match(r.suggestion, /Kịch bản: A[\s\S]*Kịch bản: C/); // kịch bản không đổi giữ nguyên
  assert.match(fixSummary(r, 'o19e'), /1 đạt \(1 cái phải tự sửa lại/);
});

test('thiếu dữ liệu Odoo (lựa chọn không có) thì không bắt AI sửa mà báo QC cần thêm gì; kịch bản khác vẫn được chạy tiếp', async () => {
  const start = ALL;
  let asked = 0;
  const r = await aiFixLoop({
    original: ORIGINAL, start,
    run: async (text, names) => ({ tests: names.map((n) => (n === 'A' ? fail(n, 'Không có lựa chọn "Trẻ em" cho "Độ tuổi". Các lựa chọn: Người lớn, Cao tuổi', 'nhập "Độ tuổi" là "Trẻ em"') : pass(n))) }),
    fixer: async () => { asked++; return []; },
  });
  assert.equal(asked, 0);
  assert.equal(r.rounds, 1);
  const a = r.scenarios.find((s) => s.name === 'A');
  assert.equal(a.status, 'data');
  assert.match(a.reason, /chưa có lựa chọn "Trẻ em" cho trường "Độ tuổi"/);
  assert.match(a.qcAction, /Thêm lựa chọn "Trẻ em"/);
  assert.equal(r.scenarios.filter((s) => s.status === 'pass').length, 2);
});

test('giới hạn số lượt; AI từ chối (give_up) hoặc cố bỏ bước kiểm tra thì kịch bản còn đỏ kèm lý do', async () => {
  const start = ALL;
  const ran = [];
  let n = 0;
  const r = await aiFixLoop({
    original: ORIGINAL, start, rounds: 3,
    run: async (text, names) => { ran.push(names); return { tests: names.map((n) => fail(n, `Giá trị không khớp: mong đợi ${n}`)) }; },
    fixer: async (fails) => fails.map((f) => (f.name === 'A' ? { name: 'A', action: 'give_up', text: '', reason: 'Odoo báo lỗi 500', qcAction: 'Báo admin Odoo' }
      : f.name === 'B' ? { name: 'B', action: 'fix', text: sc('B', OPEN), reason: 'bỏ kiểm tra', qcAction: '' } // bỏ bước "kiểm tra"
      : { name: 'C', action: 'fix', text: sc('C', OPEN, 'bấm nút "New"', `kiểm tra thấy chữ "Sales ${++n}"`), reason: 'đổi chữ mong đợi', qcAction: '' })),
  });
  assert.deepEqual(ran, [['A', 'B', 'C'], ['C'], ['C']]); // A, B dừng ở lượt 1; C được sửa lại tới khi hết lượt
  const by = Object.fromEntries(r.scenarios.map((s) => [s.name, s]));
  assert.equal(by.A.status, 'fail'); assert.equal(by.A.reason, 'Odoo báo lỗi 500'); assert.equal(by.A.qcAction, 'Báo admin Odoo');
  assert.match(by.B.reason, /bỏ bớt bước "kiểm tra"/);
  assert.equal(by.C.status, 'fail'); assert.equal(by.C.edits, 2); assert.match(by.C.reason, /Đã tự sửa 2 lần nhưng vẫn lỗi/);
  assert.equal(r.rounds, 3);
});

test('bản AI sửa sai cú pháp hoặc dùng nhãn không có trên Odoo bị bỏ, không chạy lại', async () => {
  const start = ORIGINAL.replace('"Nope"', '"New"');
  let ranOnce = 0;
  const r = await aiFixLoop({
    original: ORIGINAL, start,
    run: async (text, names) => { ranOnce++; return { tests: names.map((n) => fail(n, 'x')) }; },
    fixer: async () => [{ name: 'B', action: 'fix', text: sc('B', 'làm gì đó không có trong bộ máy', 'kiểm tra thấy chữ "x"'), reason: 'thử', qcAction: '' }],
  });
  assert.equal(ranOnce, 1);
  assert.match(r.scenarios[0].reason, /sai cú pháp hoặc dùng nhãn/);
  assert.equal(r.suggestion, start); // giữ bản trước, không nhận bản hỏng
  const r2 = await aiFixLoop({
    original: ORIGINAL, start,
    run: async (text, names) => ({ tests: names.map((n) => fail(n, 'x')) }),
    fixer: async () => [{ name: 'B', action: 'fix', text: sc('B', OPEN, 'bấm nút "Bịa"', 'kiểm tra thấy chữ "x"'), reason: 'thử', qcAction: '' }],
    verify: async (t) => (t.includes('Bịa') ? ['a.feature (10): không thấy nút "Bịa"'] : []),
  });
  assert.match(r2.scenarios[0].reason, /nhãn không có trên Odoo/);
  assert.equal(r2.suggestion, start);
});

test('dừng giữa chừng: bản hiện tại + kịch bản chưa chạy ghi rõ; chạy không được (lỗi đăng nhập...) thì không đổ lỗi cho kịch bản', async () => {
  const start = ALL;
  let stop = false;
  const r = await aiFixLoop({
    original: ORIGINAL, start, stopped: () => stop,
    run: async (text, names) => { stop = true; return { tests: [pass('A'), { title: 'B', status: 'skipped' }], stopped: true }; },
    fixer: async () => { throw new Error('không được gọi'); },
  });
  assert.equal(r.ended, 'stop');
  assert.deepEqual(r.scenarios.map((s) => s.status), ['pass', 'unverified', 'unverified']);
  assert.match(fixSummary(r, 'o19e'), /Đã dừng theo yêu cầu/);
  const e = await aiFixLoop({ original: ORIGINAL, start, run: async () => ({ tests: [], note: 'Không chạy được: Odoo từ chối đăng nhập' }), fixer: async () => [] });
  assert.equal(e.ended, 'error');
  assert.ok(e.scenarios.every((s) => s.status === 'unverified' && /đăng nhập/.test(s.reason)));
});

test('không biết bản gốc thì chạy thử mọi kịch bản; kịch bản vượt giới hạn được ghi là chưa chạy thử', async () => {
  const ran = [];
  const r = await aiFixLoop({ start: ORIGINAL, maxRun: 2, run: async (t, names) => { ran.push(names); return { tests: names.map(pass) }; }, fixer: async () => [] });
  assert.deepEqual(ran, [['A', 'B']]);
  assert.equal(r.scenarios.find((s) => s.name === 'C').status, 'unverified');
});

test('askFixes gửi lỗi thật cho AI và đọc được trả lời có rào ```json', async () => {
  let sent;
  globalThis.fetch = async (_, opts) => { sent = JSON.parse(opts.body).messages[1].content; return { ok: true, text: async () => JSON.stringify({ choices: [{ message: { content: '```json\n' + JSON.stringify({ scenarios: [{ name: 'B', action: 'give_up', text: '', reason: 'thiếu dữ liệu', qcAction: 'thêm X' }] }) + '\n```' } }] }) }; };
  const out = await askFixes({ provider: 'custom', baseUrl: 'http://ai.test/v1', model: 'm', apiKey: 'k' }, [{ name: 'B', block: sc('B', OPEN), step: 'bấm nút "Nope"', error: 'Không thấy "Nope"', raw: 'raw error', history: ['lỗi → đã sửa: đổi nhãn'] }], { env: 'o19e' });
  assert.match(sent, /Môi trường chạy thử: o19e/);
  assert.match(sent, /Bước lỗi: bấm nút "Nope"/);
  assert.match(sent, /Các lần sửa trước vẫn lỗi: lỗi → đã sửa: đổi nhãn/);
  assert.deepEqual(out, [{ name: 'B', action: 'give_up', text: '', reason: 'thiếu dữ liệu', qcAction: 'thêm X' }]);
});

test('askFixes: AI treo quá giờ với một kịch bản thì thử lại 1 lần rồi bỏ riêng kịch bản đó, kịch bản kia vẫn được sửa', async () => {
  let calls = 0;
  const keep = setInterval(() => {}, 10); // AbortSignal.timeout không giữ vòng lặp sự kiện sống
  globalThis.fetch = async (_, opts) => {
    const user = JSON.parse(opts.body).messages[1].content;
    if (user.includes('### Treo')) { calls++; return new Promise((_, no) => opts.signal.addEventListener('abort', () => no(new Error('aborted')))); }
    return { ok: true, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify({ scenarios: [{ name: 'Ổn', action: 'give_up', text: '', reason: 'thiếu dữ liệu', qcAction: 'thêm X' }] }) } }] }) };
  };
  const f = (name) => ({ name, block: sc(name, OPEN), step: 's', error: 'e' });
  const out = await askFixes({ provider: 'custom', baseUrl: 'http://ai.test/v1', model: 'm', apiKey: 'k' }, [f('Treo'), f('Ổn')], { callMs: 50 });
  clearInterval(keep);
  assert.equal(calls, 2);
  assert.equal(out[1].reason, 'thiếu dữ liệu');
  assert.equal(out[0].action, 'give_up');
  assert.match(out[0].reason, /không đọc xong lỗi này/);
});

test('bản sửa bị bỏ không làm mất cơ hội sửa lại; thụt lề và dòng trống được giữ; kịch bản đạt không còn lý do cũ', async () => {
  const start = ORIGINAL;
  const ran = [];
  let asked = 0;
  const r = await aiFixLoop({
    original: feature(sc('Z', OPEN)), start,
    run: async (text, names) => { ran.push(names); return { tests: names.map((n) => (ran.length === 1 ? fail(n, 'x') : pass(n))) }; },
    fixer: async (fails) => {
      asked++;
      if (asked === 1) return fails.map((f) => ({ name: f.name, action: 'fix', text: 'Kịch bản: Tên khác\n    * lưu', reason: 'sai tên', qcAction: '' })); // bị bỏ
      assert.match(fails[0].history[0], /bị hệ thống bỏ/); // lượt sau AI được báo bản trước bị loại
      return fails.map((f) => ({ name: f.name, action: 'fix', text: `Kịch bản: ${f.name}\n    * ${OPEN}\n    * lưu\n    * kiểm tra thấy chữ "Quotations"`, reason: 'thêm lưu', qcAction: '' }));
    },
  });
  assert.equal(asked, 2);
  assert.deepEqual(r.scenarios.map((s) => [s.name, s.status, s.reason, s.error]), r.scenarios.map((s) => [s.name, "pass", undefined, undefined]));
  assert.match(r.suggestion, /\n  Kịch bản: A\n    \* mở menu[^\n]*\n    \* lưu\n    \* kiểm tra[^\n]*\n\n  Kịch bản: B/); // thụt lề 2 ô, giữ dòng trống giữa các kịch bản
});
