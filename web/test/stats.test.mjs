// npm run test:web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { exportRuns } from '../lib/export.mjs';
import { compareRuns, dashboard, failedSchedules, forEnv, histories, isFlaky, retryFiles, ticketIndex } from '../lib/stats.mjs';

const t = (file, title, status, extra = {}) => ({ file, title, status, tags: [], ...extra });
/** newest first */
const runs = [
  { id: 'r3', startedAt: '2026-10-26T03:00:00Z', envName: 'UAT', status: 'failed', files: ['a'], tests: [t('f1', 'A', 'failed', { step: 'Khi X', error: 'boom' }), t('f1', 'B', 'passed'), t('f2', 'C', 'skipped')] },
  { id: 'r2', startedAt: '2026-10-25T03:00:00Z', envName: 'UAT', status: 'passed', files: ['a'], tests: [t('f1', 'A', 'passed'), t('f1', 'B', 'flaky')] },
  { id: 'r1', startedAt: '2026-10-24T03:00:00Z', envName: 'UAT', status: 'failed', files: ['a'], tests: [t('f1', 'A', 'failed'), t('f1', 'B', 'passed')] },
];

test('chập chờn: đổi qua lại hoặc đạt khi chạy lại; lỗi rồi sửa xong thì không', () => {
  const h = (...s) => s.map((status) => ({ status }));
  assert.ok(isFlaky(h('passed', 'failed', 'passed')));
  assert.ok(isFlaky(h('passed', 'flaky')));
  assert.ok(!isFlaky(h('failed', 'failed', 'passed', 'passed')));
  assert.ok(!isFlaky(h('passed', 'passed')));
});

test('lịch sử theo file và theo kịch bản (cũ → mới), bỏ qua kịch bản bị skip', () => {
  const h = histories(runs, 2);
  assert.deepEqual(h.f1.scenarios.A.h.map((x) => x.status), ['passed', 'failed']); // chỉ 2 lần mới nhất, cũ → mới
  assert.deepEqual(h.f1.h.map((x) => x.id), ['r2', 'r3']);
  assert.equal(h.f1.h[0].status, 'flaky'); // r2: B chỉ đạt khi chạy lại
  assert.ok(histories(runs).f1.scenarios.B.flaky && histories(runs).f1.scenarios.A.flaky); // A: đạt ở r2 rồi lỗi ở r1, r3 → 2 lần đổi
  assert.equal(h.f2, undefined);
});

test('dashboard: tỷ lệ đạt, kịch bản lỗi mới nhất, chập chờn, theo phân hệ', () => {
  const d = dashboard(runs, (f) => (f === 'f1' ? 'Sales' : 'Khác'));
  assert.deepEqual([d.runs, d.passed, d.failed, d.passRate, d.scenarios], [3, 4, 2, 67, 2]);
  assert.deepEqual(d.failing.map((x) => [x.title, x.error, x.runId]), [['A', 'boom', 'r3']]);
  assert.deepEqual(d.flakyList.map((x) => x.title), ['A', 'B']); // A: lỗi-đạt-lỗi, B: có lần đạt khi chạy lại
  assert.deepEqual(d.modules, [{ app: 'Sales', passed: 4, failed: 2, rate: 67, failing: 1 }]);
  assert.deepEqual(d.days.map((x) => [x.day, x.passed, x.failed]), [['2026-10-24', 1, 1], ['2026-10-25', 2, 0], ['2026-10-26', 1, 1]]);
  assert.equal(dashboard([], () => 'x').passRate, null);
});

test('dashboard: lỗi mới (lần trước đạt), lặp lại (lần trước lỗi, đếm liên tiếp), chưa đủ lịch sử thì không khẳng định mới', () => {
  const d = dashboard(runs, () => 'Sales'); // A: lỗi, đạt, lỗi → lần trước đạt nên là lỗi mới
  assert.deepEqual(d.failing.map((x) => [x.title, x.trend, x.streak]), [['A', 'new', 1]]);
  const more = [
    { id: 'r4', startedAt: '2026-10-27T03:00:00Z', tests: [t('f1', 'A', 'failed'), t('f1', 'N', 'failed'), t('f1', 'R', 'failed')] },
    { id: 'r3', startedAt: '2026-10-26T03:00:00Z', tests: [t('f1', 'A', 'failed'), t('f1', 'R', 'failed')] },
    { id: 'r2', startedAt: '2026-10-25T03:00:00Z', tests: [t('f1', 'A', 'passed'), t('f1', 'R', 'failed')] },
    { id: 'r1', startedAt: '2026-10-24T03:00:00Z', tests: [t('f1', 'A', 'passed'), t('f1', 'R', 'passed')] },
  ];
  const e = dashboard(more, () => 'Sales');
  // N chỉ có 1 lần chạy → chưa đủ lịch sử; A lỗi 2 lần liên tiếp; R lỗi 3 lần liên tiếp; mới → chưa rõ → lặp lại
  assert.deepEqual(e.failing.map((x) => [x.title, x.trend, x.streak]), [['N', 'unknown', 1], ['A', 'repeat', 2], ['R', 'repeat', 3]]);
  assert.deepEqual(e.failingTrend, { new: 0, repeat: 2, unknown: 1 });
  // lần trước chỉ đạt khi chạy lại (flaky) vẫn là đạt → lỗi mới
  assert.equal(dashboard([{ id: 'b', startedAt: '2026-10-02T00:00:00Z', tests: [t('f', 'X', 'failed')] }, { id: 'a', startedAt: '2026-10-01T00:00:00Z', tests: [t('f', 'X', 'flaky')] }], () => 'x').failing[0].trend, 'new');
});

test('lịch thất bại: lọc theo khoảng thời gian và môi trường, đúng tên môi trường', () => {
  const sch = [
    { id: 's1', name: 'Đêm', envId: 'e1', last: { at: '2026-10-27T01:00:00Z', status: 'failed', runId: 'r9' } },
    { id: 's2', name: 'Sáng', envId: 'e2', last: { at: '2026-10-28T01:00:00Z', status: 'failed', note: 'Không có kịch bản nào gắn tag @x' } },
    { id: 's3', name: 'Cũ', envId: 'e1', last: { at: '2026-09-01T01:00:00Z', status: 'failed' } },
    { id: 's4', name: 'Đạt', envId: 'e1', last: { at: '2026-10-28T01:00:00Z', status: 'passed' } },
    { id: 's5', name: 'Đang chạy', envId: 'e1', last: { at: '2026-10-28T02:00:00Z', status: 'running' } },
    { id: 's6', name: 'Chưa chạy', envId: 'e1' },
  ];
  const envs = [{ id: 'e1', name: 'UAT' }];
  assert.deepEqual(failedSchedules(sch, envs, null, '2026-10-01T00:00:00Z').map((x) => [x.id, x.envName]), [['s2', '(đã xoá)'], ['s1', 'UAT']]); // mới nhất trước, bỏ lịch cũ ngoài khoảng
  assert.deepEqual(failedSchedules(sch, envs, 'e1', '2026-10-01T00:00:00Z').map((x) => x.id), ['s1']);
  assert.deepEqual(failedSchedules(undefined, envs, null, null), []);
});

test('xuất Excel: 2 sheet, lỗi tiếng Việt, phân hệ', async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await exportRuns(runs, () => 'Sales'));
  assert.deepEqual(wb.worksheets.map((s) => s.name), ['Các lần chạy', 'Kịch bản']);
  const rows = wb.getWorksheet('Kịch bản').getSheetValues().slice(1).map((r) => r.slice(1));
  assert.equal(rows.length, 1 + 3 + 2 + 2);
  assert.deepEqual([rows[1][0], rows[1][3], rows[1][5], rows[1][7], rows[1][8], rows[1][9]], ['r3', 'Sales', 'A', 'Lỗi', 'Khi X', 'boom']);
  assert.equal(wb.getWorksheet('Các lần chạy').getRow(2).getCell(7).value, 'Lỗi');
});

test('ticket: tra theo môi trường + file + tên kịch bản; Excel có cột Ticket bấm được; dashboard mang envId của lần chạy', async () => {
  const ticketOf = ticketIndex([{ envId: 'uat', file: 'f1', title: 'A', url: 'https://t.example/QC-1' }]);
  assert.equal(ticketOf('uat', t('f1', 'A')), 'https://t.example/QC-1');
  assert.equal(ticketOf('dev', t('f1', 'A')), undefined); // khác môi trường thì không dùng chung
  assert.equal(ticketOf('uat', t('f1', 'B')), undefined);
  assert.equal(ticketIndex(undefined)('uat', t('f1', 'A')), undefined);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await exportRuns(runs.map((m) => ({ ...m, envId: 'uat' })), () => 'Sales', ticketOf));
  const ws = wb.getWorksheet('Kịch bản');
  assert.equal(ws.getRow(1).getCell(11).value, 'Ticket');
  assert.deepEqual([ws.getRow(2).getCell(6).value, ws.getRow(2).getCell(11).value.hyperlink], ['A', 'https://t.example/QC-1']);
  assert.equal(ws.getRow(3).getCell(11).value, ''); // kịch bản khác: ô trống
  const d = dashboard([{ id: 'r', envId: 'uat', startedAt: '2026-10-26T03:00:00Z', tests: [t('f1', 'A', 'failed')] }], () => 'Sales');
  assert.equal(d.failing[0].envId, 'uat');
});

test('lịch sử theo môi trường: cùng file lỗi ở UAT, đạt ở Dev thì UAT vẫn lỗi', () => {
  const runs = [ // mới nhất trước
    { id: '2', envId: 'dev', startedAt: '2026-10-28T02:00:00Z', tests: [t('a.feature', 'A', 'passed')] },
    { id: '1', envId: 'uat', startedAt: '2026-10-28T01:00:00Z', tests: [t('a.feature', 'A', 'failed')] },
  ];
  assert.equal(histories(forEnv(runs, 'uat'))['a.feature'].h.at(-1).status, 'failed');
  assert.equal(histories(forEnv(runs, 'dev'))['a.feature'].h.at(-1).status, 'passed');
  assert.equal(forEnv(runs, null).length, 2);
});

test('Tổng quan tất cả môi trường: đạt ở Dev không che lỗi ở UAT, lịch sử không trộn môi trường', () => {
  const mixed = [
    { id: '3', envId: 'dev', startedAt: '2026-10-28T03:00:00Z', tests: [t('a.feature', 'A', 'passed')] },
    { id: '2', envId: 'uat', startedAt: '2026-10-28T02:00:00Z', tests: [t('a.feature', 'A', 'failed')] },
    { id: '1', envId: 'uat', startedAt: '2026-10-28T01:00:00Z', tests: [t('a.feature', 'A', 'passed')] },
  ];
  const d = dashboard(mixed, () => 'Sales');
  assert.deepEqual(d.failing.map((x) => [x.envId, x.trend]), [['uat', 'new']]); // lần trước của UAT đạt; lần đạt ở Dev không phải lịch sử của UAT
});

test('so sánh 2 lần chạy: lỗi mới, đã hết, còn lỗi, thiếu/bỏ qua là chưa đủ dữ liệu', () => {
  const t = (title, status, file = 'a.feature') => ({ file, title, status });
  const a = { tests: [t('mới', 'passed'), t('hết', 'failed'), t('còn', 'failed'), t('đổi', 'passed'), t('biến mất', 'failed'), t('skip', 'failed'), t('chập chờn đã hết', 'failed')] };
  const b = { tests: [t('mới', 'failed'), t('hết', 'passed'), t('còn', 'failed'), t('đổi', 'flaky'), t('skip', 'skipped'), t('chập chờn đã hết', 'flaky'), t('thêm', 'failed')] };
  const r = compareRuns(a, b);
  assert.deepEqual(r.new.map((x) => x.title), ['mới']);
  assert.deepEqual(r.fixed.map((x) => x.title), ['hết', 'chập chờn đã hết']);
  assert.deepEqual(r.still.map((x) => x.title), ['còn']);
  assert.equal(r.same, 1);
  // lỗi ở lần trước mà lần sau thiếu hoặc bị skip thì KHÔNG được coi là đã hết lỗi
  assert.deepEqual(r.unknown.map((x) => x.title).sort(), ['biến mất', 'skip', 'thêm']);
  assert.ok(!r.fixed.some((x) => x.title === 'biến mất' || x.title === 'skip'));
});

test('chạy lại lỗi: chỉ file có kịch bản lỗi, loại file đã xoá và đếm số bị loại', () => {
  const m = { tests: [{ file: 'a.feature', status: 'failed' }, { file: 'a.feature', status: 'failed' }, { file: 'b.feature', status: 'passed' }, { file: 'c.feature', status: 'failed' }, { file: 'd.feature', status: 'skipped' }] };
  assert.deepEqual(retryFiles(m, (f) => f !== 'c.feature'), { files: ['a.feature'], gone: 1, titles: { 'a.feature': [undefined] }, cases: 2 });
  assert.deepEqual(retryFiles({ tests: [] }, () => true), { files: [], gone: 0, titles: {}, cases: 0 });
});

test('chạy lại lỗi: tên kịch bản lỗi theo đúng file của nó, không lấy kịch bản đạt cùng file hay trùng tên ở file khác', () => {
  const m = { tests: [t('a.feature', 'Tạo', 'failed'), t('a.feature', 'Đạt', 'passed'), t('a.feature', 'Xoá', 'passed'), t('a.feature', 'Sửa', 'failed'), t('b.feature', 'Tạo', 'passed'), t('b.feature', 'Xoá', 'failed'), t('c.feature', 'Đã xoá', 'failed')] };
  assert.deepEqual(retryFiles(m, (f) => f !== 'c.feature'), { files: ['a.feature', 'b.feature'], gone: 1, titles: { 'a.feature': ['Tạo', 'Sửa'], 'b.feature': ['Xoá'] }, cases: 3 });
});

test('ID kịch bản (@id:…): đổi tên/chuyển file vẫn ghép được khi so sánh và tra ticket; khác ID không ghép dù trùng tên', () => {
  const id = (file, title, status, x) => t(file, title, status, { tags: ['smoke', `id:${x}`] });
  // đổi tên + chuyển file, cùng ID: lỗi → đạt là đã hết, không phải 2 mục chưa đủ dữ liệu
  const r = compareRuns({ tests: [id('a.feature', 'Tên cũ', 'failed', 'SO-1')] }, { tests: [id('b.feature', 'Tên mới', 'passed', 'SO-1')] });
  assert.deepEqual([r.fixed.map((x) => x.title), r.unknown.length], [['Tên mới'], 0]);
  // cùng file + tên nhưng khác ID là 2 kịch bản khác nhau
  const r2 = compareRuns({ tests: [id('a.feature', 'X', 'failed', 'SO-1')] }, { tests: [id('a.feature', 'X', 'passed', 'SO-2')] });
  assert.deepEqual([r2.fixed.length, r2.unknown.length], [0, 2]);
  // chưa gắn @id: vẫn ghép theo file + tên như cũ
  assert.equal(compareRuns({ tests: [t('a.feature', 'X', 'failed')] }, { tests: [t('a.feature', 'X', 'passed')] }).fixed.length, 1);

  const ticketOf = ticketIndex([
    { envId: 'uat', file: 'a.feature', title: 'Tên cũ', caseId: 'SO-1', url: 'https://t.example/1' },
    { envId: 'uat', file: 'a.feature', title: 'Cũ chưa ID', url: 'https://t.example/2' }, // ticket gắn trước khi có @id
  ]);
  assert.equal(ticketOf('uat', id('b.feature', 'Tên mới', 'failed', 'SO-1')), 'https://t.example/1');
  assert.equal(ticketOf('uat', t('a.feature', 'Tên cũ', 'failed')), undefined); // ticket theo ID không dính sang kịch bản chưa có ID
  assert.equal(ticketOf('uat', id('a.feature', 'Cũ chưa ID', 'failed', 'SO-9')), 'https://t.example/2'); // dữ liệu cũ vẫn tra được
  assert.equal(ticketOf('dev', id('b.feature', 'Tên mới', 'failed', 'SO-1')), undefined);
});

test('dashboard: kịch bản có @id đổi tên/chuyển file vẫn giữ lịch sử (lỗi lặp lại, không bị coi là mới)', () => {
  const id = { tags: ['id:SO-1'] };
  const d = dashboard([
    { id: 'b', startedAt: '2026-10-02T00:00:00Z', envId: 'e', tests: [t('moi.feature', 'Tên mới', 'failed', id)] },
    { id: 'a', startedAt: '2026-10-01T00:00:00Z', envId: 'e', tests: [t('cu.feature', 'Tên cũ', 'failed', id)] },
  ], () => 'x');
  assert.deepEqual(d.failing.map((x) => [x.trend, x.streak]), [['repeat', 2]]);
});
