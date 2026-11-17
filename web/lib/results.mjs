// Đọc result.json của Playwright thành kết quả theo từng kịch bản (scenario) cho QC: đạt/lỗi, bước lỗi, lỗi tiếng Việt, ảnh chụp.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const plain = (s) => String(s || '').replace(/\u001b\[\d+m/g, '');

/** Lỗi Playwright → 1 câu tiếng Việt cho QC; thông báo gốc vẫn giữ để người kỹ thuật xem */
export function viError(msg) {
  const m = plain(msg);
  const waiting = /waiting for .*?(?:name: |getByText\(|getByLabel\()['"]([^'"]+)['"]/.exec(m)?.[1];
  const expected = /Expected(?: string| pattern)?: (.+)/.exec(m)?.[1];
  const received = /Received(?: string)?: (.+)/.exec(m)?.[1];
  const own = /^Error: (.*[À-ỹ].*)$/m.exec(m)?.[1]; // thông báo tiếng Việt do bộ từ khóa tự đặt
  if (own) return own;
  if (expected) return `Giá trị không khớp: mong đợi ${expected.trim()}, thực tế ${received?.trim() ?? '(không thấy)'}`;
  if (/timeout|Timeout/.test(m)) return waiting ? `Không thấy hoặc không bấm được "${waiting}" trên màn hình (hết thời gian chờ)` : 'Hết thời gian chờ, màn hình Odoo không phản hồi như kịch bản';
  if (/net::|ECONNREFUSED|ENOTFOUND/.test(m)) return 'Không kết nối được tới Odoo';
  return m.split('\n')[0].replace(/^Error: /, '') || 'Lỗi không rõ, xem báo cáo chi tiết';
}

/** File spec sinh tự động → đường dẫn kịch bản QC (features/_excel/<dự án>/X.feature ← testcases/<dự án>/X.xlsx) */
const sourceOf = (spec) => {
  const f = spec.replace(/^.*\.features-gen\//, '').replace(/\.spec\.js$/, '');
  return f.startsWith('features/_excel/') ? `testcases/${f.slice('features/_excel/'.length).replace(/\.feature$/, '.xlsx')}` : f;
};

/** result.json → { stats, tests }; ảnh chụp lỗi được chép vào <dir>/shots để vẫn xem được sau lần chạy sau */
export function summarize(report, dir) {
  const specs = [];
  const walk = (s) => { s.specs?.forEach((sp) => specs.push(sp)); s.suites?.forEach(walk); };
  report.suites.forEach(walk);
  const tests = [];
  let loginFailed = false;
  for (const sp of specs) for (const t of sp.tests) {
    if (t.projectName === 'setup') { loginFailed ||= t.status === 'unexpected'; continue; }
    const last = t.results.at(-1) || {};
    const status = last.status === 'interrupted' ? 'skipped' : { expected: 'passed', flaky: 'flaky', unexpected: 'failed', skipped: 'skipped' }[t.status] || 'failed'; // kịch bản bị ngắt khi bấm Dừng: chưa chạy xong nên không tính là lỗi
    const item = { file: sourceOf(sp.file), title: sp.title, tags: sp.tags || [], status };
    if (status === 'failed') {
      const step = last.steps?.find((s) => s.error);
      const raw = plain(step?.error?.message || last.errors?.at(-1)?.message || last.error?.message);
      Object.assign(item, { step: step?.title, error: viError(raw), raw: raw.slice(0, 2000) });
      const shot = last.attachments?.find((a) => a.name === 'screenshot' && a.path && existsSync(a.path));
      if (shot && dir) {
        mkdirSync(join(dir, 'shots'), { recursive: true });
        item.shot = `shots/${tests.length}.png`;
        copyFileSync(shot.path, join(dir, item.shot));
      }
    }
    tests.push(item);
  }
  const n = (...st) => tests.filter((t) => st.includes(t.status)).length;
  return { stats: { passed: n('passed', 'flaky'), failed: n('failed'), skipped: n('skipped'), flaky: n('flaky'), loginFailed }, tests };
}

/** Tag, phân hệ (app trong bước "mở menu" đầu tiên) và bộ kịch bản (suite = tên "Tính năng:" của file, '' nếu không có) của 1 kịch bản Gherkin */
export function caseInfo(gherkin) {
  const tags = [...new Set(gherkin.split('\n').filter((l) => l.trim().startsWith('@')).flatMap((l) => l.match(/@[^\s@]+/g) || []).map((t) => t.slice(1)))];
  const app = /mở menu "([^">]+)/i.exec(gherkin)?.[1].trim() || 'Khác';
  const suite = /^\s*(?:Tính năng|Feature)\s*:\s*(.+?)\s*$/m.exec(gherkin)?.[1] || '';
  return { tags, app, suite, count: (gherkin.match(/^\s*(?:Khung )?kịch bản/gim) ?? []).length };
}
