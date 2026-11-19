// npm run test:web — #181 Đợt 0/1: vùng chạm tối thiểu 24×24 CSS px (WCAG 2.5.8) của điều khiển trên trang thật, API giả
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const pub = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
const state = { role: 'admin', user: 'admin', aiEnabled: true, running: null, canConfig: true, projects: [{ id: 'default', name: 'Test' }], project: { id: 'default', name: 'Test' }, envs: [{ id: 'dev', name: 'Dev', url: 'https://odoo.example', roles: [] }], env: 'dev', tickets: [], cases: [], runs: [], hist: {}, owners: {} };
let browser;
after(async () => { await browser?.close(); });

for (const width of [390, 1440]) {
  test(`results ở ${width}px: ô ngày xuất Excel cao ≥ 24px`, async () => {
    browser ??= await chromium.launch();
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    await page.route('**/*', (route) => {
      const p = new URL(route.request().url()).pathname;
      if (p === '/results') return route.fulfill({ contentType: 'text/html', body: pub('results.html').replace('</head>', () => `<script>${pub('icons.js')}</script><style>${pub('ui.css')}</style></head>`) });
      if (['/nav.js', '/ai.js', '/icons.js'].includes(p)) return route.fulfill({ contentType: 'text/javascript', body: pub(p.slice(1)) });
      if (p === '/api/state') return route.fulfill({ json: state });
      return route.fulfill({ json: { runs: [], jobs: [] } });
    });
    await page.goto('http://qc.test/results');
    for (const id of ['#from', '#to']) {
      const box = await page.locator(id).boundingBox();
      assert.ok(box.height >= 24 && box.width >= 24, `${id} ${Math.round(box.width)}×${Math.round(box.height)}`);
    }
    await page.close();
  });
}
