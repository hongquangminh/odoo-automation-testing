// npm run test:web — việc AI chạy nền, lịch sử, sinh kịch bản file dài
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.WEB_PASSWORD ??= 'x';
process.env.QC_AI_JOBS_DIR = mkdtempSync(join(tmpdir(), 'qc-jobs-'));
const { startJob, getJob, listJobs, stopJob, waitJob, lastReview, hashText } = await import('../lib/ai-jobs.mjs');
const { aiGenerateAll, mergeFeatures, splitSource } = await import('../lib/ai-generate.mjs');

test('việc AI: lưu kết quả và tiến độ, chỉ thấy trong đúng dự án, lỗi thành { errors }', async () => {
  const ok = startJob({ kind: 'review', projectId: 'p1', by: 'an', file: 'a.feature', work: async ({ progress }) => { progress(1, 2); await new Promise((r) => setTimeout(r, 20)); progress(2, 2); return { summary: 'ổn' }; } });
  assert.equal(getJob(ok.id, 'p1').status, 'running');
  assert.equal(getJob(ok.id, 'p2'), undefined);
  assert.deepEqual(await ok.done, { summary: 'ổn' });
  assert.deepEqual([getJob(ok.id, 'p1').status, getJob(ok.id, 'p1').done, getJob(ok.id, 'p1').result], ['done', 2, { summary: 'ổn' }]);
  const bad = startJob({ kind: 'generate', projectId: 'p1', by: 'bình', file: 'b.xlsx', work: async () => { throw new Error('hỏng'); } });
  assert.match((await bad.done).errors[0], /hỏng/);
  assert.equal(getJob(bad.id, 'p1').status, 'error');
  const list = listJobs('p1');
  assert.equal(list.length, 2);
  assert.ok(list.every((j) => !('result' in j)) && list.find((j) => j.id === bad.id).summary.includes('hỏng'));
  assert.deepEqual(listJobs('p2'), []);
  assert.equal(getJob('../../etc/passwd', 'p1'), undefined);
});

test('việc AI: Dừng báo cho việc đang chạy; waitJob hết hạn thì trả undefined', async () => {
  let sawStop;
  const j = startJob({ kind: 'review', projectId: 'p3', by: 'an', file: 'c', work: async ({ stopped }) => { while (!stopped()) await new Promise((r) => setTimeout(r, 5)); sawStop = true; return { summary: 'dừng' }; } });
  assert.equal(await waitJob(j.id, 30), undefined);
  assert.equal(stopJob(j.id), true);
  await j.done;
  assert.equal(sawStop, true);
  assert.equal(stopJob(j.id), false);
});

test('lastReview: việc AI kiểm tra gần nhất của file, bỏ qua việc lỗi và file/dự án khác', async () => {
  const run = (o) => startJob({ kind: 'review', projectId: 'p4', by: 'an', file: 'a', path: 'features/p4/a.feature', ...o });
  const first = run({ input: 'v1', work: async () => ({ summary: 'một' }) }); await first.done;
  await new Promise((r) => setTimeout(r, 5));
  const second = run({ input: 'v2', work: async () => ({ summary: 'hai' }) }); await second.done;
  await run({ work: async () => { throw new Error('hỏng'); } }).done; // lỗi không che mất kết quả tốt trước đó
  await new Promise((r) => setTimeout(r, 5)); // startedAt chỉ chính xác tới mili giây: hai việc cùng mili giây thì thứ tự gần nhất không xác định
  await run({ path: 'features/p4/b.feature', work: async () => ({ summary: 'khác file' }) }).done;
  assert.equal(lastReview('p4', 'features/p4/a.feature').id, second.id);
  assert.equal(lastReview('p4', 'features/p4/a.feature').inputHash, hashText('v2'));
  assert.equal(lastReview('p4', 'features/p4/a.feature').result.summary, 'hai');
  assert.equal(lastReview('p4', '').result.summary, 'khác file'); // bỏ path: gần nhất cả dự án
  assert.equal(lastReview('p5', ''), undefined);
});

test('việc AI: hết 14 ngày thì xoá kết quả khi đọc, không cần khởi động lại máy chủ', async (t) => {
  const job = startJob({ kind: 'review', projectId: 'expiry', by: 'an', file: 'a', work: async () => ({ summary: 'kết quả cũ' }) });
  await job.done;
  const at = Date.parse(getJob(job.id, 'expiry').startedAt), keep = 14 * 24 * 3600_000;
  const now = t.mock.method(Date, 'now', () => at + keep);
  assert.equal(getJob(job.id, 'expiry').result.summary, 'kết quả cũ');
  now.mock.mockImplementation(() => at + keep + 1);
  assert.equal(getJob(job.id, 'expiry'), undefined);
  assert.equal(existsSync(join(process.env.QC_AI_JOBS_DIR, `${job.id}.json`)), false);
  assert.deepEqual(listJobs('expiry'), []);
});

test('mergeFeatures: giữ đầu file của phần đầu, nối kịch bản (kèm tag/ghi chú) của mọi phần', () => {
  const f = (i) => `# language: vi\nTính năng: Phần ${i}\n\n  # gốc ${i}\n  @tc-${i}\n  Kịch bản: TC ${i}\n    Biết lưu\n`;
  const m = mergeFeatures([f(1), f(2), f(3)]);
  assert.equal(m.match(/^Tính năng:/gm).length, 1);
  assert.match(m, /^# language: vi\nTính năng: Phần 1\n\n  # gốc 1\n  @tc-1\n  Kịch bản: TC 1\n    Biết lưu\n\n  # gốc 2/);
  assert.deepEqual(m.match(/Kịch bản: TC \d/g), ['Kịch bản: TC 1', 'Kịch bản: TC 2', 'Kịch bản: TC 3']);
});

test('aiGenerateAll: file dài tự chia phần, báo tiến độ, phần lỗi thành ghi chú, ghép một bản nháp', async () => {
  const rows = Array.from({ length: 45 }, (_, i) => `TC-${i + 1} | ${'x'.repeat(2000)}`);
  const source = ['## Sheet: S', 'ID | Bước', ...rows].join('\n');
  const parts = splitSource('a.xlsx', source);
  assert.ok(parts.length >= 3 && source.length > 80_000);
  let calls = 0;
  const srv = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    calls++;
    const prompt = JSON.parse(body).messages.at(-1).content;
    const n = prompt.match(/phần (\d+)\//)?.[1];
    if (n === '3') return res.writeHead(500).end('lỗi giả');
    const feature = `# language: vi\nTính năng: Dài\n\n  Kịch bản: TC phần ${n}\n    Biết mở menu "Sales > Orders"\n`;
    res.setHeader('content-type', 'application/json').end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: 's', notes: [`ghi chú ${n}`], feature }) } }] }));
  }).listen(0);
  try {
    const ai = { provider: 'custom', baseUrl: `http://127.0.0.1:${srv.address().port}`, model: 'm' };
    const seen = [];
    const r = await aiGenerateAll({ source, name: 'a.xlsx', ai, menus: ['Sales > Orders'], roles: [], labels: async () => ({ hint: '', warnings: [] }), progress: (d, t) => seen.push([d, t]) });
    assert.equal(r.feature.match(/^Tính năng:/gm).length, 1);
    assert.equal(r.feature.match(/^\s*Kịch bản:/gm).length, parts.length - 1);
    assert.ok(r.notes.some((x) => /^Phần 3\//.test(x) && /AI lỗi/.test(x)));
    assert.match(r.summary, new RegExp(`${parts.length - 1}/${parts.length} phần`));
    assert.deepEqual(seen.at(-1), [parts.length, parts.length]);
    assert.ok(calls >= parts.length + 1); // phần 3 thử lại một lần
    // dừng giữa chừng: chưa phần nào xong thì báo lỗi rõ ràng
    await assert.rejects(aiGenerateAll({ source, name: 'a.xlsx', ai, menus: [], roles: [], labels: async () => ({ hint: '', warnings: [] }), stopped: () => true }), /Đã dừng/);
  } finally {
    srv.close();
  }
});

test('#173 Dừng huỷ request đang chờ AI (đóng kết nối thật), việc báo đã dừng; dừng trước khi gọi thì không gọi model', async () => {
  const { createServer } = await import('node:http');
  const { aiReview } = await import('../lib/ai-review.mjs');
  let hits = 0, closed;
  const gotClose = new Promise((r) => { closed = r; });
  const gateway = createServer((req) => { hits++; req.on('close', closed); }); // không bao giờ trả lời: giống AI đang nghĩ
  await new Promise((r) => gateway.listen(0, '127.0.0.1', r));
  try {
    const ai = { provider: 'custom', baseUrl: `http://127.0.0.1:${gateway.address().port}/v1`, model: 'm', apiKey: 'k' };
    const text = 'Tính năng: A\n  Kịch bản: B\n    Khi bấm nút "New"\n';
    const job = startJob({ kind: 'review', projectId: 'p6', by: 'an', file: 'a', work: ({ signal }) => aiReview(text, 'a.feature', ai, { signal }) });
    while (!hits) await new Promise((r) => setTimeout(r, 10));
    const t0 = Date.now();
    assert.equal(stopJob(job.id), true);
    await gotClose; // máy chủ AI thấy kết nối bị đóng
    const result = await job.done;
    assert.ok(Date.now() - t0 < 2000);
    assert.match(result.errors[0], /Đã dừng/);
    assert.equal(getJob(job.id, 'p6').status, 'error');
    // dừng trước khi gọi: nhánh một phần cũng không gọi model
    const { aiReviewParts } = await import('../lib/ai-review.mjs');
    let called = 0;
    await assert.rejects(aiReviewParts(text, async () => { called++; return { summary: '', issues: [] }; }, 'a', { stopped: () => true }), /Đã dừng/);
    await assert.rejects(aiGenerateAll({ source: 'ngắn', name: 'n', stopped: () => true }), /Đã dừng/);
    assert.equal(called, 0);
    assert.equal(hits, 1);
    // sinh kịch bản cũng huỷ được request đang chờ
    const gen = startJob({ kind: 'generate', projectId: 'p6', by: 'an', file: 'g', work: ({ signal }) => aiGenerateAll({ source: 'ngắn', name: 'n', ai, signal }) });
    while (hits < 2) await new Promise((r) => setTimeout(r, 10));
    stopJob(gen.id);
    assert.match((await gen.done).errors[0], /Đã dừng/);
  } finally { gateway.closeAllConnections(); gateway.close(); }
});
