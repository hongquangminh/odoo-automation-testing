// Kịch bản: tải về, kiểm tra, gợi ý, tải lên, bộ mẫu, lưu, xoá, gắn ticket.
import { checkFeature, quickFixes } from '../../scripts/check-feature.mjs';
import { existsSync, unlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import { check, convert, qcPath, save } from '../lib/cases.mjs';
import { ROOT } from '../lib/config.mjs';
import { busy, json, readBody, send, sendFile } from '../lib/http.mjs';
import { autofill, scanLabels, suggest } from '../lib/odoo-labels.mjs';
import { current } from '../lib/runner.mjs';
import { store } from '../lib/store.mjs';
import { loadData, loadTemplates, pickTemplate } from '../lib/templates.mjs';

export async function handle({ req, res, p, q, ids, project, env, conn, qc, noProject }) {
  if (req.method === 'GET' && p === '/api/file') {
    const dl = q('download') != null;
    const f = dl ? qcPath(q('path'), ids) : qc(q('path'));
    return f && existsSync(join(ROOT, f)) ? sendFile(res, join(ROOT, f), dl ? basename(f) : undefined) : send(res, 404, 'Không có file');
  }
  if (req.method === 'POST' && p === '/api/check') {
    const text = (await readBody(req)).toString('utf8');
    const name = basename(q('path') || 'kịch bản');
    const path = qc(q('path'));
    const errors = path?.endsWith('.feature') ? check(path, Buffer.from(text)) : checkFeature(text, name);
    const labels = errors.length ? { warnings: [], fixes: quickFixes(text, name) } : await scanLabels(conn, text, name);
    return json(res, { errors, ...labels });
  }
  if (req.method === 'POST' && p === '/api/autofill') return json(res, await autofill(conn, (await readBody(req)).toString('utf8')));
  if (req.method === 'POST' && p === '/api/suggest') {
    return json(res, await suggest(conn, (await readBody(req)).toString('utf8'), Number(q('pos'))));
  }
  // shortcut: không cho sửa file khi đang chạy vì bước chuyển đổi đọc cả thư mục; muốn sửa song song thì chép kịch bản ra thư mục riêng cho mỗi lần chạy
  if (req.method === 'POST' && p === '/api/upload') {
    // upload: chỉ lấy tên file, Excel vào testcases/, Gherkin vào features/
    const name = basename(String(q('name') || ''));
    if (!project) return noProject();
    const path = qc(name.endsWith('.xlsx') ? `testcases/${project.id}/${name}` : `features/${project.id}/${name}`);
    if (!path) return json(res, { errors: ['Chỉ nhận file .xlsx hoặc .feature'] }, 400);
    if (q('dry')) { // xem trước, không ghi: tên kịch bản trong file và file này có thay file cũ không
      const { errors, text } = convert(path, await readBody(req));
      return json(res, { errors, path, exists: existsSync(join(ROOT, path)), scenarios: [...text.matchAll(/^\s*(?:Kịch bản|Scenario)\s*:\s*(.+?)\s*$/gm)].map((x) => x[1]) });
    }
    if (current.id) return busy(res);
    const r = await save(path, await readBody(req), conn);
    return json(res, { ...r, path }, r.errors.length ? 400 : 200);
  }
  if (req.method === 'GET' && p === '/api/templates') return json(res, { modules: loadTemplates(ROOT), data: loadData(ROOT) });
  if (req.method === 'POST' && p === '/api/template/use') {
    if (!project) return noProject();
    const t = pickTemplate(ROOT, q('id'), project.id, (f) => existsSync(join(ROOT, f)), env?.data);
    if (!t) return json(res, { errors: ['Không có bộ mẫu này'] }, 404);
    if (current.id) return busy(res);
    const r = await save(t.path, t.text, conn);
    return json(res, { ...r, path: t.path, replaced: t.replaced }, r.errors.length ? 400 : 200);
  }
  if (req.method === 'POST' && p === '/api/save') {
    const path = qc(q('path'));
    if (!path?.endsWith('.feature')) return json(res, { errors: ['Tên file không hợp lệ'] }, 400);
    if (current.id) return busy(res);
    const r = await save(path, await readBody(req), conn);
    return json(res, { ...r, path }, r.errors.length ? 400 : 200);
  }
  if (req.method === 'POST' && p === '/api/delete') {
    const path = qc(q('path'));
    if (current.id) return busy(res);
    if (path && existsSync(join(ROOT, path))) unlinkSync(join(ROOT, path));
    return json(res, { errors: [] });
  }
  if (req.method === 'POST' && p === '/api/ticket') { // mọi tài khoản có quyền vào dự án đều gắn được link ticket; chỉ lưu link
    if (!project) return noProject();
    store.setTicket(project.id, JSON.parse((await readBody(req)).toString('utf8') || '{}'));
    return json(res, { errors: [] });
  }
}
