import { appendFileSync, existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { resolve, sep, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { saveSubmission } from './submission.mjs';
import { assertStageCoverage } from './contracts.mjs';

const need = (ok, message) => { if (!ok) throw new Error(message); };
export function validPath(path) {
  return typeof path === 'string' && path.length > 0 && path.length < 500 && !path.startsWith('/') && !/[\\\x00-\x1f\x7f]/.test(path) && path.split('/').every(x => x && x !== '.' && x !== '..');
}
export function probeCommand({ root, ref, dependencies, image, name }) {
  const args = ['run', '--rm', '--pull=never', '--name', name, '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=64', '--memory=512m', '--cpus=1', '--user=65534:65534', '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m', '--mount', `type=bind,src=${resolve(root)},dst=/repo,readonly`, '--workdir', `/repo/${ref}`, '--env', 'HOME=/tmp', '--env', 'HTTP_PROXY=', '--env', 'HTTPS_PROXY=', '--env', 'ALL_PROXY=', '--env', 'NO_PROXY='];
  if (dependencies) args.push('--mount', `type=bind,src=${resolve(dependencies)},dst=/repo/${ref}/node_modules,readonly`);
  args.push('-i', image, 'node', '--input-type=module');
  return { command: 'docker', args, env: { PATH: process.env.PATH || '/usr/bin:/bin', HOME: process.env.HOME || '/tmp' } };
}
async function executeProbe(config, script) {
  const spec = probeCommand(config);
  return new Promise(done => {
    const child = spawn(spec.command, spec.args, { env: spec.env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timed_out = false, infrastructure_error = false;
    const timer = setTimeout(() => { timed_out = true; child.kill('SIGKILL'); }, 15000);
    const keep = (old, chunk) => (old + chunk.toString()).slice(0, 16000);
    child.stdout.on('data', x => { stdout = keep(stdout, x); });
    child.stderr.on('data', x => { stderr = keep(stderr, x); });
    child.on('error', () => { infrastructure_error = true; });
    child.stdin.on('error', () => {}); child.stdin.end(script);
    child.on('close', async code => {
      clearTimeout(timer);
      // Killing the client does not kill its container; explicitly remove the named container.
      if (timed_out) await new Promise(resolveDone => {
        const cleanup = spawn('docker', ['rm', '-f', config.name], { env: spec.env, stdio: 'ignore' });
        cleanup.on('error', resolveDone); cleanup.on('close', resolveDone);
      });
      done({ exit_code: code ?? -1, stdout, stderr, timed_out, infrastructure_error: infrastructure_error || code === 125 || code === 126 || code === 127 });
    });
  });
}
export class SourceTools {
  constructor({ root, stage, dependencies, image = 'node:22-bookworm-slim', runner = executeProbe }) {
    need(['discover', 'verify'].includes(stage), 'Invalid stage');
    this.root = realpathSync(root); this.stage = stage; this.dependencies = dependencies; this.image = image; this.runner = runner;
    this.manifest = JSON.parse(readFileSync(join(this.root, 'manifest.json'), 'utf8'));
    this.ledger = join(this.root, `${stage}-tools.jsonl`);
    this.events = existsSync(this.ledger) ? readFileSync(this.ledger, 'utf8').trim().split('\n').filter(Boolean).map(x => JSON.parse(x)) : [];
  }
  record(event) {
    const e = { ...event, stage: this.stage }; this.events.push(e);
    appendFileSync(this.ledger, JSON.stringify(e) + '\n', { mode: 0o600 }); return e;
  }
  paths(ref) { need(['head', 'base'].includes(ref), 'Invalid ref'); return this.manifest.trees[ref]; }
  lines(ref, path) {
    this.paths(ref); need(validPath(path), 'Invalid source path');
    const base = realpathSync(join(this.root, ref)), file = resolve(base, path);
    need(file.startsWith(base + sep) && existsSync(file), 'Unknown source path');
    need(!lstatSync(file).isSymbolicLink() && realpathSync(file).startsWith(base + sep) && lstatSync(file).isFile(), 'Unsafe source path');
    need(lstatSync(file).size <= 2000000, 'Source file exceeds 2 MB limit');
    const content = readFileSync(file, 'utf8');
    if (!content) return [];
    const lines = content.split(/\r?\n/);
    if (lines.at(-1) === '') lines.pop();
    return lines;
  }
  /** Số candidate của discovery khi đang ở lượt verify; undefined nếu chưa có (giữ nguyên yêu cầu đọc source). */
  candidateCount() {
    if (this.stage !== 'verify') return undefined;
    const file = join(this.root, 'candidates.json');
    if (!existsSync(file)) return undefined;
    const findings = JSON.parse(readFileSync(file, 'utf8')).findings;
    return Array.isArray(findings) ? findings.length : undefined;
  }
  async call(name, args = {}) {
    if (name === 'submit_review') {
      need(this.events.filter(e => e.type === 'submission').length < 3, 'Submission budget exhausted');
      assertStageCoverage(this.manifest, this.stage, this.events, { candidateCount: this.candidateCount() });
      const result = saveSubmission(this.root, this.stage, args, process.env.REVIEW_API_KEY);
      this.record({ type: 'submission' }); return result;
    }
    need(this.events.filter(e => e.type === 'read').length < 200, 'Source-read budget exhausted (200 reads per stage)');
    if (name === 'changes') {
      const offset = args.offset ?? 0; need(Number.isInteger(offset) && offset >= 0, 'Invalid offset');
      const files = this.manifest.files.slice(offset, offset + 20).map(f => ({ ...f, patch: f.patch?.slice(0, 30000), patch_truncated: (f.patch?.length || 0) > 30000 }));
      this.record({ type: 'changes', paths: files.map(f => f.path), offset });
      return { head: this.manifest.head, base: this.manifest.base, files, next_offset: offset + files.length < this.manifest.files.length ? offset + files.length : null, omitted: this.manifest.omitted || [] };
    }
    if (name === 'list_files') {
      const paths = this.paths(args.ref), prefix = args.prefix || '', offset = args.offset ?? 0;
      need(typeof prefix === 'string' && !prefix.includes('..') && Number.isInteger(offset) && offset >= 0, 'Invalid path prefix/offset');
      const filtered = paths.filter(p => p.startsWith(prefix));
      return { paths: filtered.slice(offset, offset + 200), next_offset: offset + 200 < filtered.length ? offset + 200 : null };
    }
    if (name === 'read_file') {
      const lines = this.lines(args.ref, args.path), start = args.start ?? 1, count = args.count ?? 150;
      need(Number.isInteger(start) && start >= 1 && Number.isInteger(count) && count > 0 && count <= 250, 'Invalid line range');
      const selected = lines.slice(start - 1, start - 1 + count), end = start + selected.length - 1;
      const numbered = selected.map((s, i) => `${start + i}: ${s}`).join('\n');
      need(numbered.length <= 60000, 'Range exceeds 60000 characters; request fewer lines');
      this.record({ type: 'read', ref: args.ref, path: args.path, start, end, chars: numbered.length });
      return { text: numbered, total_lines: lines.length, next_start: end < lines.length ? end + 1 : null };
    }
    if (name === 'search') {
      const paths = this.paths(args.ref), query = args.query, prefix = args.prefix || '';
      need(typeof query === 'string' && query.length > 0 && query.length <= 200 && typeof prefix === 'string', 'Invalid search query');
      const matches = [];
      for (const path of paths.filter(p => p.startsWith(prefix))) {
        const lines = this.lines(args.ref, path);
        for (let i = 0; i < lines.length; i++) if (lines[i].toLowerCase().includes(query.toLowerCase())) {
          matches.push({ path, line: i + 1, text: lines[i].slice(0, 500) }); if (matches.length === 50) return { matches, truncated: true };
        }
      }
      return { matches, truncated: false };
    }
    if (name === 'run_probe') {
      this.paths(args.ref);
      need(typeof args.script === 'string' && args.script.trim() && args.script.length <= 32000, 'Invalid probe script (limit 32000 characters)');
      need(!process.env.REVIEW_API_KEY || !args.script.includes(process.env.REVIEW_API_KEY), 'Probe script contains a credential');
      need(this.events.filter(e => e.type === 'probe').length < 8, 'Probe budget exhausted (8 per stage)');
      const id = 'probe-' + randomUUID();
      const result = await this.runner({ root: this.root, ref: args.ref, dependencies: this.dependencies, image: this.image, name: id }, args.script);
      const { script, ...receipt } = this.record({ type: 'probe', ref: args.ref, probe_id: id, script: args.script, script_sha256: createHash('sha256').update(args.script).digest('hex'), ...result });
      return receipt;
    }
    throw new Error('Unknown tool');
  }
}

const ref = { type: 'string', enum: ['head', 'base'] }, string = { type: 'string' }, number = { type: 'integer', minimum: 1 };
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
export const TOOLS = [
  { name: 'changes', description: 'Read changed-file patches, SHA and snapshot omissions; paginate until next_offset is null.', inputSchema: schema({ offset: { type: 'integer', minimum: 0 } }) },
  { name: 'list_files', description: 'List all text source paths in a snapshot, including dependencies outside the diff.', inputSchema: schema({ ref, prefix: string, offset: { type: 'integer', minimum: 0 } }, ['ref']) },
  { name: 'read_file', description: 'Read exact numbered head/base source lines. Read cited lines before confirming findings.', inputSchema: schema({ ref, path: string, start: number, count: { ...number, maximum: 250 } }, ['ref', 'path']) },
  { name: 'search', description: 'Search a literal substring across snapshot source. No regex execution.', inputSchema: schema({ ref, query: string, prefix: string }, ['ref', 'query']) },
  { name: 'run_probe', description: 'Run JavaScript stdin in a disposable Node 22 container: no network/credentials, read-only source at /repo/head and /repo/base, base dependencies, writable /tmp, 15 seconds. Return actual exit/stdout/stderr and a tool-generated receipt ID. Never call real AI/Odoo. Import code via absolute /repo/<ref>/ paths. Exit 125/126/127 or timeout is infrastructure failure, not bug evidence.', inputSchema: schema({ ref, script: { ...string, maxLength: 32000 } }, ['ref', 'script']) },
];
