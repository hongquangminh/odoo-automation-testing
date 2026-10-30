export const VERSION = 'agent-v3';
const str = { type: 'string' }, integer = { type: 'integer', minimum: 1 };
const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const strings = { type: 'array', items: str, maxItems: 50 };
const evidence = object({ kind: { enum: ['source', 'probe'] }, path: str, line: integer, quote: str, probe_id: { type: ['string', 'null'] } });
export const DISCOVERY_SCHEMA = object({ head: str, base: str, summary: str, findings: { type: 'array', maxItems: 12, items: object({ id: str, severity: { enum: ['P1', 'P2', 'P3'] }, title: str, path: str, line: integer, quote: str, trigger: str, impact: str, reasoning: str, fix: str, base_status: { enum: ['introduced', 'existing'] } }) }, omissions: strings });
export const VERIFICATION_SCHEMA = object({ head: str, base: str, decisions: { type: 'array', maxItems: 12, items: object({ id: str, status: { enum: ['confirmed', 'rejected', 'uncertain'] }, reason: str, evidence: { anyOf: [evidence, { type: 'null' }] } }) }, limitations: strings });

function need(ok, message) { if (!ok) throw new Error(message); }
function text(s, limit = 4000) { need(typeof s === 'string' && s.trim().length > 0 && s.length <= limit, 'Invalid review text'); return s.trim(); }
function array(a, max = 50) { need(Array.isArray(a) && a.length <= max, 'Invalid review array'); return a; }
function stringsOf(a) { return array(a).map(s => text(s, 1000)); }
function assertQuote(source, path, line, quote) {
  need(Number.isSafeInteger(line) && line >= 1, 'Invalid source line');
  text(path, 300); text(quote, 6000);
  const lines = source.lines('head', path);
  need(lines.slice(line - 1, line - 1 + quote.split('\n').length).join('\n').trim() === quote.trim(), 'Source quote does not match head');
}
function wasRead(events, path, line, quote) {
  return events.some(e => e.type === 'read' && e.stage === 'verify' && e.ref === 'head' && e.path === path && e.start <= line && e.end >= line + quote.split('\n').length - 1);
}
export function marker(meta) { return `<!-- auto-review:${VERSION}:${meta.number}:${meta.head}:${meta.base_tip || meta.base} -->`; }
export function mayPublish(meta, pr, comments, mode) {
  return mode === 'comment' && pr.state === 'open' && !pr.draft && pr.head.sha === meta.head && pr.base?.sha === (meta.base_tip || meta.base) && (!meta.base_ref || pr.base.ref === meta.base_ref) && pr.head.repo?.full_name === meta.repository && !comments.some(c => c.user?.login === 'github-actions[bot]' && c.body?.includes(marker(meta)));
}
export function buildReview(meta, discovery, verification, source, events) {
  need(/^[a-f0-9]{40}$/.test(meta.head) && /^[a-f0-9]{40}$/.test(meta.base), 'Invalid SHA');
  if (meta.base_tip) need(/^[a-f0-9]{40}$/.test(meta.base_tip), 'Invalid base-tip SHA');
  need(/^[\w.-]+\/[\w.-]+$/.test(meta.repository) && Number.isSafeInteger(meta.number) && meta.number > 0, 'Invalid repository/PR');
  for (const output of [discovery, verification]) need(output?.head === meta.head && output?.base === meta.base, 'Review SHA mismatch');
  const coverageLimits = [];
  if (Array.isArray(meta.files)) {
    for (const stage of ['discover', 'verify']) {
      const changed = new Set(events.filter(e => e.stage === stage && e.type === 'changes').flatMap(e => e.paths));
      need(meta.files.every(f => changed.has(f.path)), `Incomplete ${stage} diff coverage`);
      const readable = meta.files.filter(f => meta.trees?.head?.includes(f.path) || meta.trees?.base?.includes(f.previous_path || f.path));
      if (readable.length) need(events.some(e => e.stage === stage && e.type === 'read' && readable.some(f => e.path === f.path || e.path === f.previous_path)), `No ${stage} source coverage`);
      const unread = readable.filter(f => !events.some(e => e.stage === stage && e.type === 'read' && (e.path === f.path || e.path === f.previous_path)));
      if (unread.length) coverageLimits.push(`${stage}: chưa đọc source của ${unread.length} file thay đổi: ${unread.slice(0, 20).map(f => f.path).join(', ')}${unread.length > 20 ? ', …' : ''}`);
    }
  }
  const candidates = array(discovery.findings, 12), decisions = array(verification.decisions, 12);
  need(decisions.length === candidates.length, 'Every candidate needs one verifier decision');
  const ids = new Set(), decisionsById = new Map();
  for (const f of candidates) {
    text(f.id, 40); need(!ids.has(f.id), 'Duplicate candidate ID'); ids.add(f.id);
    for (const field of ['title', 'trigger', 'impact', 'reasoning', 'fix']) text(f[field]);
    need(['P1', 'P2', 'P3'].includes(f.severity) && ['introduced', 'existing'].includes(f.base_status), 'Invalid finding classification');
  }
  for (const d of decisions) {
    need(ids.has(d.id), 'Unknown candidate in verifier output');
    need(!decisionsById.has(d.id), 'Duplicate verifier decision');
    need(['confirmed', 'rejected', 'uncertain'].includes(d.status), 'Invalid verifier decision');
    text(d.reason); decisionsById.set(d.id, d);
  }
  const findings = [], uncertain = [], positions = new Set();
  for (const f of candidates) {
    const d = decisionsById.get(f.id);
    if (d.status === 'rejected') continue;
    if (d.status === 'uncertain') { uncertain.push({ title: f.title, reason: d.reason }); continue; }
    // Evidence errors belong to this candidate, not every independently verified finding.
    try {
      assertQuote(source, f.path, f.line, f.quote);
      const e = d.evidence;
      need(e && ['source', 'probe'].includes(e.kind), 'Confirmed finding requires evidence');
      assertQuote(source, e.path, e.line, e.quote);
      need(wasRead(events, f.path, f.line, f.quote) && wasRead(events, e.path, e.line, e.quote), 'Verifier did not read the cited head source');
      let probe;
      if (e.kind === 'probe') {
        probe = events.find(p => p.type === 'probe' && p.stage === 'verify' && p.probe_id === e.probe_id && p.ref === 'head' && Number.isInteger(p.exit_code));
        need(probe, 'Unknown or unexecuted verifier probe');
        need(!probe.timed_out && !probe.infrastructure_error, 'Incomplete probe cannot verify a finding');
      }
      // Titles are model wording; distinct triggers/impacts at one line may still be distinct bugs.
      const position = JSON.stringify([f.path, f.line, f.trigger.trim().toLowerCase(), f.impact.trim().toLowerCase()]);
      if (positions.has(position)) continue;
      positions.add(position); findings.push({ ...f, verification: d.reason, evidence: e, ...(probe ? { probe } : {}) });
    } catch (error) {
      uncertain.push({ id: f.id, title: f.title, reason: `Không đủ bằng chứng để xác nhận: ${error.message}` });
    }
  }
  const omitted = [...stringsOf(discovery.omissions), ...coverageLimits];
  if (meta.omitted?.length) omitted.push(`Snapshot bỏ qua ${meta.omitted.length} mục; xem manifest artifact: ${meta.omitted.slice(0, 10).join('; ')}${meta.omitted.length > 10 ? '; …' : ''}`);
  return { version: VERSION, meta, summary: text(discovery.summary, 2000), findings, uncertain, omissions: omitted, limitations: stringsOf(verification.limitations) };
}
// All model/source text is plain text; only the renderer creates Markdown and repository links.
const safe = s => String(s).replace(/&/g, '&amp;').replace(/@/g, '@\u200b').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\`*_{}\[\]()#+\-.!|~:/]/g, '\\$&');
const lineText = s => safe(s).replace(/[\r\n]+/g, ' ');
export function formatComment(report) {
  const { meta } = report;
  const encodePath = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const link = (path, line) => `https://github.com/${meta.repository}/blob/${meta.head}/${path.split('/').map(encodePath).join('/')}#L${line}`;
  const sections = [marker(meta), `## Review tham khảo — \`${meta.head}\``, `Merge-base: \`${meta.base}\` · Base branch tip: \`${meta.base_tip || meta.base}\` · Engine: ${lineText(meta.engine)} · Model: ${lineText(meta.model)}`, safe(report.summary)];
  if (!report.findings.length) sections.push('Chưa phát hiện lỗi được xác nhận trong phạm vi đã đọc.');
  for (const f of report.findings) {
    sections.push(`### [${f.severity}] ${lineText(f.title)}\n\n[Vị trí: ${lineText(f.path)}:${f.line}](${link(f.path, f.line)}) · ${f.base_status === 'introduced' ? 'Lỗi trong thay đổi PR' : 'Lỗi có sẵn, liên quan phạm vi PR'}\n\n**Điều kiện:** ${safe(f.trigger)}\n\n**Tác động:** ${safe(f.impact)}\n\n**Luồng gây lỗi:** ${safe(f.reasoning)}\n\n**Kiểm chứng:** ${safe(f.verification)}\n\n${f.evidence.kind === 'probe' ? `Probe cách ly \`${f.probe.probe_id}\`, exit ${f.probe.exit_code}; đây là kết quả probe, không phải toàn bộ suite.` : 'Đối chiếu source; không có bằng chứng chạy test cho finding này.'}\n\n**Hướng sửa:** ${safe(f.fix)}`);
  }
  if (report.uncertain.length) sections.push('### Cần kiểm chứng thêm\n\n' + report.uncertain.map(f => `- ${lineText(f.title)}: ${safe(f.reason)}`).join('\n'));
  const limits = [...report.omissions, ...report.limitations];
  if (meta.metrics) sections.push('### Vận hành\n\n' + Object.entries(meta.metrics).map(([stage, m]) => `- ${lineText(stage)}: ${Math.round(m.wall_ms / 1000)}s; tokens in/out ${m.input_tokens ?? 'không có số liệu'}/${m.output_tokens ?? 'không có số liệu'}; CLI ước tính USD ${m.cli_cost_estimate_usd ?? 'không có số liệu'}.`).join('\n') + '\nSố liệu CLI có thể thiếu request phụ và sai giá khi dùng model alias; đối chiếu billing provider, không coi đây là hóa đơn.');
  sections.push('### Giới hạn\n\n' + (limits.length ? limits.map(x => '- ' + safe(x)).join('\n') : '- Phạm vi là các thay đổi và source agent đã đọc, không phải chứng nhận toàn codebase.') + '\n- Không gọi AI/Odoo hoặc kênh thông báo thật trong probe.\n- Hai lượt LLM đồng ý không bảo đảm finding đúng; cần người review đối chiếu.\n- Bot không approve/merge và kết quả này không quyết định khả năng merge.');
  const body = sections.join('\n\n'); need(body.length < 60000, 'Review too large to publish'); return body;
}
