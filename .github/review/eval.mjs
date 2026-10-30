import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function evaluateReport(fixture, report, labels) {
  if (fixture.head !== report.meta.head || labels.head !== fixture.head) throw new Error('Evaluation SHA mismatch');
  const byId = new Map(labels.findings.map(l => [l.id, l]));
  if (byId.size !== labels.findings.length || byId.size !== report.findings.length || report.findings.some(f => !byId.has(f.id))) throw new Error('Reviewer labels must cover every published finding exactly once');
  if (labels.findings.some(l => typeof l.valid !== 'boolean' || typeof l.severity_correct !== 'boolean' || (l.case_id !== null && typeof l.case_id !== 'string'))) throw new Error('Invalid human label');
  const valid = labels.findings.filter(l => l.valid), detected = new Set(valid.map(l => l.case_id));
  const expected = fixture.expected || [], missed = expected.filter(id => !detected.has(id));
  return {
    case: fixture.id, head: fixture.head, sample_size: report.findings.length,
    true_findings: valid.length, false_findings: report.findings.length - valid.length,
    candidate_count: report.candidate_count ?? null, uncertain_count: report.uncertain?.length ?? 0, rejected_count: report.rejected_count ?? null,
    coverage: report.coverage ?? null, agent_metrics: report.meta.metrics ?? null,
    precision: report.findings.length ? valid.length / report.findings.length : null,
    known_bug_recall: expected.length ? (expected.length - missed.length) / expected.length : null,
    missed, severity_errors: labels.findings.filter(l => l.valid && !l.severity_correct).length,
    repeated_known_false_alarms: labels.findings.filter(l => fixture.reject_false_alarms?.includes(l.case_id)).map(l => l.case_id),
    wrongly_reported_fixed: labels.findings.filter(l => fixture.fixed?.includes(l.case_id)).map(l => l.case_id),
    note: 'Independent reviewer labels establish correctness; this script only computes metrics, not model confidence. Calibration cases do not establish general model quality.',
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [fixtureFile, caseId, reportFile, labelsFile] = process.argv.slice(2);
    const read = path => JSON.parse(readFileSync(path, 'utf8'));
    const fixture = read(fixtureFile).find(c => c.id === caseId);
    if (!fixture) throw new Error('Unknown evaluation case');
    console.log(JSON.stringify(evaluateReport(fixture, read(reportFile), read(labelsFile)), null, 2));
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
