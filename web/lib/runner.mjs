// Chạy test (một lần một lượt), dừng, và chạy theo lịch.
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, RUNS } from './config.mjs';
import { escapeRegex } from './http.mjs';
import { listCases } from './cases.mjs';
import { writeMeta, withResults } from './runs.mjs';
import { dueSlot, runMessage, sendNotify } from './schedule.mjs';
import { ticketIndex } from './stats.mjs';
import { store } from './store.mjs';

// Lệnh chạy test (nhận bộ lọc file qua "$@"); QC_RUN_CMD chỉ để test tự động thay bằng lệnh giả, không cần Odoo
const RUN_CMD = process.env.QC_RUN_CMD || 'npm run pretest --silent && npx playwright test --project=qc --reporter=list,html,json,./web/lib/progress-reporter.mjs "$@"';
// Tiến trình test chỉ nhận biến môi trường cần thiết, không nhận WEB_PASSWORD, ADMIN_PASSWORD, SECRET_KEY, khoá AI của server
const CHILD_ENV = /^(PATH|HOME|USER|SHELL|LANG|TZ|TMPDIR|CI|FORCE_COLOR|(NODE|PLAYWRIGHT|ODOO|QC|LC|NPM|npm)_.*|(HTTPS?|NO|ALL)_PROXY|(https?|no|all)_proxy|SSL_CERT_.*)$/;
export const childEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => CHILD_ENV.test(k)));
/** Lần chạy hiện tại: id + tiến trình test của nó ({ child, stoppedBy }; nút Dừng ngắt nhóm tiến trình này). Chạy lần lượt vì dùng chung 1 tài khoản Odoo */
export const current = { id: null, proc: null, starting: false };

export const spawnFailNote = (e) => `Không chạy được${e?.code ? ` (${e.code})` : ''}`;
export const spawnRunError = (e) => Object.assign(new Error(spawnFailNote(e)), { expose: true, status: 500, code: e?.code });

/** Không có result.json = lỗi trước khi chạy test (cấu hình, chuyển Excel...): lấy dòng lỗi cuối trong log để QC biết lý do */
function logReason(log) {
  try {
    const raw = readFileSync(log, 'utf8');
    if (/[\x00]|(ODOO|WEB|ADMIN|SECRET)_PASSWORD|PASSWORD=/i.test(raw)) return spawnFailNote({ code: 'LOG_SENSITIVE' });
    const lines = raw.split('\n').map((l) => l.trim()).filter((l) => /error|lỗi|thiếu/i.test(l) && !l.startsWith('at '));
    return lines.length ? `Không chạy được: ${lines.at(-1).replace(/^\w*Error: /, '')}` : undefined;
  } catch { return undefined; }
}

/** `internal` = lần chạy thử của "AI sửa và chạy thử": không hiện trong lịch sử/thống kê của QC; `by` = ghi chú ai bấm chạy (lịch); `titles` = { file: [tên kịch bản] }: chỉ chạy các kịch bản này của từng file (chạy lại lỗi); `onDone(meta)` gọi sau khi lần chạy kết thúc */
export function startRun(files, tag, project, target, { by, retryOf, titles, internal, onDone } = {}) {
  if (current.id || current.starting) return null;
  current.starting = true;
  let id, dir;
  try {
  for (let at = Date.now(); ; at += 1000) {
    id = new Date(at).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    dir = join(RUNS, id);
    try { mkdirSync(dir); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  const meta = { id, projectId: project.id, envId: target.id, envName: target.name, files, tag, status: 'running', startedAt: new Date().toISOString(), ...(by && { by }), ...(retryOf && { retryOf }), ...(internal && { internal }) };
  writeMeta(id, meta);
  current.id = id;
  // Lọc theo file spec sinh ra trong .features-gen/; Excel được chuyển thành features/_excel/<tên>.feature
  const spec = (f) => escapeRegex(f.endsWith('.xlsx') ? `features/_excel/${f.slice('testcases/'.length, -'.xlsx'.length)}.feature` : f) + '\\.spec';
  const filters = files.map(spec);
  if (tag) filters.push('--grep', `@${escapeRegex(tag)}(?![^\\s])`); // chỉ chạy kịch bản có đúng tag này
  // Playwright so --grep với "dự án …/.features-gen/<file>.spec.js tính-năng [@tag] tên-kịch-bản [@tag…]" nối bằng dấu cách:
  // ghép từng file với tên kịch bản lỗi của chính file đó (kịch bản trùng tên đã đạt ở file khác không chạy lại), neo tên ở cuối (trước các tag)
  // shortcut: kịch bản có tên kết thúc bằng " <tên lỗi>" trong cùng file cũng chạy theo (chạy thừa, không bỏ sót); cần lọc theo vị trí nếu thành vấn đề
  if (titles) filters.push('--grep', `\\.features-gen/(?:${Object.entries(titles).map(([f, ts]) => `${spec(f)}\\.js .* (?:${ts.map(escapeRegex).join('|')})`).join('|')})(?: @\\S+)*$`);
  const log = createWriteStream(join(dir, 'log.txt'));
  const s = store.conn(target);
  let child;
  try {
    child = spawn('sh', ['-c', RUN_CMD, 'sh', ...filters], {
      cwd: ROOT, detached: true, // nhóm tiến trình riêng để Dừng ngắt được cả npm/playwright/trình duyệt
      env: {
        ...childEnv(),
        ODOO_URL: s.odooUrl, ODOO_DB: s.odooDb, ODOO_USER: s.odooUser, ODOO_PASSWORD: s.odooPassword, ODOO_ROLES: JSON.stringify(s.odooRoles), ODOO19E_DB: '', // không để biến cũ của server lẫn sang môi trường khác
        CI: '1', FORCE_COLOR: '0',
        PLAYWRIGHT_HTML_OUTPUT_DIR: join(dir, 'report'), PLAYWRIGHT_HTML_OPEN: 'never',
        PLAYWRIGHT_JSON_OUTPUT_NAME: join(dir, 'result.json'), QC_PROGRESS_FILE: join(dir, 'progress.json'),
      },
    });
  } catch (e) {
    log.destroy();
    writeMeta(id, { ...meta, status: 'failed', finishedAt: new Date().toISOString(), note: spawnFailNote(e) });
    throw spawnRunError(e);
  }
  current.proc = { child };
  let spawnError;
  child.once('error', (e) => { spawnError = e; });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  child.on('close', (code) => {
    log.end();
    let final;
    try {
      const stoppedBy = current.proc?.stoppedBy;
      const done = withResults({ ...meta, status: stoppedBy ? 'stopped' : code === 0 ? 'passed' : 'failed', finishedAt: new Date().toISOString() });
      final = stoppedBy ? { ...done, note: `Đã dừng bởi ${stoppedBy}${done.tests ? `, ${done.tests.filter((t) => t.status !== 'skipped').length} kịch bản đã chạy xong trước khi dừng` : ''}` }
        : done.tests ? done : { ...done, note: spawnError ? spawnFailNote(spawnError) : logReason(join(dir, 'log.txt')) };
      writeMeta(id, final);
    } catch (e) {
      console.error(`Ghi kết quả lần chạy ${id} lỗi:`, e);
      final = { ...meta, status: 'failed', finishedAt: new Date().toISOString(), note: `Không ghi được kết quả lần chạy${e?.code ? ` (${e.code})` : ''}` };
    } finally {
      current.id = current.proc = null; // nhả bận trước khi gọi onDone để callback chạy lần kế tiếp không thấy bận
    }
    try { onDone?.(final); } // luôn gọi 1 lần: AI sửa và lịch đang chờ kết quả để không treo
    catch (e) { console.error(`Xử lý kết quả lần chạy ${id} lỗi:`, e); } // callback lỗi (vd ghi lịch ENOSPC) không được làm sập server
  });
  return id;
  } catch (e) {
    current.id = current.proc = null;
    throw e;
  } finally {
    current.starting = false;
  }
}

/** Dừng lần chạy đang diễn ra: SIGINT cho Playwright kịp ghi báo cáo phần đã chạy, 15 giây sau còn sống thì ngắt hẳn cả nhóm tiến trình */
export function stopRun(by) {
  const { child } = current.proc;
  current.proc.stoppedBy = by;
  const kill = (sig) => { try { process.kill(-child.pid, sig); } catch {} };
  kill('SIGINT');
  setTimeout(() => current.proc?.child === child && kill('SIGKILL'), 15_000).unref();
}

const aliveCasePaths = (paths) => paths.filter((f) => existsSync(join(ROOT, f)));

/** Chạy theo lịch: kiểm tra mỗi 30 giây, đến giờ mà đang có lần chạy khác thì đợi (tối đa GRACE_MIN phút) vì dùng chung 1 tài khoản Odoo */
async function runSchedule(p, s, key, skipNote) {
  if (!skipNote) {
    const fp = store.project(p.id);
    const fs = fp?.schedules?.find((x) => x.id === s.id);
    if (!fp || !fs?.enabled) return;
    const due0 = dueSlot(fs);
    if (!due0 || due0.key !== key || due0.expired) return;
  }
  const listed = skipNote ? null : await listCases(p.id);
  const freshP = skipNote ? p : store.project(p.id);
  const freshS = skipNote ? s : freshP?.schedules?.find((x) => x.id === s.id);
  if (!skipNote && (!freshP || !freshS?.enabled)) return;
  const freshEnv = freshP?.envs.find((e) => e.id === freshS?.envId);
  const cfg = store.notifyConf(freshP);
  const notify = (m) => sendNotify(cfg, runMessage(m, { project: freshP, schedule: freshS, baseUrl: cfg.baseUrl, ticketOf: ticketIndex(freshP?.tickets ?? []) }))
    .then((r) => r.filter((x) => !x.ok).forEach((x) => console.error(`Gửi ${x.channel} lỗi: ${x.message}`)));
  const fail = (note) => {
    store.markSchedule(freshP.id, freshS.id, { lastKey: key, last: { at: new Date().toISOString(), status: 'failed', note } });
    return notify({ status: 'failed', envName: freshEnv?.name ?? '(đã xoá)', note });
  };
  if (skipNote) return fail(skipNote);
  const due = dueSlot(freshS);
  if (!due || due.key !== key || due.expired) return;
  const freshConn = freshEnv && store.conn(freshEnv);
  if (!freshConn?.odooUrl || !freshConn.odooUser || !freshConn.odooPassword) return fail('Môi trường chưa đủ thông tin kết nối Odoo');
  const use = aliveCasePaths(listed.filter((c) => !freshS.tag || c.tags.includes(freshS.tag)).map((c) => c.path));
  if (!use.length) return fail(freshS.tag ? `Không có kịch bản nào gắn tag @${freshS.tag}` : 'Dự án chưa có kịch bản nào');
  if (current.id || current.starting) return;
  let id;
  try {
    id = startRun(use, freshS.tag || undefined, freshP, freshEnv, {
      by: `Lịch: ${freshS.name}`,
      onDone: (m) => {
        store.markSchedule(freshP.id, freshS.id, { last: { at: m.finishedAt, runId: id, status: m.status } });
        if (m.status !== 'passed' || !freshS.onlyFail) notify(m);
      },
    });
  } catch (e) {
    return fail(e.expose ? e.message : spawnFailNote(e));
  }
  if (!id) return;
  store.markSchedule(freshP.id, freshS.id, { lastKey: key, last: { at: new Date().toISOString(), runId: id, status: 'running' } });
}
const runErr = (e) => console.error(e?.expose ? e.message : spawnFailNote(e));
export function tickSchedules() {
  for (const p of store.db.projects) for (const s of p.schedules ?? []) {
    const due = dueSlot(s);
    if (due?.expired) runSchedule(p, s, due.key, 'Bỏ qua lần chạy này: server tắt hoặc đang chạy test khác quá lâu so với giờ hẹn').catch(runErr);
    else if (due && !current.id && !current.starting) runSchedule(p, s, due.key).catch(runErr);
  }
}
