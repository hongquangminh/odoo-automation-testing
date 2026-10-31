import { appendFileSync, existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { resolve, sep, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { saveSubmission } from './submission.mjs';
import { assertStageCoverage } from './contracts.mjs';
import { readPlan, pendingReads, FOCUSED } from './read-plan.mjs';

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
    need(!this.manifest.context_profile || ['legacy', FOCUSED.profile].includes(this.manifest.context_profile), 'Unknown context profile');
    this.focused = this.manifest.context_profile === FOCUSED.profile;
    need(!this.focused || this.manifest.mode === 'shadow', 'Focused profile is shadow-only');
    if(this.focused){this.plan=readPlan(this.manifest,(ref,path)=>this.lines(ref,path));this.manifest.source_plan=this.plan;}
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
  recordSource(ref,path,start,end,chars,via='read_file') {
    const left=pendingReads({regions:[{ref,path,start,end}]},this.events,this.stage).reduce((n,r)=>n+r.end-r.start+1,0);
    return this.record({type:'read',ref,path,start,end,chars,...(this.focused?{via,repeated_lines:Math.max(0,end-start+1-left)}:{})});
  }
  async call(name, args = {}) {
    if (name === 'submit_review') {
      need(this.events.filter(e => e.type === 'submission').length < 3, 'Submission budget exhausted');
      assertStageCoverage(this.manifest, this.stage, this.events);
      const result = saveSubmission(this.root, this.stage, args, process.env.REVIEW_API_KEY);
      this.record({ type: 'submission' }); return result;
    }
    need(this.events.filter(e => e.type === 'read').length < 200, 'Source-read budget exhausted (200 reads per stage)');
    if (name === 'changes') {
      const offset = args.offset ?? 0; need(Number.isInteger(offset) && offset >= 0, 'Invalid offset');
      let remaining=FOCUSED.patchChars;
      const files = this.manifest.files.slice(offset, offset + 20).map(f => {
        if(!this.focused)return {...f,patch:f.patch?.slice(0,30000),patch_truncated:(f.patch?.length||0)>30000};
        const {patch,...data}=f;
        const included=args.include_patch===true?patch?.slice(0,remaining):undefined;
        if(included)remaining-=included.length;
        return {...data,...(included?{patch:included}:{}),patch_available:!!patch,patch_truncated:!!patch&&included?.length!==patch.length};
      });
      this.record({ type: 'changes', paths: files.map(f => f.path), offset });
      return { head: this.manifest.head, base: this.manifest.base, files, next_offset: offset + files.length < this.manifest.files.length ? offset + files.length : null, omitted: this.focused?(this.manifest.omitted||[]).slice(0,10):this.manifest.omitted||[], ...(this.focused?{omitted_count:(this.manifest.omitted||[]).length,read_plan:{...this.plan,regions:this.plan.regions.slice(0,30),optional:this.plan.optional.slice(0,20),blocked:this.plan.blocked.slice(0,20),total_regions:this.plan.regions.length}}:{}) };
    }
    if(name==='read_next'){
      need(this.focused,'read_next requires focused profile');
      const source=[],blocked_lines=[];let remaining=FOCUSED.sourceChars;
      const maxRanges=Math.min(3,200-this.events.filter(e=>e.type==='read').length);
      for(const r of pendingReads(this.plan,this.events,this.stage)){
        if(source.length>=maxRanges||remaining<64)break;
        const lines=this.lines(r.ref,r.path),selected=[];let chars=0;
        for(let n=r.start;n<=r.end;n++){
          const line=`${n}: ${lines[n-1]}`;
          if(line.length>FOCUSED.sourceChars){blocked_lines.push({ref:r.ref,path:r.path,line:n,reason:'source line exceeds focused response limit'});break;}
          const size=line.length+(selected.length?1:0);
          if(chars+size>remaining)break;
          selected.push(line);chars+=size;
        }
        if(!selected.length)continue;
        source.push({ref:r.ref,path:r.path,start:r.start,end:r.start+selected.length-1,text:selected.join('\n'),total_lines:lines.length});remaining-=chars;
      }
      for(const r of source)this.recordSource(r.ref,r.path,r.start,r.end,r.text.length,'read_next');
      const pending=pendingReads(this.plan,this.events,this.stage);
      this.record({type:'read_batch',ranges:source.length,chars:FOCUSED.sourceChars-remaining,remaining_regions:pending.length});
      return {source,remaining_regions:pending.length,blocked:this.plan.blocked,blocked_lines,scope:this.plan.scope};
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
      const selected = lines.slice(start - 1, start - 1 + (this.focused?Math.min(count,FOCUSED.readLines):count));
      let numbered=selected.map((s,i)=>`${start+i}: ${s}`).join('\n');
      if(this.focused){while(numbered.length>FOCUSED.sourceChars&&selected.length>1){selected.pop();numbered=selected.map((s,i)=>`${start+i}: ${s}`).join('\n');}}
      const end=start+selected.length-1;
      need(numbered.length <= (this.focused?FOCUSED.sourceChars:60000), 'Source range exceeds response limit; request fewer lines or inspect manually');
      if(selected.length||!this.focused)this.recordSource(args.ref,args.path,start,end,numbered.length);
      return {text:numbered,total_lines:lines.length,next_start:end<lines.length?end+1:null,...(this.focused?{requested_lines:count,delivered_lines:selected.length}:{})};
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
      if(this.focused&&this.stage==='discover')assertStageCoverage(this.manifest,this.stage,this.events);
      need(this.events.filter(e => e.type === 'probe').length < (this.focused?FOCUSED.probes:8), 'Probe budget exhausted for this profile');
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

export function toolsFor(tools){if(!tools.focused)return TOOLS;return [...TOOLS.map(t=>t.name==='changes'?{...t,description:'Read compact changed-file metadata and required read plan; patches are optional and bounded. Paginate until next_offset is null.',inputSchema:{...t.inputSchema,properties:{...t.inputSchema.properties,include_patch:{type:'boolean'}}}}:t.name==='read_file'?{...t,description:'Read exact source; focused profile returns at most 120 lines/12000 characters. next_start identifies remaining source. Rereads after compaction are allowed.',inputSchema:{...t.inputSchema,properties:{...t.inputSchema.properties,count:{...number,maximum:120}}}}:t),{name:'read_next',description:'Deliver the next bounded source regions from advertised changed runtime hunks. Call until remaining_regions=0 before probing/submitting discovery. Actual source receipts are recorded. Explicit read_file rereads remain available.',inputSchema:schema({})}];}
