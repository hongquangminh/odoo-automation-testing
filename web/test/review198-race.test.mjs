// review #198: race blocker (runner, save, mau, asGherkin, Odoo session)
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { Readable } from 'node:stream';
import { once } from 'node:events';
import { setImmediate as turn } from 'node:timers/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.WEB_PASSWORD ??= 'x';
process.env.QC_RUN_CMD ??= 'true';
const root = fileURLToPath(new URL('../..', import.meta.url));

const pending = [];
cp.execFile = () => { throw new Error('unexpected raw execFile'); };
cp.execFile[promisify.custom] = (bin, args) => new Promise((ok, bad) => pending.push({ args, ok, bad }));
syncBuiltinESMExports();
globalThis.fetch = async () => { throw new Error('unexpected network'); };

const { RUNS } = await import('../lib/config.mjs');
const { startRun, stopRun, current, tickSchedules } = await import('../lib/runner.mjs');
const { store } = await import('../lib/store.mjs');
const { handle: casesRoute } = await import('../routes/cases.mjs');
const { handle: runsRoute } = await import('../routes/runs.mjs');
const { runDraft } = await import('../lib/ai-fix.mjs');

const target = { id: 'e', name: 'E' };
const conn = { odooUrl: 'https://odoo.invalid', odooDb: 'x', odooUser: 'x', odooPassword: 'x' };
const originalConn = store.conn;
store.conn = () => conn;
store.notifyConf = () => ({});

const base = 'Tính năng: Thử\n  Kịch bản: Thử\n    Biết lưu\n';
const withID = base.replace('  Kịch bản', '  @id:REVIEW198\n  Kịch bản');
const project = (id) => ({ id: `${id}${process.pid}`, name: id, envs: [target], tickets: [] });

const runMeta = (dir) => {
  const f = join(RUNS, dir, 'meta.json');
  if (!existsSync(f)) return null;
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; }
};
const runDirs = () => readdirSync(RUNS).filter((name) => {
  const p = join(RUNS, name);
  try { return statSync(p).isDirectory() && existsSync(join(p, 'meta.json')); } catch { return false; }
});
const runsForProject = (projectId) => runDirs().map((id) => runMeta(id)).filter((m) => m?.projectId === projectId);
const findFailedSpawnRun = (projectId) => {
  for (const id of runDirs()) {
    const m = runMeta(id);
    if (m?.projectId === projectId && m.status === 'failed' && /ERR_INVALID_ARG_VALUE/.test(m.note ?? '')) return { id, meta: m };
  }
  return null;
};

const until = async (condition) => {
  for (let i = 0; i < 120 && !condition(); i++) await turn();
  assert.ok(condition(), 'không tới điểm chờ');
};
const release = async (text = base) => {
  await until(() => pending.length);
  pending.shift().ok({ stdout: text });
};
const settle = async (promise) => {
  let finished = false;
  promise.finally(() => { finished = true; }).catch(() => {});
  for (let i = 0; i < 120 && !finished; i++) {
    while (pending.length) pending.shift().ok({ stdout: base });
    await turn();
  }
  assert.ok(finished);
  return promise;
};
const finishRun = async () => {
  if (!current.id) return;
  const p = once(current.proc.child, 'close');
  stopRun('test');
  await p;
};
const post = async (proj, p, params, data, envData) => {
  const req = Object.assign(Readable.from(data ? [Buffer.from(data)] : []), { method: 'POST' });
  const res = { writeHead(code) { this.code = code; return this; }, end(body) { this.body = JSON.parse(body); } };
  await casesRoute({ req, res, p, q: (k) => params[k], project: proj, conn, env: { data: envData }, qc: (x) => x });
  return res;
};
const postDelete = async (proj, path) => {
  const req = Object.assign(Readable.from([]), { method: 'POST' });
  const res = { writeHead(code) { this.code = code; return this; }, end(body) { this.body = JSON.parse(body); } };
  await casesRoute({ req, res, p: '/api/delete', q: (k) => (k === 'path' ? path : null), project: proj, conn, qc: (x) => x });
  return res;
};
const postRun = async (proj, tag) => {
  const url = new URL('http://local/api/run');
  url.searchParams.set('tag', tag);
  const req = { method: 'POST', url };
  const res = { writeHead(code) { this.code = code; return this; }, end(body) { this.body = JSON.parse(body); } };
  await runsRoute({
    req, res, p: '/api/run', q: (k) => (k === 'tag' ? tag : null), url,
    session: { user: 'tester' }, role: 'admin', visible: [proj], ids: [proj.id],
    project: proj, env: target, conn, qc: (x) => x, noProject: () => {},
  });
  return res;
};
const workbook = (pid) => {
  mkdirSync(join(root, 'testcases', pid), { recursive: true });
  writeFileSync(join(root, 'testcases', pid, 'a.xlsx'), 'fixture');
};
const dueSchedule = (p, overrides = {}) => {
  const v = new Date(Date.now() + 7 * 3600e3);
  const s = { id: 's', name: 'Lịch thử', enabled: true, envId: 'e', days: [v.getUTCDay()], time: v.toISOString().slice(11, 16), ...overrides };
  p.schedules = [s];
  store.db.projects = [p];
  return s;
};

const devProject = { id: 'default', name: 'Default' };
const devTarget = { id: 'dev', name: 'Dev', url: 'https://odoo.test', db: 'd', user: 'u', password: 'p' };

after(async () => {
  await finishRun();
  current.starting = false;
  store.conn = originalConn;
  store.db.projects = [];
  while (pending.length) pending.shift().ok({ stdout: base });
  globalThis.fetch = async () => { throw new Error('unexpected network'); };
});

test('startRun song song chỉ một lượt', async () => {
  const a = startRun([], undefined, devProject, devTarget);
  const b = startRun([], undefined, devProject, devTarget);
  assert.ok(a);
  assert.equal(b, null);
  await once(current.proc.child, 'close');
  await finishRun();
});

test('spawn env NUL: meta an toàn và nhả runner', () => {
  const p = project('r198spawn');
  const secret = 'DUMMY-SENSITIVE-PROBE';
  const logs = [];
  const origErr = console.error;
  console.error = (...args) => logs.push(args.join(' '));
  store.conn = () => ({ ...conn, odooPassword: `${secret}\u0000x` });
  try {
    assert.throws(() => startRun([], undefined, p, target), (e) => {
      assert.equal(e.code, 'ERR_INVALID_ARG_VALUE');
      assert.match(e.message, /ERR_INVALID_ARG_VALUE/);
      assert.doesNotMatch(e.message, new RegExp(secret));
      assert.ok(e.expose);
      return true;
    });
    assert.deepEqual(current, { id: null, proc: null, starting: false });
    const found = findFailedSpawnRun(p.id);
    assert.ok(found, 'không thấy lần chạy spawn lỗi của dự án test');
    const { id, meta } = found;
    assert.equal(meta.status, 'failed');
    assert.match(meta.note, /ERR_INVALID_ARG_VALUE/);
    assert.doesNotMatch(JSON.stringify(meta), new RegExp(secret));
    assert.doesNotMatch(logs.join(''), new RegExp(secret));
    const logPath = join(RUNS, id, 'log.txt');
    if (existsSync(logPath)) assert.doesNotMatch(readFileSync(logPath, 'utf8'), new RegExp(secret));
    rmSync(join(RUNS, id), { recursive: true, force: true });
  } finally {
    console.error = origErr;
    store.conn = () => conn;
  }
});

test('runDraft spawn đồng bộ: ném mã lỗi, không unhandledRejection', async () => {
  const unhandled = [];
  const onUR = (e) => unhandled.push(e.code);
  process.on('unhandledRejection', onUR);
  store.conn = () => ({ ...conn, odooPassword: 'dummy\u0000invalid' });
  let observed;
  try {
    try {
      await runDraft({ project: project('r198ai'), env: target, jobId: 'r198ai-throw', text: base, names: ['Thử'], stopped: () => false, deadline: Date.now() + 500, onProgress: () => {} });
      observed = 'resolved';
    } catch (e) {
      observed = e.code;
    }
    await turn();
    assert.deepEqual([observed, unhandled], ['ERR_INVALID_ARG_VALUE', []]);
    assert.ok(!existsSync(join(root, 'features/_aifix/r198ai-throw.feature')));
  } finally {
    process.off('unhandledRejection', onUR);
    store.conn = () => conn;
  }
});

test('tickSchedules: markSchedule running rồi close child', async () => {
  const p = project('r198tick');
  dueSchedule(p);
  mkdirSync(join(root, 'features', p.id), { recursive: true });
  writeFileSync(join(root, 'features', p.id, 'a.feature'), base);
  const orig = store.markSchedule;
  const marks = [];
  store.markSchedule = (pid, id, patch) => { marks.push(patch); return orig(pid, id, patch); };
  try {
    tickSchedules();
    await until(() => current.id);
    assert.equal(marks[0]?.last?.status, 'running');
    await once(current.proc.child, 'close');
    await until(() => !current.id);
    assert.ok(marks.length >= 1);
  } finally {
    store.markSchedule = orig;
    await finishRun();
    rmSync(join(root, 'features', p.id), { recursive: true, force: true });
  }
});

test('tickSchedules: lỗi async không unhandledRejection', async () => {
  const bad = [];
  const onUR = (e) => bad.push(e);
  process.on('unhandledRejection', onUR);
  const snap = store.db.projects;
  const p = project('r198ur');
  dueSchedule(p);
  mkdirSync(join(root, 'features', p.id), { recursive: true });
  writeFileSync(join(root, 'features', p.id, 'a.feature'), base);
  const orig = store.markSchedule;
  store.markSchedule = () => { throw new Error('disk full'); };
  let errLogged = false;
  const origErr = console.error;
  console.error = (...args) => { errLogged = true; origErr(...args); };
  tickSchedules();
  await until(() => errLogged);
  console.error = origErr;
  store.markSchedule = orig;
  store.db.projects = snap;
  process.off('unhandledRejection', onUR);
  assert.equal(bad.length, 0);
  rmSync(join(root, 'features', p.id), { recursive: true, force: true });
});

for (const kind of ['upload', 'editor', 'template']) {
  test(`${kind}: runner sau validate → 409, không ghi`, async () => {
    await finishRun();
    while (pending.length) pending.shift().ok({ stdout: base });
    store.db.projects = [];
    const p = project(`r198-${kind}`);
    let response, path;
    try {
      if (kind === 'upload') {
        path = join(root, 'testcases', p.id, 'probe.xlsx');
        response = post(p, '/api/upload', { name: 'probe.xlsx' }, 'fake xlsx');
        await turn();
        await until(() => pending.length);
        assert.ok(startRun([], undefined, p, target));
        await release();
      } else if (kind === 'editor') {
        workbook(p.id);
        path = join(root, 'features', p.id, 'probe.feature');
        response = post(p, '/api/save', { path: `features/${p.id}/probe.feature` }, withID);
        await turn();
        await until(() => pending.length);
        assert.ok(startRun([], undefined, p, target));
        await release();
      } else {
        path = join(root, 'features', p.id, 'ban-hang-bao-gia.feature');
        response = post(p, '/api/template/use', { id: 'ban-hang/bao-gia' });
        assert.ok(await new Promise((ok) => queueMicrotask(() => ok(startRun([], undefined, p, target)))));
      }
      const r = await settle(response);
      assert.ok(current.id);
      assert.deepEqual([r.code, existsSync(path)], [409, false]);
    } finally {
      await finishRun();
      rmSync(join(root, 'features', p.id), { recursive: true, force: true });
      rmSync(join(root, 'testcases', p.id), { recursive: true, force: true });
    }
  });
}

test('xoá lịch lúc đọc Excel → không sinh run', async () => {
  const p = project('r198-sch-del');
  dueSchedule(p);
  workbook(p.id);
  try {
    tickSchedules();
    await until(() => pending.length);
    store.deleteSchedule(p.id, 's');
    await release();
    await turn();
    assert.equal(runsForProject(p.id).length, 0);
  } finally {
    await finishRun();
    rmSync(join(root, 'testcases', p.id), { recursive: true, force: true });
  }
});

test('lịch vượt grace lúc đọc Excel → không sinh run', async () => {
  const p = project('r198-sch-grace');
  const realNow = Date.now;
  const clock = Date.parse('2026-11-18T01:00:00Z');
  Date.now = () => clock;
  dueSchedule(p, { time: '05:00' });
  workbook(p.id);
  try {
    tickSchedules();
    await until(() => pending.length);
    Date.now = () => clock + 60_000;
    await release();
    await turn();
    assert.equal(runsForProject(p.id).length, 0);
  } finally {
    Date.now = realNow;
    await finishRun();
    rmSync(join(root, 'testcases', p.id), { recursive: true, force: true });
  }
});

test('writeCase lưu xlsx: chỉ một spawn converter', async () => {
  const pid = `r198one${process.pid}`;
  const path = `testcases/${pid}/z.xlsx`;
  const { save } = await import(`../lib/cases.mjs?one-${Date.now()}`);
  const saveP = save(path, Buffer.from('fake'), conn);
  await until(() => pending.length);
  assert.equal(pending.length, 1);
  await release(base);
  const r = await saveP;
  assert.equal(r.errors.length, 0);
  assert.equal(pending.length, 0);
  rmSync(join(root, 'testcases', pid), { recursive: true, force: true });
});

test('save: runner đang starting → 409', async () => {
  current.starting = true;
  try {
    const { save, SAVE_BUSY } = await import('../lib/cases.mjs');
    const r = await save(`features/r198st${process.pid}/a.feature`, Buffer.from(base), conn);
    assert.deepEqual(r.errors, [SAVE_BUSY]);
    assert.ok(!existsSync(join(root, `features/r198st${process.pid}`)));
  } finally {
    current.starting = false;
  }
});

test('list race: xoá file sau khi list, giữ converter file còn lại', async () => {
  await finishRun();
  const p = project('r198-listdel');
  const dir = join(root, 'testcases', p.id);
  const aPath = `testcases/${p.id}/a.xlsx`;
  const bPath = `testcases/${p.id}/b.xlsx`;
  mkdirSync(dir, { recursive: true });
  const ghSmoke = base.replace('  Kịch bản', '  @smoke\n  Kịch bản');
  const ghOther = base.replace('  Kịch bản', '  @other\n  Kịch bản');
  writeFileSync(join(root, aPath), 'x');
  writeFileSync(join(root, bPath), 'x');
  store.db.projects = [p];
  const response = postRun(p, 'smoke');
  await until(() => pending.length);
  pending.shift().ok({ stdout: ghSmoke });
  await until(() => pending.length);
  await postDelete(p, aPath);
  pending.shift().ok({ stdout: ghOther });
  const r = await settle(response);
  assert.equal(r.code, 400);
  assert.equal(runsForProject(p.id).length, 0);
  assert.ok(!existsSync(join(root, aPath)));
  rmSync(dir, { recursive: true, force: true });
});

test('POST /api/run tag: runner sau listCases → 409', async () => {
  await finishRun();
  const p = project('r198-runtag');
  workbook(p.id);
  store.db.projects = [p];
  const gh = base.replace('  Kịch bản', '  @smoke\n  Kịch bản');
  const response = postRun(p, 'smoke');
  await turn();
  await until(() => pending.length);
  assert.ok(startRun([], undefined, p, target));
  await release(gh);
  const r = await settle(response);
  await finishRun();
  assert.equal(r.code, 409);
  rmSync(join(root, 'testcases', p.id), { recursive: true, force: true });
});

test('đổi tag lúc đọc Excel: lịch dùng tag mới', async () => {
  const p = project('r198-retag');
  p.envs.push({ id: 'e2', name: 'E2' });
  const s = dueSchedule(p, { tag: 'old' });
  workbook(p.id);
  const starts = [];
  const orig = store.markSchedule;
  store.markSchedule = (pid, id, patch) => { starts.push(patch); return orig(pid, id, patch); };
  try {
    tickSchedules();
    await until(() => pending.length);
    store.saveSchedule(p.id, { ...s, envId: 'e2', tag: 'new' });
    await release(base.replace('  Kịch bản', '  @new\n  Kịch bản'));
    await turn();
    assert.ok(current.id);
    const meta = JSON.parse(readFileSync(join(RUNS, current.id, 'meta.json'), 'utf8'));
    assert.deepEqual([meta.envId, meta.tag], ['e2', 'new']);
    assert.equal(starts[0]?.last?.status, 'running');
  } finally {
    await finishRun();
    store.markSchedule = orig;
    rmSync(join(root, 'testcases', p.id), { recursive: true, force: true });
  }
});

test('lịch xoá khi danh sách rỗng → không markSchedule', async () => {
  const p = project('r198-sch-empty');
  dueSchedule(p, { tag: 'absent' });
  workbook(p.id);
  const mark = store.markSchedule;
  let marks = 0;
  store.markSchedule = (...args) => { marks++; return mark(...args); };
  try {
    tickSchedules();
    await until(() => pending.length);
    store.deleteSchedule(p.id, 's');
    await release();
    await turn();
    assert.equal(marks, 0);
  } finally {
    store.markSchedule = mark;
    await finishRun();
    rmSync(join(root, 'testcases', p.id), { recursive: true, force: true });
  }
});

test('save đồng thời: @id trùng chỉ một file được lưu', async () => {
  const pid = 'r198save';
  const dir = join(root, 'features', pid);
  mkdirSync(dir, { recursive: true });
  const text = (n) => `Tính năng: ${n}\n  @id:SAVE198\n  Kịch bản: ${n}\n    Biết lưu\n`;
  const { save } = await import('../lib/cases.mjs');
  const [a, b] = await Promise.all([
    save(`features/${pid}/a.feature`, Buffer.from(text('A')), conn),
    save(`features/${pid}/b.feature`, Buffer.from(text('B')), conn),
  ]);
  assert.equal([a, b].filter((r) => !r.errors.length).length, 1);
  assert.ok([a, b].some((r) => r.errors.some((e) => e.includes('@id:SAVE198'))));
  rmSync(dir, { recursive: true, force: true });
});

test('bộ mẫu đồng thời: hai file đích khác nhau', async () => {
  const pid = 'r198tpl';
  const dir = join(root, 'features', pid);
  mkdirSync(dir, { recursive: true });
  const { saveTemplate } = await import('../lib/cases.mjs');
  const [a, b] = await Promise.all([
    saveTemplate(root, 'kho/nhap-kho', pid, conn),
    saveTemplate(root, 'kho/nhap-kho', pid, conn),
  ]);
  assert.equal(a.errors.length, 0);
  assert.equal(b.errors.length, 0);
  assert.notEqual(a.path, b.path);
  assert.ok(existsSync(join(root, a.path)));
  assert.ok(existsSync(join(root, b.path)));
  rmSync(dir, { recursive: true, force: true });
});

test('mau.xlsx: execFile lỗi → handler ném', async () => {
  const fail = new Error('sinh lỗi mẫu');
  const prev = cp.execFile[promisify.custom];
  cp.execFile[promisify.custom] = () => Promise.reject(fail);
  syncBuiltinESMExports();
  const { handle } = await import(`../routes/static.mjs?v5-${Date.now()}`);
  const res = { destroyed: false, on() { return res; }, writeHead() { return res; }, end() {} };
  let err;
  try {
    await handle({ req: { method: 'GET' }, res, p: '/mau.xlsx' });
  } catch (e) {
    err = e;
  } finally {
    cp.execFile[promisify.custom] = prev;
    syncBuiltinESMExports();
  }
  assert.equal(err?.message, 'sinh lỗi mẫu');
});

test('asGherkin đồng thời: một tiến trình', async () => {
  const rel = 'testcases/r198dup/t.xlsx';
  const full = join(root, rel);
  mkdirSync(join(root, 'testcases/r198dup'), { recursive: true });
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Scenario');
  sheet.addRow(['Bước', 'Hành động', 'Đối tượng', 'Giá trị']);
  sheet.addRow([1, 'Lưu', '', '']);
  writeFileSync(full, Buffer.from(await wb.xlsx.writeBuffer()));
  const { asGherkin } = await import('../lib/cases.mjs');
  const gh = 'Tính năng: T\n  Kịch bản: A\n    Biết lưu\n';
  const jobs = [asGherkin(rel)];
  await turn();
  jobs.push(asGherkin(rel));
  await until(() => pending.length);
  assert.equal(pending.length, 1);
  pending.shift().ok({ stdout: gh });
  await Promise.all(jobs);
  assert.equal(pending.length, 0);
  while (pending.length) pending.shift().ok({ stdout: gh });
  rmSync(join(root, 'testcases/r198dup'), { recursive: true, force: true });
});

test('Odoo hết phiên đồng thời: một lần đăng nhập lại', async () => {
  const s = { odooUrl: 'odoo.test', odooDb: 'db', odooUser: 'u', odooPassword: 'p' };
  let auth = 0, calls = 0;
  globalThis.fetch = async (url, opts = {}) => {
    const path = new URL(url, 'https://odoo.test').pathname;
    if (path === '/web/session/authenticate') {
      auth++;
      return { headers: new Headers([['set-cookie', `session_id=s${auth}; Path=/`]]), json: async () => ({ result: { uid: 1, user_context: { lang: 'vi_VN' } } }) };
    }
    if (path.includes('/web/dataset/call_kw/')) {
      calls++;
      if (calls <= 2) return { headers: new Headers(), json: async () => ({ error: { code: 100 } }) };
      return { headers: new Headers(), json: async () => ({ result: [] }) };
    }
    const p = opts.body && JSON.parse(opts.body).params;
    return { headers: new Headers(), json: async () => ({ result: p ? [] : {} }) };
  };
  const { client } = await import(`../lib/odoo-labels.mjs?sess-${Date.now()}`);
  const odoo = client(s);
  await Promise.all([odoo.kw('product.product', 'name_search', { name: '', limit: 1 }), odoo.kw('product.product', 'name_search', { name: '', limit: 1 })]);
  assert.equal(auth, 2);
  globalThis.fetch = async () => { throw new Error('unexpected network'); };
});