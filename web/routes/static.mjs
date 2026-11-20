// Trang HTML, ảnh hướng dẫn và file mẫu: các route chỉ phục vụ file.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { BOOT, ROOT, RUNS } from '../lib/config.mjs';
import { MIME, send, sendFile, withUi } from '../lib/http.mjs';
import { lowerJs } from '../lib/legacy.mjs';

const execFileAsync = promisify(execFile);
// nav.js/ai.js có ?v=<lần khởi động> trong link nên URL đổi mỗi lần deploy: trình duyệt giữ bản trong máy được (đỡ tải lại ở mọi lần chuyển trang), 'private' để Cloudflare vẫn không giữ. Gọi không kèm ?v= thì vẫn no-store
const CACHE = (req, file) => (/\.js$/.test(file) && /[?&]v=/.test(req.url) ? 'private, max-age=31536000, immutable' : 'no-store');

export async function handle({ req, res, p }) {
  const pages = { '/': 'index.html', '/dashboard': 'dashboard.html', '/results': 'results.html', '/editor': 'editor.html', '/templates': 'templates.html', '/generate': 'generate.html', '/ai-jobs': 'ai-jobs.html', '/chat': 'chat.html', '/settings': 'settings.html', '/accounts': 'accounts.html', '/huong-dan': '../../docs/qc/huong-dan/index.html', '/ai.js': 'ai.js', '/nav.js': 'nav.js' };
  if (req.method === 'GET' && pages[p]) {
    // Cloudflare tự cache file .js nên nav.js/ai.js bản cũ còn hiện sau khi deploy: thêm ?v=<lần khởi động> vào link script để mỗi lần deploy là URL mới, và no-store để không cache nữa
    const raw = readFileSync(join(ROOT, 'web', 'public', pages[p]), 'utf8');
    const text = (extname(pages[p]) === '.js' ? lowerJs(raw) : withUi(raw)).replace(/src="(nav|ai)\.js"/g, `src="$1.js?v=${BOOT}"`);
    return res.writeHead(200, { 'content-type': MIME[extname(pages[p])], 'cache-control': CACHE(req, pages[p]) }).end(text);
  }
  if (req.method === 'GET' && /^\/huong-dan\/img\/[\w-]+\.png$/.test(p)) { // ảnh trong trang hướng dẫn
    const f = join(ROOT, 'docs', 'qc', p);
    return existsSync(f) ? sendFile(res, f) : send(res, 404, 'Không có ảnh');
  }
  if (req.method === 'GET' && p === '/api/keywords') return sendFile(res, join(ROOT, 'src/bdd/keywords.json'));
  if (req.method === 'GET' && p === '/mau.xlsx') {
    // Sinh lại mỗi lần để luôn khớp danh sách hành động trong src/bdd/keywords.json
    // file riêng cho mỗi lượt tải: hai người tải cùng lúc không ghi đè file đang gửi dở (sai content-length, file hỏng)
    const out = join(RUNS, `.mau-${process.hrtime.bigint()}.xlsx`);
    const clean = () => { try { rmSync(out, { force: true }); } catch {} };
    res.on('close', clean);
    try {
      await execFileAsync('node', ['scripts/make-excel-template.mjs', out], { cwd: ROOT });
      if (res.destroyed) { clean(); return; }
      return sendFile(res, out, 'Mau-kich-ban.xlsx');
    } catch (e) {
      clean();
      throw e;
    }
  }
}
