// Lần chạy: trạng thái chung, chi tiết, so sánh, dashboard, xuất Excel, file của lần chạy, chạy, chạy lại, dừng.
import { existsSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { aiReady } from '../lib/ai-review.mjs';
import { listCases } from '../lib/cases.mjs';
import { ROOT, RUNS } from '../lib/config.mjs';
import { exportRuns } from '../lib/export.mjs';
import { json, MIME, send, sendFile } from '../lib/http.mjs';
import { current, startRun, stopRun } from '../lib/runner.mjs';
import { appOf, listRuns, readMeta, runsBetween, withTests } from '../lib/runs.mjs';
import { compareRuns, dashboard, failedSchedules, forEnv, histories, retryFiles, ticketIndex } from '../lib/stats.mjs';
import { aiOf, store } from '../lib/store.mjs';

export async function handle({ req, res, p, q, url, session, role, visible, ids, project, env, conn, qc, noProject }) {
  if (req.method === 'GET' && p === '/api/state') {
    const runs = project ? listRuns(project.id, Infinity) : [];
    return json(res, {
      role, user: session.user, aiEnabled: aiReady(aiOf(project)), running: current.id, runningInternal: !!(current.id && readMeta(current.id)?.internal), canConfig: role === 'admin' || store.selfManaged(session.user),
      projects: visible.map(({ id, name, owner }) => ({ id, name, private: !!owner })), project: project && { id: project.id, name: project.name },
      envs: project?.envs.map(({ id, name, url, roles = [] }) => ({ id, name, url, roles: roles.map((r) => r.name) })) ?? [], env: env?.id ?? null,
      tickets: project?.tickets ?? [], cases: project ? await listCases(project.id) : [], runs: runs.slice(0, 50), hist: histories(forEnv(runs, env?.id)), // lịch sử theo môi trường đang chọn
      owners: Object.fromEntries(visible.filter((x) => x.owner).map((x) => [x.id, x.owner])), // admin hệ thống thấy dự án riêng: nhãn "riêng của ..."
    });
  }
  if (req.method === 'GET' && p === '/api/run-detail') { // 1 lần chạy theo id (deep link từ Tổng quan, kể cả lần cũ hơn 50 lần gần nhất)
    const id = q('id'), m = /^\d{8}-\d{6}$/.test(id) ? readMeta(id) : null;
    if (!m || !ids.includes(m.projectId)) return json(res, { errors: ['Không có lần chạy này hoặc bạn không được xem'] }, 404);
    if (m.projectId !== project?.id) return json(res, { errors: ['Lần chạy này thuộc dự án khác, hãy đổi dự án ở thanh trên cùng rồi mở lại'] }, 404);
    return json(res, { run: withTests(m) });
  }
  if (req.method === 'GET' && p === '/api/compare') { // so sánh 2 lần chạy xong, cùng dự án và môi trường; server tự xếp cũ → mới
    const get = (id) => { const m = /^\d{8}-\d{6}$/.test(id) ? readMeta(id) : null; return m && m.projectId === project?.id && m.status !== 'running' ? withTests(m) : null; };
    const x = get(q('a')), y = get(q('b'));
    if (!x || !y || x.id === y.id) return json(res, { errors: ['Chọn 2 lần chạy khác nhau, đã chạy xong, thuộc dự án đang chọn'] }, 400);
    if (x.envId !== y.envId) return json(res, { errors: [`Hai lần chạy khác môi trường (${x.envName} và ${y.envName}), không so sánh được`] }, 400);
    const [older, newer] = x.startedAt <= y.startedAt ? [x, y] : [y, x];
    return json(res, { older: { id: older.id, at: older.startedAt }, newer: { id: newer.id, at: newer.startedAt }, env: newer.envName, ...compareRuns(older, newer) });
  }
  if (req.method === 'GET' && p === '/api/dashboard') {
    if (!project) return noProject();
    const envId = q('env') === 'all' ? null : q('env') || env?.id;
    const days = Math.min(Math.max(Number(q('days')) || 30, 1), 365);
    const from = new Date(Date.now() - days * 864e5).toISOString();
    const d = dashboard(runsBetween(project.id, envId, from), await appOf(project.id)), ticketOf = ticketIndex(project.tickets);
    d.failing.forEach((t) => { t.ticket = ticketOf(t.envId, t); });
    return json(res, { ...d, failedSchedules: failedSchedules(project.schedules, project.envs, envId, from), env: envId, period: days });
  }
  if (req.method === 'GET' && p === '/api/export') {
    let runs, name;
    if (q('run')) {
      const m = /^\d{8}-\d{6}$/.test(q('run')) && readMeta(q('run'));
      runs = m && ids.includes(m.projectId) && m.status !== 'running' ? [withTests(m)] : [];
      name = `ket-qua-${q('run')}.xlsx`;
    } else if (project) {
      const [from, to] = [q('from'), q('to')];
      if (!(Date.parse(from) < Date.parse(to))) return json(res, { errors: ['Chọn khoảng ngày hợp lệ (từ ngày trước đến ngày)'] }, 400);
      runs = runsBetween(project.id, q('env') === 'all' ? null : q('env') || env?.id, from, to).filter((m) => m.status !== 'running');
      name = `ket-qua-${project.id}-${new Date().toISOString().slice(0, 10)}.xlsx`;
    }
    if (!runs?.length) return json(res, { errors: ['Không có lần chạy nào để xuất'] }, 404);
    return send(res, 200, await exportRuns(runs, await appOf(runs[0].projectId), ticketIndex(store.project(runs[0].projectId)?.tickets)), MIME['.xlsx'], name);
  }
  if (req.method === 'GET' && p.startsWith('/runs/')) {
    // chỉ phục vụ thư mục của lần chạy thuộc dự án được phép (runs/ còn chứa cấu hình đã mã hoá, khoá, file tạm)
    const id = p.split('/')[2];
    if (!/^\d{8}-\d{6}$/.test(id) || !ids.includes(readMeta(id)?.projectId)) return send(res, 404, 'Không có file');
    let f = resolve(RUNS, '.' + p.slice('/runs'.length));
    if (!f.startsWith(join(RUNS, id) + sep)) return send(res, 403, 'Không được phép');
    // trace Playwright (report/data/*.zip) chứa mật khẩu/cookie Odoo: chỉ admin hệ thống tải được, để mở trace cũ còn sót
    if (role !== 'admin' && /\.zip$/i.test(f) && f.toLowerCase().startsWith((join(RUNS, id, 'report', 'data') + sep).toLowerCase())) return send(res, 403, 'Không được phép');
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    return existsSync(f) ? sendFile(res, f) : send(res, 404, 'Không có file');
  }
  if (req.method === 'POST' && p === '/api/stop') {
    const m = current.id && readMeta(current.id);
    if (!m || m.projectId !== project?.id) return json(res, { errors: ['Không có lần chạy nào đang diễn ra trong dự án này'] }, 404);
    if (!current.proc.stoppedBy) stopRun(session.user);
    return json(res, { id: current.id });
  }
  if (req.method === 'POST' && p === '/api/run') {
    if (current.id) return json(res, { errors: ['Đang có lần chạy khác'] }, 409);
    if (!project) return noProject();
    if (q('retry')) { // chạy lại các kịch bản lỗi của 1 lần chạy, trên đúng môi trường của lần đó, với phiên bản kịch bản hiện tại
      const from = q('retry'), m = /^\d{8}-\d{6}$/.test(from) ? readMeta(from) : null;
      if (!m || m.projectId !== project.id || m.status === 'running') return json(res, { errors: ['Không có lần chạy đã xong này trong dự án đang chọn'] }, 404);
      const target = project.envs.find((e) => e.id === m.envId);
      if (!target) return json(res, { errors: [`Môi trường "${m.envName}" của lần chạy này đã bị xoá nên không chạy lại được`] }, 400);
      const c = store.conn(target);
      if (!c.odooUrl || !c.odooUser || !c.odooPassword) return json(res, { errors: [`Môi trường "${target.name}" chưa đủ thông tin kết nối Odoo`] }, 400);
      const { files, gone, titles, cases } = retryFiles(withTests(m), (f) => existsSync(join(ROOT, f)));
      if (!files.length) return json(res, { errors: [gone ? `Cả ${gone} file lỗi đã bị xoá khỏi dự án, không còn gì để chạy lại` : 'Lần chạy này không có kịch bản lỗi nào'] }, 400);
      if (current.id) return json(res, { errors: ['Đang có lần chạy khác'] }, 409);
      const id = startRun(files, undefined, project, target, { retryOf: from, titles });
      if (!id) return json(res, { errors: ['Đang có lần chạy khác'] }, 409);
      return json(res, { id, files: files.length, cases, gone });
    }
    if (!conn.odooUrl || !conn.odooUser || !conn.odooPassword) return json(res, { errors: [env ? `Môi trường "${env.name}" chưa đủ thông tin: admin vào Cấu hình dự án, nhập địa chỉ, tài khoản, mật khẩu Odoo rồi bấm Lưu` : 'Dự án chưa có môi trường Odoo nào: admin vào Cấu hình dự án để thêm'] }, 400);
    const tag = q('tag');
    const files = tag ? (await listCases(project.id)).filter((c) => c.tags.includes(tag)).map((c) => c.path)
      : url.searchParams.getAll('file').map(qc).filter((f) => f && existsSync(join(ROOT, f)));
    if (current.id) return json(res, { errors: ['Đang có lần chạy khác'] }, 409);
    if (!files.length) return json(res, { errors: [tag ? `Không có kịch bản nào gắn tag @${tag}` : 'Chọn ít nhất 1 kịch bản'] }, 400);
    if (current.id) return json(res, { errors: ['Đang có lần chạy khác'] }, 409);
    const id = startRun(files, tag || undefined, project, env);
    if (!id) return json(res, { errors: ['Đang có lần chạy khác'] }, 409);
    return json(res, { id });
  }
}
