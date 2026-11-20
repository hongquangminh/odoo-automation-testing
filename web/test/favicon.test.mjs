// npm run test:web — biểu tượng tab (favicon): phục vụ không cần đăng nhập, link có ở mọi trang, cache hợp lý
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '..', '..');
const PORT = 19000 + (process.pid % 1000);
const BASE = `http://localhost:${PORT}`;
let root, server, cookie;

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'qc-fav-'));
  for (const d of ['web', 'scripts', 'src/bdd', 'templates', 'docs/qc']) cpSync(join(SRC, d), join(root, d), { recursive: true });
  cpSync(join(SRC, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(SRC, 'node_modules'), join(root, 'node_modules'));
  server = spawn('node', ['web/server.mjs'], { cwd: root, env: { ...process.env, ODOO_URL: '', ODOO19E_URL: '', PORT, WEB_PASSWORD: 'x', ADMIN_PASSWORD: 'y', SECRET_KEY: 'z' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, fail) => { server.stdout.on('data', (d) => /Web QC/.test(d) && ok()); server.on('exit', () => fail(new Error('server thoát sớm'))); });
  const r = await fetch(`${BASE}/api/login`, { method: 'POST', body: JSON.stringify({ user: 'admin', password: 'y' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => { server?.kill(); rmSync(root, { recursive: true, force: true }); });

const FILES = { '/favicon.svg': 'image/svg+xml', '/favicon.ico': 'image/x-icon', '/favicon-32.png': 'image/png', '/apple-touch-icon.png': 'image/png' };

test('4 file biểu tượng tải được khi CHƯA đăng nhập, đúng loại, cache riêng tư', async () => {
  for (const [path, type] of Object.entries(FILES)) {
    for (const url of [path, `${path}?v=123`]) {
      const r = await fetch(BASE + url, { redirect: 'manual' });
      assert.equal(r.status, 200, url);
      assert.equal(r.headers.get('content-type'), type, url);
      assert.match(r.headers.get('cache-control'), /private/, url);
      assert.ok((await r.arrayBuffer()).byteLength > 100, url);
    }
    assert.match((await fetch(`${BASE}${path}?v=1`)).headers.get('cache-control'), /immutable/);
    assert.equal((await fetch(BASE + path)).headers.get('cache-control'), 'private, max-age=86400');
  }
  assert.equal((await fetch(`${BASE}/favicon.ico`, { method: 'HEAD' })).status, 200);
});

test('kích thước thật: ico 16/32/48, png 32x32, apple-touch-icon 180x180', async () => {
  const buf = async (p) => Buffer.from(await (await fetch(BASE + p)).arrayBuffer());
  const png = async (p) => { const b = await buf(p); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  assert.deepEqual(await png('/favicon-32.png'), [32, 32]);
  assert.deepEqual(await png('/apple-touch-icon.png'), [180, 180]);
  const ico = await buf('/favicon.ico');
  assert.equal(ico.readUInt16LE(4), 3);
  assert.deepEqual([0, 1, 2].map((i) => ico[6 + i * 16] || 256).sort((a, b) => a - b), [16, 32, 48]);
});

test('mọi trang (kể cả đăng nhập và hướng dẫn) khai báo đủ <link rel=icon>', async () => {
  const pages = ['/login', '/', '/dashboard', '/results', '/editor', '/templates', '/generate', '/ai-jobs', '/chat', '/settings', '/accounts', '/huong-dan'];
  for (const p of pages) {
    const html = await (await fetch(BASE + p, { headers: { cookie } })).text();
    for (const f of ['/favicon.ico', '/favicon.svg', '/apple-touch-icon.png']) assert.ok(html.includes(`href="${f}?v=`), `${p} thiếu ${f}`);
    assert.match(html, /rel="icon"[^>]*type="image\/svg\+xml"/, p);
    assert.match(html, /rel="apple-touch-icon"/, p);
  }
});
