// Thư viện kịch bản mẫu theo phân hệ: templates/manifest.json + templates/<phân hệ>/<bộ>.feature. QC chọn bộ mẫu → chép vào features/<dự án>/ rồi dùng hoặc sửa như kịch bản tự soạn.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const manifest = (root) => JSON.parse(readFileSync(join(root, 'templates', 'manifest.json'), 'utf8'));
/** Dữ liệu demo mà bộ mẫu đang dùng ({group, label, demo}); mỗi môi trường có thể đặt giá trị riêng thay cho `demo` */
export const loadData = (root) => manifest(root).data;

/** Thay dữ liệu demo bằng dữ liệu của môi trường (`map`: demo → giá trị thật) trong các chuỗi "..." của kịch bản; "SP > cột" thay từng vế. */
export function fillData(text, map = {}) {
  let replaced = 0;
  const out = text.replace(/"([^"\n]*)"/g, (q, v) => {
    const w = v.split(' > ').map((x) => (map[x] ? map[x] : x)).join(' > ');
    if (w !== v) replaced++;
    return `"${w}"`;
  });
  return { text: out, replaced };
}

export function loadTemplates(root) {
  const dir = join(root, 'templates');
  const { modules } = manifest(root);
  return modules.map((m) => ({
    ...m,
    suites: m.suites.map((s) => {
      const text = readFileSync(join(dir, m.id, `${s.file}.feature`), 'utf8');
      return { ...s, id: `${m.id}/${s.file}`, scenarios: [...text.matchAll(/^\s*Kịch bản:\s*(.+?)\s*$/gm)].map((x) => x[1]) };
    }),
  }));
}

/** Nội dung và tên file đích của bộ mẫu `id` ("ban-hang/bao-gia"); null nếu id không có trong manifest (chặn ../). `taken(path)` cho biết file đích đã có chưa; `data` là dữ liệu riêng của môi trường (xem fillData). */
export function templatePayload(root, id, projectId, taken, data = {}) {
  const s = loadTemplates(root).flatMap((m) => m.suites).find((x) => x.id === id);
  if (!s) return null;
  const base = id.replace('/', '-');
  let path = `features/${projectId}/${base}.feature`;
  for (let n = 2; taken(path); n++) path = `features/${projectId}/${base}-${n}.feature`;
  return { path, ...fillData(readFileSync(join(root, 'templates', `${id}.feature`), 'utf8'), data) };
}
export const pickTemplate = templatePayload;
