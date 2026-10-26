// Thư viện kịch bản mẫu theo phân hệ: templates/manifest.json + templates/<phân hệ>/<bộ>.feature. QC chọn bộ mẫu → chép vào features/<dự án>/ rồi dùng hoặc sửa như kịch bản tự soạn.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function loadTemplates(root) {
  const dir = join(root, 'templates');
  const { modules } = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  return modules.map((m) => ({
    ...m,
    suites: m.suites.map((s) => {
      const text = readFileSync(join(dir, m.id, `${s.file}.feature`), 'utf8');
      return { ...s, id: `${m.id}/${s.file}`, scenarios: [...text.matchAll(/^\s*Kịch bản:\s*(.+?)\s*$/gm)].map((x) => x[1]) };
    }),
  }));
}

/** Nội dung và tên file đích của bộ mẫu `id` ("ban-hang/bao-gia"); null nếu id không có trong manifest (chặn ../). `taken(path)` cho biết file đích đã có chưa. */
export function pickTemplate(root, id, projectId, taken) {
  const s = loadTemplates(root).flatMap((m) => m.suites).find((x) => x.id === id);
  if (!s) return null;
  const base = id.replace('/', '-');
  let path = `features/${projectId}/${base}.feature`;
  for (let n = 2; taken(path); n++) path = `features/${projectId}/${base}-${n}.feature`;
  return { path, text: readFileSync(join(root, 'templates', `${id}.feature`)) };
}
