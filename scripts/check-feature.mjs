// Kiểm tra file Gherkin trước khi chạy: đúng cú pháp và mọi bước đều có trong src/bdd/keywords.json.
// Chạy: node scripts/check-feature.mjs a.feature [b.feature ...]  → in lỗi (mỗi lỗi 1 dòng), thoát mã 1 nếu có lỗi.
import { AstBuilder, GherkinClassicTokenMatcher, Parser } from '@cucumber/gherkin';
import { CucumberExpression, ParameterTypeRegistry } from '@cucumber/cucumber-expressions';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const registry = new ParameterTypeRegistry();
const patterns = Object.values(JSON.parse(readFileSync(new URL('../src/bdd/keywords.json', import.meta.url), 'utf8')));
const expressions = patterns.map((p) => new CucumberExpression(p, registry));

export function checkFeature(text, name = 'file') {
  let i = 0;
  const parser = new Parser(new AstBuilder(() => String(i++)), new GherkinClassicTokenMatcher('vi'));
  let doc;
  try {
    doc = parser.parse(text);
  } catch (e) {
    // lỗi cú pháp: mỗi lỗi dạng "(dòng:cột): ..."
    // chỉ báo lỗi đầu tiên, các lỗi sau thường là hệ quả
    return (e.errors ?? [e]).slice(0, 1).map((x) => {
      const m = /^\((\d+):\d+\): expected: .*, got '(.*)'$/.exec(x.message);
      return m ? `${name} (${m[1]}): không hiểu dòng "${m[2].trim()}". Dòng phải bắt đầu bằng "Tính năng:", "Kịch bản:", hoặc một bước "Biết / Khi / Thì / Và / *"` : `${name} ${x.message}`;
    });
  }
  if (!doc.feature) return [`${name}: thiếu dòng "Tính năng: ..."`];
  const errors = [];
  const steps = doc.feature.children.flatMap((c) => [...(c.background?.steps ?? []), ...(c.scenario?.steps ?? []), ...(c.rule?.children ?? []).flatMap((r) => [...(r.background?.steps ?? []), ...(r.scenario?.steps ?? [])])]);
  const featureBackground = doc.feature.children.some((c) => c.background?.steps.length);
  const scenarios = doc.feature.children.flatMap((c) => c.scenario
    ? [{ scenario: c.scenario, background: featureBackground }]
    : (c.rule?.children ?? []).filter((r) => r.scenario).map((r) => ({
      scenario: r.scenario,
      background: featureBackground || c.rule.children.some((s) => s.background?.steps.length),
    })));
  if (!scenarios.length) errors.push(`${name}: chưa có "Kịch bản: ..." nào`);
  for (const { scenario, background } of scenarios) {
    if (!scenario.steps.length && !background) errors.push(`${name} (${scenario.location.line}): kịch bản "${scenario.name}" chưa có bước nào`);
  }
  // @id:… là ID ổn định để so sánh lần chạy và gắn ticket: mỗi kịch bản tối đa 1 ID, không trùng, không đặt ở Tính năng/Quy tắc (sẽ lan xuống mọi kịch bản)
  const ids = (tags) => tags.filter((t) => t.name.startsWith('@id:'));
  for (const t of ids([...doc.feature.tags, ...doc.feature.children.flatMap((c) => c.rule?.tags ?? [])])) errors.push(`${name} (${t.location.line}): tag ${t.name} phải đặt ngay trên dòng "Kịch bản:", không đặt cho cả Tính năng/Quy tắc`);
  const seen = new Set();
  for (const s of doc.feature.children.flatMap((c) => [c.scenario, ...(c.rule?.children ?? []).map((r) => r.scenario)]).filter(Boolean)) {
    const mine = ids(s.tags);
    if (mine.length > 1) errors.push(`${name} (${s.location.line}): kịch bản "${s.name}" có nhiều hơn 1 tag @id`);
    if (mine.length && s.examples.length) errors.push(`${name} (${s.location.line}): "Khung kịch bản" có bảng Dữ liệu không dùng được tag @id (mọi dòng dữ liệu sẽ chung 1 ID)`);
    for (const t of mine) {
      if (t.name === '@id:') errors.push(`${name} (${t.location.line}): tag @id: thiếu giá trị, vd @id:SO-001`);
      else if (seen.has(t.name)) errors.push(`${name} (${t.location.line}): ${t.name} bị trùng, mỗi kịch bản cần 1 ID riêng`);
      seen.add(t.name);
    }
  }
  for (const s of steps) {
    const hit = expressions.map((e, i) => [e.match(s.text), patterns[i]]).find(([m]) => m);
    // "sửa dòng"/"kiểm tra dòng" phải ghi "chữ trên dòng > tên cột", nếu không lúc chạy mới báo lỗi
    if (hit && /^(sửa|kiểm tra) dòng /.test(hit[1]) && !hit[0][0].getValue(null).includes('>')) {
      errors.push(`${name} (${s.location.line}): bước "${s.text}" phải ghi dạng "chữ trên dòng > tên cột", vd kiểm tra dòng "Mực in (hộp) > Quantity" là "3"`);
    }
    if (!hit) errors.push(`${name} (${s.location.line}): bước "${s.text}" không khớp từ khóa nào. Các bước hợp lệ: ${patterns.join(' | ')}`);
  }
  return errors;
}

export const lev = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};
// từ khóa tiếng Anh QC hay dán vào → từ khóa tiếng Việt của Gherkin
const EN = { given: 'Biết', when: 'Khi', then: 'Thì', and: 'Và', but: 'Nhưng', scenario: 'Kịch bản', 'scenario outline': 'Khung kịch bản', background: 'Bối cảnh', feature: 'Tính năng', examples: 'Dữ liệu' };

/** Câu sửa cho một bước không khớp từ khóa nào: nháy cong → nháy thẳng, thiếu nháy, sai chính tả nhẹ. Trả { text, why } hoặc undefined nếu không chắc. */
function fixStep(raw) {
  const text = raw.replace(/[“”„‟]/g, '"');
  const args = [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  const n = (p) => (p.match(/\{string\}/g) || []).length;
  if (expressions.some((e) => e.match(text))) return { text, why: 'đổi dấu nháy cong “ ” thành nháy thẳng "' };
  // thiếu dấu nháy quanh giá trị cuối: bấm nút New → bấm nút "New"
  const open = patterns.find((p) => n(p) === 1 && p.endsWith(' {string}') && !args.length && text.toLowerCase().startsWith(p.slice(0, -'{string}'.length)) && text.trim().length > p.length - 9);
  if (open) { const pre = open.slice(0, -'{string}'.length); return { text: `${pre}"${text.slice(pre.length).trim()}"`, why: 'thêm dấu nháy quanh giá trị' }; }
  // sai chính tả nhẹ ở phần chữ cố định: gần đúng một mẫu duy nhất
  const skeleton = text.replace(/"[^"]*"/g, '{string}').toLowerCase();
  const ranked = patterns.filter((p) => n(p) === args.length).map((p) => [lev(skeleton, p), p]).sort((a, b) => a[0] - b[0]);
  if (ranked[0] && ranked[0][0] <= 3 && (!ranked[1] || ranked[1][0] > ranked[0][0])) { let k = 0; return { text: ranked[0][1].replace(/\{string\}/g, () => `"${args[k++]}"`), why: 'sửa chính tả theo bước gần giống nhất' }; }
}

/**
 * Gợi ý sửa nhanh cho lỗi cú pháp đơn giản, không dùng AI: từ khóa tiếng Anh (Given/When/Then...), thiếu dòng "Tính năng:", tag @id trùng, bước sai nhẹ (nháy cong, thiếu nháy, chính tả).
 * @returns {{ line: number, old?: string, text: string, why: string, insert?: boolean }[]} thay dòng `line` (1-based) bằng `text`; insert = chèn `text` làm dòng mới trước dòng `line`
 */
export function quickFixes(text, name = 'kịch bản') {
  const lines = text.split('\n'), out = new Map();
  const put = (line, next, why) => { if (next !== lines[line - 1]) out.set(line, { line, old: lines[line - 1].trim(), text: next, why }); };
  let i = 0, doc;
  try {
    doc = new Parser(new AstBuilder(() => String(i++)), new GherkinClassicTokenMatcher('vi')).parse(text);
  } catch (e) {
    const err = (e.errors ?? [e])[0], line = Number(/^\((\d+):/.exec(err?.message ?? '')?.[1]);
    const m = line && /^(\s*)(scenario outline|scenario|feature|background|examples|given|when|then|and|but)\b(.*)$/i.exec(lines[line - 1]);
    if (m) put(line, `${m[1]}${EN[m[2].toLowerCase()]}${m[3]}`, `đổi từ khóa tiếng Anh "${m[2]}" sang tiếng Việt`);
    else if (/#FeatureLine/.test(err?.message ?? '')) {
      // chưa có "Tính năng:": chèn trước dòng nội dung đầu tiên (tag hoặc Kịch bản), sau các dòng trống/ghi chú đầu file
      const at = lines.findIndex((l) => l.trim() && !l.trim().startsWith('#'));
      return [{ line: (at < 0 ? lines.length : at) + 1, text: `Tính năng: ${name.replace(/\.[^.]*$/, '')}`, why: 'thêm dòng "Tính năng:" còn thiếu', insert: true }];
    }
    return [...out.values()];
  }
  if (!doc.feature) return [];
  // Kịch bản viết bằng từ khóa tiếng Anh dưới dòng "Tính năng:" bị Gherkin coi là phần mô tả nên không báo lỗi dòng, chỉ báo "chưa có Kịch bản"
  const EN_LINE = /^(\s*)(scenario outline|scenario|background|examples|given|when|then|and|but)\b(.*)$/i;
  if (!doc.feature.children.some((c) => c.scenario || c.rule)) lines.forEach((l, k) => { const m = EN_LINE.exec(l); if (m) put(k + 1, `${m[1]}${EN[m[2].toLowerCase()]}${m[3]}`, `đổi từ khóa tiếng Anh "${m[2]}" sang tiếng Việt`); });
  const seen = new Set();
  for (const s of doc.feature.children.flatMap((c) => [c.scenario, ...(c.rule?.children ?? []).map((r) => r.scenario)]).filter(Boolean)) {
    for (const t of s.tags.filter((x) => x.name.startsWith('@id:') && x.name.length > 4)) {
      if (!seen.has(t.name)) { seen.add(t.name); continue; }
      let k = 2;
      while (seen.has(`${t.name}-${k}`)) k++;
      const to = `${t.name}-${k}`, cur = lines[t.location.line - 1];
      seen.add(to);
      put(t.location.line, cur.slice(0, t.location.column - 1) + to + cur.slice(t.location.column - 1 + t.name.length), `đổi tag @id trùng ${t.name} thành ${to}`);
    }
  }
  const steps = doc.feature.children.flatMap((c) => [...(c.background?.steps ?? []), ...(c.scenario?.steps ?? []), ...(c.rule?.children ?? []).flatMap((r) => [...(r.background?.steps ?? []), ...(r.scenario?.steps ?? [])])]);
  for (const s of steps) {
    if (expressions.some((e) => e.match(s.text))) continue;
    const f = fixStep(s.text);
    if (f) put(s.location.line, `${lines[s.location.line - 1].match(/^\s*/)[0]}${s.keyword}${f.text}`, f.why);
  }
  return [...out.values()].sort((a, b) => a.line - b.line);
}

if (process.argv[1] === import.meta.filename) {
  const errors = process.argv.slice(2).flatMap((f) => checkFeature(readFileSync(f, 'utf8'), basename(f)));
  errors.forEach((e) => console.log(e));
  process.exit(errors.length ? 1 : 0);
}
