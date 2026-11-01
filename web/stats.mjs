// Thống kê từ meta.json của các lần chạy: lịch sử theo file / kịch bản, cờ chập chờn, số liệu dashboard.
// Mọi hàm nhận danh sách lần chạy MỚI NHẤT TRƯỚC, mỗi lần chạy có `tests` (xem results.mjs).
const TZ = 'Asia/Ho_Chi_Minh'; // shortcut: múi giờ cố định cho ngày trên dashboard/Excel, cần cấu hình được khi có khách ngoài Việt Nam
export const fmtTime = (t) => (t ? new Date(t).toLocaleString('vi-VN', { timeZone: TZ }) : '');
const day = (t) => new Date(t).toLocaleDateString('sv-SE', { timeZone: TZ }); // YYYY-MM-DD

/** Lần chạy của 1 môi trường (không có envId thì giữ tất cả): lịch sử/kết quả gần nhất phải tính theo môi trường đang chọn, không trộn kết quả của môi trường khác */
export const forEnv = (runs, envId) => (envId ? runs.filter((m) => m.envId === envId) : runs);

const passedLike = (s) => s === 'passed' || s === 'flaky'; // flaky = đạt ở lần chạy lại

/** ID ổn định của kịch bản (tag @id:… trên dòng Kịch bản; tags trong kết quả đã bỏ @), không có thì undefined */
export const caseId = (t) => t.tags?.findLast((x) => x.startsWith('id:'))?.slice(3) || undefined;
/** Khóa ghép kịch bản giữa các lần chạy: theo ID nếu có (đổi tên/chuyển file vẫn giữ liên kết), không thì theo file + tên */
const caseKey = (t) => (caseId(t) ? JSON.stringify([caseId(t)]) : JSON.stringify([t.file, t.title]));

/**
 * So sánh 2 lần chạy hoàn tất (a cũ hơn b) theo ID kịch bản, hoặc (file, tên kịch bản) nếu chưa gắn @id:
 * shortcut: lần chạy đầu tiên sau khi mới gắn @id chưa ghép được với lần chạy trước đó (khóa khác), hết sau 1 lần chạy.
 * đạt→lỗi = mới, lỗi→đạt = đã hết, lỗi→lỗi = còn lỗi, đạt→đạt = không đổi.
 * Thiếu ở 1 bên hoặc bị bỏ qua thì chưa đủ dữ liệu: không tự coi là đã hết lỗi.
 */
export function compareRuns(a, b) {
  const index = (m) => new Map((m.tests || []).map((t) => [caseKey(t), t]));
  const ia = index(a), ib = index(b);
  const out = { new: [], fixed: [], still: [], same: 0, unknown: [] };
  for (const key of new Set([...ia.keys(), ...ib.keys()])) {
    const x = ia.get(key), y = ib.get(key), t = y || x;
    const item = { file: t.file, title: t.title, step: y?.step, error: y?.error };
    if (!x || !y) out.unknown.push({ ...item, reason: x ? 'Không có trong lần chạy sau' : 'Không có trong lần chạy trước' });
    else if (x.status === 'skipped' || y.status === 'skipped') out.unknown.push({ ...item, reason: 'Bị bỏ qua ở ít nhất một lần chạy' });
    else if (passedLike(x.status) && y.status === 'failed') out.new.push(item);
    else if (x.status === 'failed' && passedLike(y.status)) out.fixed.push(item);
    else if (x.status === 'failed') out.still.push(item);
    else out.same++;
  }
  return out;
}

/** Kịch bản cần chạy lại từ 1 lần chạy: các file có kịch bản lỗi và còn tồn tại, tên kịch bản lỗi theo từng file (`titles` = { file: [tên] }: trùng tên ở file khác không bị kéo theo; `cases` = số kịch bản); `gone` = số file đã bị xoá nên bị loại */
export function retryFiles(m, exists) {
  const bad = (m.tests || []).filter((t) => t.status === 'failed');
  const failed = [...new Set(bad.map((t) => t.file))];
  const files = failed.filter(exists);
  const kept = bad.filter((t) => files.includes(t.file));
  return { files, gone: failed.length - files.length, titles: Object.fromEntries(files.map((f) => [f, [...new Set(kept.filter((t) => t.file === f).map((t) => t.title))]])), cases: kept.length };
}

/** Chập chờn: có lần chỉ đạt ở lần chạy lại, hoặc đổi qua lại đạt ↔ lỗi từ 2 lần trở lên (lỗi rồi sửa xong thì không tính) */
export function isFlaky(h) {
  const flips = h.filter((x, i) => i && (x.status === 'failed') !== (h[i - 1].status === 'failed')).length;
  return h.some((x) => x.status === 'flaky') || flips >= 2;
}

/** n lần chạy gần nhất (cũ → mới) của từng file và từng kịch bản trong file: { [file]: { h, flaky, scenarios: { [tiêu đề]: { h, flaky } } } } */
export function histories(runs, n = 10) {
  const out = {};
  const push = (e, run, status) => { if (e.h.length < n) e.h.push({ id: run.id, at: run.startedAt, status }); };
  for (const m of runs) {
    const byFile = {};
    for (const t of m.tests || []) {
      if (t.status === 'skipped') continue;
      const f = (out[t.file] ||= { h: [], scenarios: {} });
      push((f.scenarios[t.title] ||= { h: [] }), m, t.status);
      (byFile[t.file] ||= []).push(t.status);
    }
    for (const [file, st] of Object.entries(byFile)) push(out[file], m, st.includes('failed') ? 'failed' : st.includes('flaky') ? 'flaky' : 'passed');
  }
  for (const f of Object.values(out)) {
    f.h.reverse(); f.flaky = isFlaky(f.h);
    for (const s of Object.values(f.scenarios)) { s.h.reverse(); s.flaky = isFlaky(s.h); }
  }
  return out;
}

/** Lịch sử từng kịch bản qua các lần chạy (cũ → mới), ghép theo caseKey (ID nếu có) thay vì file + tên: { [caseKey]: { h, flaky } } */
function caseHistories(runs, n = 10) {
  const out = {};
  for (const m of runs) for (const t of m.tests || []) {
    if (t.status === 'skipped') continue;
    const e = (out[caseKey(t)] ||= { h: [] });
    if (e.h.length < n) e.h.push({ id: m.id, at: m.startedAt, status: t.status });
  }
  for (const e of Object.values(out)) { e.h.reverse(); e.flaky = isFlaky(e.h); }
  return out;
}

const pct = (a, b) => (b ? Math.round((100 * a) / b) : null);

/** Dashboard của các lần chạy đã lọc theo dự án/môi trường/thời gian; appOf(file) → phân hệ Odoo */
export function dashboard(runs, appOf) {
  const finished = runs.filter((m) => m.tests?.length);
  const byEnv = {}; // lịch sử và "kết quả mới nhất" tính riêng từng môi trường: kết quả đạt ở Dev không được che lỗi ở UAT khi xem tất cả môi trường
  for (const m of finished) (byEnv[m.envId] ||= []).push(m);
  const hist = Object.fromEntries(Object.entries(byEnv).map(([e, rs]) => [e, caseHistories(rs, 10)]));
  const seen = new Set();
  const latest = []; // kết quả mới nhất của từng kịch bản (finished đã mới nhất trước)
  const days = {}, mods = {};
  let passed = 0, failed = 0, flaky = 0;
  for (const m of finished) for (const t of m.tests) {
    if (t.status === 'skipped') continue;
    const bad = t.status === 'failed';
    const d = (days[day(m.startedAt)] ||= { day: day(m.startedAt), passed: 0, failed: 0 });
    const mod = (mods[appOf(t.file)] ||= { app: appOf(t.file), passed: 0, failed: 0 });
    bad ? (failed++, d.failed++, mod.failed++) : (passed++, d.passed++, mod.passed++);
    if (t.status === 'flaky') flaky++;
    const key = `${m.envId}\0${caseKey(t)}`;
    if (!seen.has(key)) { seen.add(key); latest.push({ ...t, runId: m.id, envId: m.envId, at: m.startedAt, app: appOf(t.file) }); }
  }
  const flakyList = latest.filter((t) => hist[t.envId]?.[caseKey(t)]?.flaky).map((t) => ({ file: t.file, title: t.title, envId: t.envId, h: hist[t.envId][caseKey(t)].h }));
  // Lỗi mới = lần chạy trước (trong khoảng đang xem) đạt; lặp lại = lần trước cũng lỗi; chưa có lần trước thì không khẳng định là mới
  const trend = (t) => {
    const h = hist[t.envId]?.[caseKey(t)]?.h ?? [];
    let streak = 0;
    for (let i = h.length - 1; i >= 0 && h[i].status === 'failed'; i--) streak++;
    return { trend: h.length < 2 ? 'unknown' : h.at(-2).status === 'failed' ? 'repeat' : 'new', streak };
  };
  const rank = { new: 0, unknown: 1, repeat: 2 };
  const failing = latest.filter((t) => t.status === 'failed').map(({ file, title, tags, step, error, runId, envId, at }) => ({ file, title, tags, step, error, runId, envId, at, ...trend({ file, title, tags, envId }) }))
    .sort((x, y) => rank[x.trend] - rank[y.trend]); // sort ổn định: cùng loại giữ thứ tự mới nhất trước
  const failingByApp = latest.filter((t) => t.status === 'failed').reduce((o, t) => ({ ...o, [t.app]: (o[t.app] || 0) + 1 }), {});
  return {
    runs: runs.filter((m) => m.status !== 'running').length,
    passRate: pct(passed, passed + failed), passed, failed, flaky, scenarios: latest.length,
    days: Object.values(days).sort((a, b) => a.day.localeCompare(b.day)),
    modules: Object.values(mods).map((x) => ({ ...x, rate: pct(x.passed, x.passed + x.failed), failing: failingByApp[x.app] || 0 })).sort((a, b) => a.app.localeCompare(b.app)),
    failing, flakyList, failingTrend: { new: failing.filter((t) => t.trend === 'new').length, repeat: failing.filter((t) => t.trend === 'repeat').length, unknown: failing.filter((t) => t.trend === 'unknown').length },
    recent: runs.slice(0, 10).map(({ id, startedAt, envName, tag, files, status, stats }) => ({ id, startedAt, envName, tag, files: files?.length, status, stats })),
  };
}

/** Lịch chạy có lần gần nhất thất bại (chạy lỗi hoặc không chạy được) trong khoảng [from, …) và đúng môi trường (null = tất cả) */
export function failedSchedules(schedules = [], envs = [], envId, from) {
  return schedules
    .filter((s) => s.last?.status === 'failed' && (!from || s.last.at >= from) && (!envId || s.envId === envId))
    .map((s) => ({ id: s.id, name: s.name, envName: envs.find((e) => e.id === s.envId)?.name ?? '(đã xoá)', at: s.last.at, runId: s.last.runId, note: s.last.note }))
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** Tra link ticket (project.tickets) theo môi trường + kịch bản `t` ({ file, title, tags }): theo ID kịch bản nếu có, rồi theo file + tên (ticket gắn trước khi có @id); không có thì undefined */
export function ticketIndex(tickets = []) {
  const key = (...a) => JSON.stringify(a);
  const map = new Map(tickets.map((t) => [t.caseId ? key(t.envId, t.caseId) : key(t.envId, t.file, t.title), t.url]));
  return (envId, t) => (caseId(t) && map.get(key(envId, caseId(t)))) || map.get(key(envId, t.file, t.title));
}
