// "AI sửa và chạy thử": sau khi AI sửa kịch bản, tự chạy các kịch bản đã sửa trên môi trường đang chọn, đọc lỗi, sửa tiếp (tối đa vài lượt),
// rồi chỉ đưa cho QC bản cuối cùng kèm kết quả từng kịch bản: đạt, hay còn đỏ vì sao và QC cần làm gì.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkFeature } from '../../scripts/check-feature.mjs';
import { bare, complete, ENGINE, salvage, scenarioBlocks } from './ai-review.mjs';
import { ROOT, RUNS } from './config.mjs';
import { current, startRun, stopRun } from './runner.mjs';
import { readMeta, withTests } from './runs.mjs';
import { safeMsg } from './safe-error.mjs';

export const ROUNDS = 4; // số lượt chạy thử tối đa (lượt cuối chỉ chạy, không sửa nữa)
export const MAX_RUN = 30; // số kịch bản chạy thử tối đa mỗi lượt
export const BUDGET_MIN = Number(process.env.QC_AI_FIX_MINUTES) || 25; // tổng thời gian tối đa của một lần "AI sửa và chạy thử"
export const DIR = 'features/_aifix'; // file nháp để chạy thử; nằm ngoài features/<dự án> nên không hiện trong danh sách kịch bản

const nameOf = (blk) => /^\s*(?:Khung )?kịch bản[^:]*:\s*(.*)$/mi.exec(blk)?.[1].trim() || 'Kịch bản không tên';
const isOutline = (blk) => /^\s*khung kịch bản/mi.test(blk);
const checks = (blk) => blk.split('\n').filter((l) => /^\s*(?:(?:Biết|Khi|Thì|Và|Nhưng|\*)\s+)?kiểm tra\b/i.test(l)).length;
// lỗi thiếu giá trị lựa chọn trong dữ liệu Odoo (vd "Phân loại nhóm NCC"): sửa kịch bản không giải quyết được, QC phải thêm dữ liệu
const DATA = /Không có lựa chọn "(.+?)" cho "(.+?)"\. Các lựa chọn: (.*)/;

const SYSTEM = `Bạn là QC lead sửa kịch bản test tự động Odoo do QC (không biết code) viết bằng Gherkin tiếng Việt.
Các kịch bản dưới đây vừa được CHẠY THẬT trên Odoo và bị lỗi. Với mỗi kịch bản, đọc bước lỗi và thông báo lỗi rồi chọn một trong hai:
- action "fix": kịch bản viết sai (nhãn/nút/menu sai, thiếu bước, sai thứ tự, thiếu bước chờ hộp thoại, giá trị mong đợi sai so với thực tế Odoo...). "text" là TOÀN BỘ kịch bản đã sửa, gồm các dòng @tag, dòng "Kịch bản: <đúng tên cũ>" và mọi bước; chỉ dùng các bước hợp lệ bên dưới.
- action "give_up": lỗi do Odoo (thiếu dữ liệu/bản ghi, thiếu lựa chọn, thiếu quyền, tính năng chưa bật, Odoo báo lỗi hoặc không phản hồi), sửa kịch bản không giải quyết được. "text" để trống; "qcAction" nói QC phải làm gì (vd "Thêm giá trị X cho trường Y trong Odoo").
Quy tắc: không bỏ hay làm yếu các bước "kiểm tra" chỉ để test xanh; không đổi ý nghĩa nghiệp vụ; giữ nguyên dữ liệu đang dùng trừ khi chính nó là nguyên nhân; "reason" là 1 câu tiếng Việt dễ hiểu (nếu fix: đã đổi gì và vì sao; nếu give_up: vì sao không sửa được). Chỉ nêu điều có bằng chứng trong thông báo lỗi và danh sách nhãn thật của Odoo.
Lý do chỉ dựa vào chính thông báo lỗi (vd lỗi "radio cannot be filled" là kiểu ô không nhập được bằng bước này, không phải thiếu dữ liệu Odoo). Trả lời ngay, ngắn gọn, không cân nhắc dài: mỗi kịch bản chỉ cần chọn fix hoặc give_up theo thông báo lỗi.
${ENGINE}`;
const SCHEMA = {
  type: 'object',
  properties: {
    scenarios: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Tên kịch bản, đúng như đã cho' },
          action: { type: 'string', enum: ['fix', 'give_up'] },
          text: { type: 'string', description: 'Toàn bộ kịch bản đã sửa (khi fix), nếu không thì chuỗi rỗng' },
          reason: { type: 'string' },
          qcAction: { type: 'string', description: 'Việc QC cần làm (khi give_up), nếu không thì chuỗi rỗng' },
        },
        required: ['name', 'action', 'text', 'reason', 'qcAction'],
        additionalProperties: false,
      },
    },
  },
  required: ['scenarios'],
  additionalProperties: false,
};

/** Đọc object JSON AI trả về (chấp nhận rào ```json và chữ dẫn); lỗi thì ném để vòng lặp dừng và báo */
function parseFixes(raw) {
  const text = String(Array.isArray(raw) ? raw.map((p) => p?.text ?? '').join('') : raw ?? '').replace(/```(?:json)?/gi, '');
  for (let i = text.indexOf('{'); i !== -1; i = text.indexOf('{', i + 1)) {
    for (let j = text.lastIndexOf('}'); j > i; j = text.lastIndexOf('}', j - 1)) {
      try { const r = JSON.parse(text.slice(i, j + 1)); if (Array.isArray(r?.scenarios)) return r.scenarios; } catch { /* thử đoạn khác */ }
    }
  }
  throw new Error('AI trả lời không đúng định dạng khi sửa lỗi chạy thử');
}

/**
 * Hỏi AI sửa các kịch bản vừa chạy lỗi.
 * @param {{ name: string, block: string, step?: string, error?: string, raw?: string, history?: string[] }[]} failures
 * @returns {Promise<{ name: string, action: string, text: string, reason: string, qcAction: string }[]>}
 */
export const CALL_MS = Number(process.env.QC_AI_FIX_CALL_SECONDS) * 1000 || 100_000; // model suy luận có thể "nghĩ" mãi không ra kết quả: mỗi kịch bản tối đa chừng này mỗi lần hỏi
export async function askFixes(ai, failures, { env = '', hint = '', signal, callMs = CALL_MS } = {}) {
  const one = (f) => `Môi trường chạy thử: ${env || '(không rõ)'}\n\n### ${f.name}
\`\`\`
${f.block.trim()}
\`\`\`
Bước lỗi: ${f.step || '(không rõ)'}
Lỗi: ${f.error || '(không rõ)'}
Chi tiết kỹ thuật: ${(f.raw || '').slice(0, 800)}${f.history?.length ? `\nCác lần sửa trước vẫn lỗi: ${f.history.join(' | ')}` : ''}${hint && `\n\n${hint}`}`;
  // Hỏi riêng từng kịch bản (3 cái song song): một kịch bản làm AI nghĩ quá lâu thì không kéo theo các kịch bản khác; quá giờ thì thử lại 1 lần rồi bỏ riêng kịch bản đó
  const ask = async (f) => {
    for (let n = 0; n < 2; n++) {
      try {
        const r = parseFixes(await complete(ai, SYSTEM, SCHEMA, one(f), signal ? AbortSignal.any([signal, AbortSignal.timeout(callMs)]) : AbortSignal.timeout(callMs)));
        return r.find((x) => String(x?.name ?? '').trim() === f.name) ?? r[0];
      } catch (e) {
        if (signal?.aborted) throw e;
        if (n) return { name: f.name, action: 'give_up', text: '', reason: `AI không đọc xong lỗi này trong thời gian cho phép (${Math.round(callMs / 1000)} giây)`, qcAction: 'Bấm "AI kiểm tra" chạy lại sau, hoặc nhờ người rành Odoo xem bước lỗi.' };
      }
    }
  };
  const out = [];
  for (let i = 0; i < failures.length; i += 3) out.push(...await Promise.all(failures.slice(i, i + 3).map(ask)));
  return out.map((x) => ({ name: String(x?.name ?? '').trim(), action: x?.action, text: String(x?.text ?? ''), reason: String(x?.reason ?? '').trim(), qcAction: String(x?.qcAction ?? '').trim() }));
}

/**
 * Vòng lặp sửa → chạy thử → đọc lỗi → sửa lại. Thuần logic: việc chạy thật (`run`), gọi AI (`fixer`) và kiểm tra nhãn Odoo (`verify`) do bên gọi đưa vào.
 * @param {object} o
 * @param {string} o.original bản trước khi AI sửa ('' nếu không biết: coi mọi kịch bản là đã sửa)
 * @param {string} o.start bản AI đề xuất (đã đúng cú pháp)
 * @param {(text: string, names: string[], h: { onProgress: (p: object) => void, deadline: number }) => Promise<{ tests: object[], stopped?: boolean, note?: string }>} o.run
 * @param {(failures: object[], text: string) => Promise<{ name: string, action: string, text: string, reason: string, qcAction: string }[]>} o.fixer
 * @param {(text: string) => Promise<string[]>} [o.verify] cảnh báo nhãn của labelWarnings
 * @param {(done: number, total: number, info: object) => void} [o.progress]
 * @returns {Promise<{ suggestion: string, rounds: number, ended: 'ok'|'stop'|'time'|'error', note?: string, scenarios: object[] }>}
 */
export async function aiFixLoop({ original = '', start, name = 'kịch bản', run, fixer, verify, progress = () => {}, stopped = () => false, rounds = ROUNDS, maxRun = MAX_RUN, deadline = Infinity, env = '' }) {
  let cand = start;
  const blocks = scenarioBlocks(cand);
  if (!blocks) return { suggestion: cand, rounds: 0, ended: 'ok', scenarios: [] };
  const old = original ? scenarioBlocks(original) : null;
  const before = old && new Map(old.slice(1).map((b) => [nameOf(b), b.trim()]));
  const headChanged = !!old && old[0].trim() !== blocks[0].trim();
  const state = new Map();
  blocks.slice(1).forEach((b) => {
    const n = nameOf(b);
    if (state.has(n) || (before && !headChanged && before.get(n) === b.trim())) return; // không đổi so với bản gốc: không cần chạy thử
    const s = { name: n, status: 'pending', rounds: 0, edits: 0 };
    if (isOutline(b)) Object.assign(s, { status: 'unverified', reason: 'Khung kịch bản (nhiều bộ dữ liệu) chưa chạy thử tự động được' });
    else if ([...state.values()].filter((x) => x.status !== 'unverified').length >= maxRun) Object.assign(s, { status: 'unverified', reason: `Có quá nhiều kịch bản được sửa, chỉ chạy thử ${maxRun} kịch bản đầu mỗi lần` });
    state.set(n, s);
  });
  const list = () => [...state.values()];
  const info = (round, text, current) => progress(round, rounds, { round, rounds, env, text, deadline: Number.isFinite(deadline) ? deadline : undefined, scenarios: list().map(({ name: n, status }) => ({ name: n, status: n === current ? 'running' : status })) });
  const blockOf = (text, n) => scenarioBlocks(text).slice(1).find((b) => nameOf(b) === n);
  let ran = 0, ended = 'ok', note, known = verify ? await verify(cand).catch(() => []) : [];

  for (let round = 1; round <= rounds; round++) {
    const todo = list().filter((s) => s.status === 'pending');
    if (!todo.length && !list().some((s) => s.status === 'fail' && !s.final)) break; // hết việc: không còn gì chạy hay sửa
    if (stopped()) { ended = 'stop'; break; }
    if (Date.now() > deadline) { ended = 'time'; break; }
    if (todo.length) { // chỉ chạy khi có kịch bản mới sửa; bản sửa bị bỏ thì chỉ hỏi lại AI, không chạy lại
    const names = todo.map((s) => s.name);
    info(round, `Lượt ${round}/${rounds}: đang chạy thử ${names.length} kịch bản${env ? ` trên ${env}` : ''}…`);
    const res = await run(cand, names, {
      deadline,
      onProgress: (p) => info(round, p.waiting ? 'Đang đợi một lần chạy test khác xong (các lần chạy dùng chung một tài khoản Odoo, chạy lần lượt)…'
        : `Lượt ${round}/${rounds}: đang chạy thử ${p.done ?? 0}/${p.total ?? names.length} kịch bản${p.current ? `, đang chạy "${p.current}"` : ''}${p.step ? ` (bước: ${p.step})` : ''}`, p.current),
    });
    ran = round;
    if (!res.tests.length && !res.stopped) { // lỗi trước khi chạy được test nào (đăng nhập, cấu hình...): không đổ lỗi cho kịch bản
      ended = 'error'; note = res.note || 'Không chạy thử được (không có kết quả nào)';
      todo.forEach((s) => Object.assign(s, { status: 'unverified', reason: note }));
      break;
    }
    for (const s of todo) {
      const t = res.tests.find((x) => x.title === s.name && x.status !== 'skipped');
      if (!t) { Object.assign(s, { status: 'unverified', reason: res.stopped ? 'Chưa chạy xong thì bị dừng' : 'Không thấy kết quả của kịch bản này trong lần chạy thử' }); continue; }
      s.rounds++;
      if (t.status === 'passed' || t.status === 'flaky') { Object.assign(s, { status: 'pass', reason: undefined, qcAction: undefined, error: undefined, step: undefined, rejected: undefined }); continue; }
      Object.assign(s, { status: 'fail', step: t.step, error: t.error, raw: t.raw });
      const d = DATA.exec(`${t.raw ?? ''}\n${t.error ?? ''}`);
      if (d) Object.assign(s, { status: 'data', reason: `Odoo chưa có lựa chọn "${d[1]}" cho trường "${d[2]}" (hiện có: ${d[3].trim()}).`, qcAction: `Thêm lựa chọn "${d[1]}" cho "${d[2]}" trong Odoo, hoặc đổi kịch bản sang một lựa chọn đang có.` });
    }
    if (res.stopped) { ended = stopped() ? 'stop' : 'time'; break; }
    }
    const fails = list().filter((s) => s.status === 'fail' && !s.final);
    if (!fails.length || round === rounds) break;
    if (stopped()) { ended = 'stop'; break; }
    if (Date.now() > deadline) { ended = 'time'; break; }

    info(round, `Lượt ${round}/${rounds}: AI đang đọc lỗi của ${fails.length} kịch bản và sửa lại…`);
    let fixes;
    try {
      fixes = await fixer(fails.map((s) => ({ name: s.name, block: blockOf(cand, s.name), step: s.step, error: s.error, raw: s.raw, history: s.history })), cand);
    } catch (e) {
      if (stopped()) { ended = 'stop'; break; }
      ended = 'error'; note = `AI không sửa được lỗi chạy thử: ${safeMsg(e, `lỗi${e?.status ? ` HTTP ${e.status}` : ' từ nhà cung cấp AI'}`)}`; break;
    }
    const next = scenarioBlocks(cand), byName = new Map(fixes.map((f) => [f.name, f])), touched = [];
    for (const s of fails) {
      const f = byName.get(s.name), at = next.findIndex((b, i) => i > 0 && nameOf(b) === s.name), cur = next[at];
      const body = f?.text.replace(/\s+$/, '') ?? '';
      const giveUp = (why, qc) => Object.assign(s, { final: true, reason: why, qcAction: qc || undefined });
      if (f?.action !== 'fix' || !body) { giveUp(f?.reason || 'AI không tìm được cách sửa', f?.qcAction); continue; }
      // bản sửa bị bỏ: chưa phải hết cách, ghi lại để lượt sau AI biết bản đó bị loại vì sao
      const reject = (why) => { (s.history ??= []).push(`bản sửa "${f.reason}" bị hệ thống bỏ: ${why}`); s.rejected = why; };
      if (scenarioBlocks(body)?.length !== 2 || nameOf(body) !== s.name) { reject('sai tên hoặc nhiều hơn một kịch bản'); continue; }
      if (checks(body) < checks(cur)) { giveUp('AI muốn bỏ bớt bước "kiểm tra" để kịch bản qua, hệ thống không chấp nhận'); continue; }
      if (body.trim() === cur.trim()) { giveUp('AI không đề xuất được cách sửa mới (bản sửa giống bản vừa chạy lỗi)'); continue; }
      // giữ thụt lề của dòng đầu (AI hay làm mất) và các dòng trống cuối khối như bản đang chạy
      const lead = /^[ \t]*/.exec(cur)[0], tail = /\s*$/.exec(cur)[0];
      next[at] = body.split('\n').map((l, i, a) => (a.slice(0, i).every((x) => /^\s*@/.test(x)) && /^\s*(?:@|(?:Khung )?kịch bản)/i.test(l) ? lead + l.trimStart() : l)).join('\n') + tail;
      touched.push({ s, f });
    }
    let merged = next.join('');
    const syntax = checkFeature(merged, name);
    const added = verify && touched.length ? (await verify(merged).catch(() => [])).filter((w) => !/^Không kiểm tra được/.test(w) && !known.map(bare).includes(bare(w))) : [];
    if (syntax.length || added.length) {
      const kept = salvage(cand, merged, [...syntax, ...added]);
      merged = kept?.text ?? cand;
    }
    for (const { s, f } of touched) {
      if (blockOf(merged, s.name)?.trim() === blockOf(cand, s.name).trim()) { (s.history ??= []).push(`bản sửa "${f.reason}" bị hệ thống bỏ: sai cú pháp hoặc dùng nhãn không có trên Odoo`); s.rejected = 'AI sửa nhưng bản sửa sai cú pháp hoặc dùng nhãn không có trên Odoo nên hệ thống bỏ'; continue; }
      (s.history ??= []).push(`${s.error || 'lỗi'} → đã sửa: ${f.reason}`);
      Object.assign(s, { status: 'pending', edits: s.edits + 1, fixNote: f.reason });
    }
    if (merged !== cand && verify) known = await verify(merged).catch(() => known);
    cand = merged;
    if (!list().some((s) => s.status === 'pending' || (s.status === 'fail' && !s.final))) break; // không còn gì để chạy lại hay sửa lại
  }
  for (const s of list()) {
    if (s.status === 'pending') Object.assign(s, { status: 'unverified', reason: ended === 'stop' ? 'Chưa chạy thử vì đã dừng' : ended === 'time' ? 'Chưa chạy thử vì hết thời gian' : 'Chưa chạy thử lại sau lần sửa cuối' });
    else if (s.status === 'fail' && !s.reason) s.reason = `${s.edits ? `Đã tự sửa ${s.edits} lần nhưng vẫn lỗi` : s.rejected ?? 'Chưa sửa được'}: ${s.error || 'lỗi không rõ'}`;
  }
  const out = list().map(({ name: n, status, rounds: r, edits, reason, qcAction, error, step, fixNote }) => ({ name: n, status: status === 'fail' ? 'fail' : status, rounds: r, edits, reason, qcAction, error, step, fixNote }));
  return { suggestion: cand, rounds: ran, ended, note, scenarios: out };
}

/** Một câu tóm tắt cho QC (dòng nhận xét chung của kết quả) */
export function fixSummary({ scenarios, rounds, ended, note }, env) {
  const n = (st) => scenarios.filter((s) => s.status === st).length;
  const healed = scenarios.filter((s) => s.status === 'pass' && s.edits).length;
  const bad = scenarios.length - n('pass');
  const parts = [`Đã sửa và chạy thử ${scenarios.length} kịch bản${env ? ` trên ${env}` : ''} qua ${rounds} lượt: ${n('pass')} đạt${healed ? ` (${healed} cái phải tự sửa lại sau khi chạy lỗi)` : ''}`];
  if (n('fail')) parts.push(`${n('fail')} còn lỗi`);
  if (n('data')) parts.push(`${n('data')} thiếu dữ liệu trong Odoo`);
  if (n('unverified')) parts.push(`${n('unverified')} chưa chạy thử được`);
  return `${parts.join(', ')}.${!bad ? ' Không còn kịch bản nào lỗi.' : ''}${ended === 'stop' ? ' Đã dừng theo yêu cầu.' : ended === 'time' ? ' Dừng vì hết thời gian cho phép.' : ''}${note ? ` ${note}` : ''}`;
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
/**
 * Chạy thử bản nháp: ghi ra file tạm trong features/_aifix, chạy riêng các kịch bản `names` bằng đúng bộ chạy của QC (cùng môi trường, cùng tài khoản), rồi xoá.
 * Chạy lần lượt với các lần chạy khác (dùng chung 1 tài khoản Odoo): đang bận thì đợi.
 */
export async function runDraft({ project, env, jobId, stopped, text, names, deadline, onProgress }) {
  while (current.id) { // shortcut: đợi bằng cách hỏi lại mỗi 2 giây; nâng cấp thành hàng đợi nếu nhiều QC cùng bấm
    if (stopped()) return { tests: [], stopped: true };
    if (Date.now() > deadline) return { tests: [], stopped: true };
    onProgress({ waiting: true });
    await sleep(2000);
  }
  const rel = `${DIR}/${jobId}.feature`;
  mkdirSync(join(ROOT, DIR), { recursive: true });
  writeFileSync(join(ROOT, rel), text);
  let id, timer, why;
  try {
    let onDone;
    const done = new Promise((ok) => { onDone = ok; });
    id = startRun([rel], undefined, project, env, { by: 'AI sửa và chạy thử', internal: true, titles: { [rel]: names }, onDone });
    if (!id) return { tests: [], note: 'Đang có lần chạy khác' };
    timer = setInterval(() => {
      onProgress(withTests(readMeta(id) ?? {})?.progress ?? {});
      why ??= stopped() ? 'stop' : Date.now() > deadline ? 'time' : undefined;
      if (why && current.id === id && !current.proc?.stoppedBy) stopRun(why === 'stop' ? 'QC (dừng AI)' : 'hết thời gian của AI sửa và chạy thử');
    }, 2000);
    const meta = await done;
    return { tests: meta.tests ?? [], note: meta.note, stopped: meta.status === 'stopped' };
  } finally {
    clearInterval(timer);
    rmSync(join(ROOT, rel), { force: true });
    if (id) rmSync(join(RUNS, id), { recursive: true, force: true }); // lần chạy nội bộ: không cần giữ báo cáo/video
  }
}
