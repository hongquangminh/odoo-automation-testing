// Đo nhanh giao diện web QC bằng API giả (không gọi Odoo/AI thật): tràn ngang, vùng chạm < 24px (WCAG 2.5.8), điều khiển không có tên, h1/lang.
// Chạy: node scripts/ui-baseline.mjs   (in bảng tóm tắt; JSON đầy đủ: --json). Chỉ đo tự động trên trang rỗng, không thay kiểm tra bàn phím/đọc màn hình/độ tương phản/usability.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const R = new URL('../web/public/', import.meta.url).pathname;
const f = (n) => readFileSync(R + n, 'utf8');
const state = { role: 'admin', user: 'admin', aiEnabled: true, running: null, canConfig: true, projects: [{ id: 'default', name: 'Test' }], project: { id: 'default', name: 'Test' }, envs: [{ id: 'dev', name: 'Dev', url: 'https://odoo.example', roles: [] }], env: 'dev', tickets: [], cases: [], runs: [], hist: {}, owners: {} };
const PAGES = { '/': 'index.html', '/dashboard': 'dashboard.html', '/results': 'results.html', '/editor': 'editor.html', '/templates': 'templates.html', '/generate': 'generate.html', '/ai-jobs': 'ai-jobs.html', '/chat': 'chat.html', '/settings': 'settings.html', '/accounts': 'accounts.html' };
const VIEWS = [[390, 780], [768, 1024], [1024, 768], [1440, 900]];
const browser = await chromium.launch();
const out = [];
for (const [path, file] of Object.entries(PAGES)) for (const [w, h] of VIEWS) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.route('**/*', (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === path) return route.fulfill({ contentType: 'text/html', body: f(file).replace('</head>', () => `<script>${f('icons.js')}</script><style>${f('ui.css')}</style></head>`) });
    if (['/nav.js', '/ai.js', '/icons.js'].includes(p)) return route.fulfill({ contentType: 'text/javascript', body: f(p.slice(1)) });
    if (p === '/api/state') return route.fulfill({ json: state });
    if (p.startsWith('/api/')) return route.fulfill({ json: { modules: [], data: [], jobs: [], cases: [], runs: [], envs: [], users: [], schedules: [], channels: [], tags: [], notify: { values: {} }, ai: {}, providers: {}, id: 'default', name: 'Test', messages: [] } });
    return route.abort();
  });
  await page.goto(`http://qc.test${path}`).catch(() => {});
  await page.waitForTimeout(400);
  const m = await page.evaluate(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const ctl = [...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button]')].filter(vis);
    const small = ctl.filter((e) => { const r = e.getBoundingClientRect(); return (r.width < 24 || r.height < 24) && !(e.type === 'checkbox' || e.type === 'radio'); });
    const name = (e) => e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.getAttribute('title') || (e.id && document.querySelector(`label[for="${e.id}"]`)) || e.closest('label') || (e.textContent || '').trim();
    const unnamed = ctl.filter((e) => !name(e) && !(e.tagName === 'INPUT' && e.type === 'file'));
    const brief = (e) => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/)[0] : ''}`;
    return { overflowX: document.documentElement.scrollWidth - innerWidth, controls: ctl.length, small: small.length, smallEx: small.slice(0, 3).map(brief), unnamed: unnamed.length, unnamedEx: unnamed.slice(0, 3).map(brief), h1: document.querySelectorAll('h1').length, lang: document.documentElement.lang };
  });
  out.push({ path, w, ...m });
  await page.close();
}
await browser.close();
if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 1));
else for (const r of out) console.log(`${r.path.padEnd(11)} ${String(r.w).padStart(4)}px  tràn ngang ${r.overflowX > 0 ? '+' + r.overflowX + 'px' : 'không'} | điều khiển ${r.controls} | <24px ${r.small}${r.small ? ' ' + r.smallEx.join(',') : ''} | không tên ${r.unnamed}${r.unnamed ? ' ' + r.unnamedEx.join(',') : ''} | h1 ${r.h1} lang ${r.lang}`);
