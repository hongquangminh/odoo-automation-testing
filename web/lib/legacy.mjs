// Hạ cú pháp JS xuống ES2018 để Safari/iPad cũ (iOS 12–13) chạy được: `?.`, `??`, `catch {}` làm cả <script> báo lỗi cú pháp
// và không chạy dòng nào (trang trắng, không có menu, danh sách rỗng). Hàm thiếu (at, replaceAll...) do public/compat.js bù.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let esbuild;
try { esbuild = await import('esbuild'); } catch { /* không có esbuild: phục vụ nguyên bản, trình duyệt mới vẫn chạy bình thường */ }

const cache = new Map();
export const lowerJs = (js) => {
  if (!esbuild) return js;
  if (!cache.has(js)) { try { cache.set(js, esbuild.transformSync(js, { target: 'es2018' }).code); } catch { cache.set(js, js); } }
  return cache.get(js);
};

// chỉ <script> inline chạy JS (bỏ qua src=, type=application/json...)
export const lowerHtml = (html) => html.replace(/(<script(?![^>]*\bsrc=)(?![^>]*\btype=(?!["']?(?:module|text\/javascript)))[^>]*>)([\s\S]*?)(<\/script>)/g, (_, open, js, close) => open + lowerJs(js) + close);

const inline = (f) => `<script>${readFileSync(join(import.meta.dirname, '..', 'public', f), 'utf8')}</script>`;
export const COMPAT = inline('compat.js');
export const ICONS = inline('icons.js'); // bộ icon SVG thay emoji, chèn cùng COMPAT
