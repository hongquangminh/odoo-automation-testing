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
  if (!doc.feature.children.some((c) => c.scenario || c.rule)) errors.push(`${name}: chưa có "Kịch bản: ..." nào`);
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

if (process.argv[1] === import.meta.filename) {
  const errors = process.argv.slice(2).flatMap((f) => checkFeature(readFileSync(f, 'utf8'), basename(f)));
  errors.forEach((e) => console.log(e));
  process.exit(errors.length ? 1 : 0);
}
