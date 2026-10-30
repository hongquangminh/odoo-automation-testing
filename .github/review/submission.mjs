import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DISCOVERY_SCHEMA, VERIFICATION_SCHEMA } from './contracts.mjs';

const need = (ok, message) => { if (!ok) throw new Error(message); };
function stageSchema(stage) {
  need(['discover', 'verify'].includes(stage), 'Invalid submission stage');
  return stage === 'discover' ? DISCOVERY_SCHEMA : VERIFICATION_SCHEMA;
}
export function submissionPath(root, stage) {
  stageSchema(stage); return join(root, `submission-${stage}.json`);
}
// Validate only the JSON-schema vocabulary used by our two fixed, trusted schemas.
function matches(value, schema) {
  if (schema.anyOf) return schema.anyOf.some(s => matches(value, s));
  if (schema.enum && !schema.enum.includes(value)) return false;
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  if (types.length && !types.some(t => t === 'null' ? value === null : t === 'array' ? Array.isArray(value) : t === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value) : t === 'integer' ? Number.isSafeInteger(value) : typeof value === t)) return false;
  if (Array.isArray(value)) return (schema.maxItems === undefined || value.length <= schema.maxItems) && value.every(v => matches(v, schema.items));
  if (schema.properties) return schema.required.every(k => Object.hasOwn(value, k)) && Object.keys(value).every(k => Object.hasOwn(schema.properties, k) && matches(value[k], schema.properties[k]));
  return schema.minimum === undefined || value >= schema.minimum;
}
function validate(root, stage, data, key) {
  const schema = stageSchema(stage), raw = JSON.stringify(data);
  need(typeof raw === 'string' && raw.length > 1 && raw.length < 150000, 'Invalid submission size');
  need(!key || !raw.includes(key), 'Submission contains a credential');
  need(matches(data, schema), 'Invalid submission schema');
  const meta = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  need(data.head === meta.head && data.base === meta.base, 'Submission SHA mismatch');
  return raw;
}
export function saveSubmission(root, stage, data, key) {
  const raw = validate(root, stage, data, key);
  writeFileSync(submissionPath(root, stage), raw + '\n', { mode: 0o600 });
  return { accepted: true, stage };
}
export function loadSubmission(root, stage, key) {
  const file = submissionPath(root, stage);
  need(existsSync(file), 'Missing structured submission: agent must call submit_review');
  let data; try { data = JSON.parse(readFileSync(file, 'utf8')); } catch { throw new Error('Invalid submission JSON'); }
  validate(root, stage, data, key); return data;
}
export function submissionTool(stage) {
  return { name: 'submit_review', description: 'Submit the final structured review for this stage. Required before finishing. Validates the schema and pinned SHAs; writes only a fixed controller receipt, never source code. After accepted=true, stop investigating and finish with a short acknowledgement.', inputSchema: stageSchema(stage) };
}
