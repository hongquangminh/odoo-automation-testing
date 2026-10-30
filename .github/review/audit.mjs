// Emit bounded JSON chunks for a read-only inspection through Actions logs.
// No provider keys, runtime config or raw CLI output are read here.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function auditReview(root) {
  const read = name => JSON.parse(readFileSync(join(root, name), 'utf8'));
  const report = read('review.json');
  const stages = {};
  for (const stage of ['discover', 'verify']) {
    const file = join(root, `${stage}-tools.jsonl`);
    const rows = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(s => JSON.parse(s)) : [];
    stages[stage] = { counts: rows.reduce((a, r) => (a[r.type] = (a[r.type] || 0) + 1, a), {}), read_paths: [...new Set(rows.filter(r => r.type === 'read').map(r => r.path))], probes: rows.filter(r => r.type === 'probe') };
  }
  return { version: report.version, meta: { repository: report.meta.repository, number: report.meta.number, head: report.meta.head, base: report.meta.base, engine: report.meta.engine, metrics: report.meta.metrics ?? null }, summary: report.summary, discovery: read('candidates.json'), verification: read('verification.json'), findings: report.findings, uncertain: report.uncertain, candidate_count: report.candidate_count, rejected_count: report.rejected_count, coverage: report.coverage, omissions: report.omissions, limitations: report.limitations, stages };
}
export function auditChunks(value) {
  const chars = Array.from(JSON.stringify(value)), chunks = [];
  for (let i = 0; i < chars.length; i += 6000) chunks.push(chars.slice(i, i + 6000).join(''));
  return chunks.map((chunk, index) => ({ index, total: chunks.length, chunk }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  for (const chunk of auditChunks(auditReview(resolve(process.env.REVIEW_DATA_ROOT || '.review-data')))) console.log('CALIB_AUDIT ' + JSON.stringify(chunk));
}
