// Emit bounded JSON chunks for a read-only inspection through Actions logs.
// No provider keys, runtime config or raw CLI output are read here.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSubmission, submissionPath } from './submission.mjs';
import {SourceTools} from './source.mjs';
import {readPlan,pendingReads,sourceReadStats} from './read-plan.mjs';

export function auditReview(root) {
  const read = name => JSON.parse(readFileSync(join(root, name), 'utf8'));
  const optional = name => existsSync(join(root, name)) ? read(name) : null;
  const report = optional('review.json'), meta = report?.meta || read('manifest.json');
  const partial_submissions = {};
  for (const stage of ['discover', 'verify']) if (existsSync(submissionPath(root, stage))) partial_submissions[stage] = loadSubmission(root, stage);
  const reader=new SourceTools({root,stage:'discover'}),plan=meta.source_plan||readPlan(meta,(ref,path)=>reader.lines(ref,path));
  const stages = {};
  for (const stage of ['discover', 'verify']) {
    const file = join(root, `${stage}-tools.jsonl`);
    const rows = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(s => JSON.parse(s)) : [];
    stages[stage] = { source_stats:sourceReadStats(rows),required_regions:plan.regions.length,covered_regions:plan.regions.filter(r=>!pendingReads({regions:[r]},rows,stage).length).length,blocked_regions:plan.blocked, counts: rows.reduce((a, r) => (a[r.type] = (a[r.type] || 0) + 1, a), {}), read_paths: [...new Set(rows.filter(r => r.type === 'read').map(r => r.path))], probes: rows.filter(r => r.type === 'probe') };
  }
  return { completed: !!report, version: report?.version ?? null, meta: { repository: meta.repository, number: meta.number, head: meta.head, base: meta.base, engine: meta.engine ?? null, model: meta.model ?? null, context_profile:meta.context_profile||'legacy',context_study:meta.context_study??null,source_plan:plan, comparison: meta.comparison ?? null, metrics: meta.metrics ?? null }, summary: report?.summary ?? 'Pipeline chưa tạo báo cáo hợp lệ.', partial_submissions, discovery: optional('candidates.json'), verification: optional('verification.json'), findings: report?.findings ?? null, uncertain: report?.uncertain ?? null, candidate_count: report?.candidate_count ?? null, rejected_count: report?.rejected_count ?? null, coverage: report?.coverage ?? null, omissions: report?.omissions ?? [], limitations: report?.limitations ?? [], stages };
}
export function auditChunks(value) {
  const chars = Array.from(JSON.stringify(value)), chunks = [];
  for (let i = 0; i < chars.length; i += 6000) chunks.push(chars.slice(i, i + 6000).join(''));
  return chunks.map((chunk, index) => ({ index, total: chunks.length, chunk }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  for (const chunk of auditChunks(auditReview(resolve(process.env.REVIEW_DATA_ROOT || '.review-data')))) console.log('CALIB_AUDIT ' + JSON.stringify(chunk));
}
