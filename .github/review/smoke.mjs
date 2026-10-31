// Real CLI/MCP transport tests against a local scripted API. No live LLM, Odoo or GitHub calls.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentConfiguration, parseOpenCodeOutput, usageMetrics } from './control.mjs';
import { DISCOVERY_SCHEMA } from './contracts.mjs';
import { SourceTools } from './source.mjs';
import {usageBudget} from './usage-budget.mjs';
import { loadSubmission } from './submission.mjs';

const engine = process.argv[2];
const truncated = engine === 'opencode' && process.argv.includes('--truncated');
const forceCompaction = engine === 'opencode' && process.argv.includes('--compaction');
const focused = engine === 'opencode' && (process.argv.includes('--focused') || forceCompaction);
assert.ok(['claude', 'opencode', 'probe'].includes(engine), 'Usage: node smoke.mjs claude|opencode|probe');
const root = mkdtempSync(join(tmpdir(), 'review-smoke-')); chmodSync(root, 0o755);
let server;
try {
  for (const ref of ['head', 'base']) {
    mkdirSync(join(root, ref)); chmodSync(join(root, ref), 0o755);
    mkdirSync(join(root, ref, 'node_modules')); chmodSync(join(root, ref, 'node_modules'), 0o755);
    writeFileSync(join(root, ref, 'a.mjs'), 'export const value = 42;\n// source fixture\n'); chmodSync(join(root, ref, 'a.mjs'), 0o644);
  }
  writeFileSync(join(root, 'manifest.json'), JSON.stringify({ head: 'a'.repeat(40), base: 'b'.repeat(40), ...(focused?{mode:'shadow',context_profile:'focused-v1'}:{}), trees: { head: ['a.mjs'], base: ['a.mjs'] }, files: [{ path: 'a.mjs', status: 'modified', patch: '+export const value = 42;' }] }));
  if (engine === 'probe') {
    const dependencies = join(root, 'dependencies'); mkdirSync(dependencies); chmodSync(dependencies, 0o755);
    const tools = new SourceTools({ root, stage: 'verify', dependencies, image: process.env.REVIEW_PROBE_IMAGE });
    process.env.REVIEW_API_KEY = 'fake-host-secret'; process.env.GITHUB_TOKEN = 'fake-host-token';
    const result = await tools.call('run_probe', { ref: 'head', script: `import assert from 'node:assert/strict'; import fs from 'node:fs'; import net from 'node:net'; import {value} from '/repo/head/a.mjs'; assert.equal(value,42); assert.equal(process.env.REVIEW_API_KEY,undefined); assert.equal(process.env.GITHUB_TOKEN,undefined); assert.throws(()=>fs.writeFileSync('/repo/head/a.mjs','changed')); const online=await new Promise(resolve=>{const s=net.connect({host:'1.1.1.1',port:80});s.on('connect',()=>{s.destroy();resolve(true)});s.on('error',()=>resolve(false));s.setTimeout(500,()=>{s.destroy();resolve(false)});}); assert.equal(online,false); console.log('READ_ONLY NO_SECRETS NO_NETWORK');` });
    assert.equal(result.exit_code, 0, result.stderr); assert.match(result.stdout, /NO_NETWORK/);
    console.log('PASS: Docker probe is read-only, credential-free and network-isolated');
  } else {
    const runtime = join(root, 'runtime'); mkdirSync(runtime);
    const answer = { head: 'a'.repeat(40), base: 'b'.repeat(40), summary: 'Mock transport smoke only', findings: [], omissions: [] };
    let requests = 0, toolsSeen = [], reviewStep=0, noTools=0, compactionRequests=0, titleRequests=0;
    server = createServer(async (req, res) => {
      let raw = ''; for await (const chunk of req) raw += chunk;
      if (req.method !== 'POST') { res.end('{}'); return; }
      let body; try { body = JSON.parse(raw); } catch { res.end('{}'); return; }
      requests++; toolsSeen = body.tools?.map(t => t.name || t.function?.name) || [];
      if(forceCompaction)assert.ok((body.max_tokens??body.max_completion_tokens)>0&&(body.max_tokens??body.max_completion_tokens)<=4000,'Compactor and reviewer must both send the configured output cap');
      const readTool = toolsSeen.find(x => x.endsWith(focused?'read_next':'read_file'));

      const submitTool = toolsSeen.find(x => x.endsWith('submit_review'));
      const changesTool = toolsSeen.find(x => x.endsWith('changes'));
      const hasResult = body.messages?.some(m => m.role === 'tool' || Array.isArray(m.content) && m.content.some(c => c.type === 'tool_result'));
      const hasSubmission = body.messages?.some(m => m.role === 'tool' && m.tool_call_id === 'submit1');
      const hasChanges = body.messages?.some(m => m.role === 'tool' && m.tool_call_id === 'changes1');
      const hasRead = body.messages?.some(m => m.role === 'tool' && m.tool_call_id === 'read1');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (engine === 'opencode') {
        const emit = data => res.write('data: ' + JSON.stringify(data) + '\n\n');
        if(forceCompaction&&!readTool){noTools++;const system=body.messages?.filter(m=>m.role==='system').map(m=>String(m.content)).join('\n')||'';if(system.startsWith('You are a context summarization agent.'))compactionRequests++;if(system.startsWith('You are a title generator.'))titleRequests++;emit({id:'summary',object:'chat.completion.chunk',choices:[{index:0,delta:{role:'assistant',content:'The task is to inspect synthetic a.mjs using MCP, then submit the provided empty report. Continue with read_next and submit_review.'},finish_reason:null}]});emit({choices:[{index:0,delta:{},finish_reason:'stop'}],usage:{prompt_tokens:7777,completion_tokens:77,total_tokens:7854}});res.end('data: [DONE]\n\n');return;}
        if(forceCompaction)reviewStep++;
        if ((forceCompaction?reviewStep===1:!hasChanges) && changesTool) {
          emit({ id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'changes1', type: 'function', function: { name: changesTool, arguments: '{}' } }] }, finish_reason: null }] });
          emit({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
        } else if ((forceCompaction?reviewStep===2:!hasRead) && readTool) {
          emit({ id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'read1', type: 'function', function: { name: readTool, arguments: JSON.stringify(focused?{}:{ ref: 'head', path: 'a.mjs', start: 1, count: 2 }) } }] }, finish_reason: null }] });
          emit({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
        } else if ((forceCompaction?reviewStep===3:!hasSubmission) && submitTool) {
          emit({ id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'submit1', type: 'function', function: { name: submitTool, arguments: JSON.stringify(answer) } }] }, finish_reason: null }] });
          emit({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
        } else {
          emit({ id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: 'Structured review submitted successfully.' }, finish_reason: null }] });
          emit({ choices: [{ index: 0, delta: {}, finish_reason: truncated ? 'length' : 'stop' }] });
        }
        if(forceCompaction)emit({choices:[],usage:{prompt_tokens:reviewStep===1?30000:1000,completion_tokens:100,total_tokens:reviewStep===1?30100:1100}});
        res.end('data: [DONE]\n\n'); return;
      }
      const tool = !hasResult ? readTool : toolsSeen.find(x => x === 'StructuredOutput');
      const input = !hasResult ? { ref: 'head', path: 'a.mjs', start: 1, count: 2 } : answer;
      const emit = data => res.write('event: ' + data.type + '\ndata: ' + JSON.stringify(data) + '\n\n');
      emit({ type: 'message_start', message: { id: 'msg_' + requests, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 0 } } });
      emit({ type: 'content_block_start', index: 0, content_block: tool ? { type: 'tool_use', id: 'call_' + requests, name: tool, input: {} } : { type: 'text', text: '' } });
      emit({ type: 'content_block_delta', index: 0, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(input) } : { type: 'text_delta', text: JSON.stringify(answer) } });
      emit({ type: 'content_block_stop', index: 0 });
      emit({ type: 'message_delta', delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 100 } });
      emit({ type: 'message_stop' }); res.end();
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const endpoint = 'http://127.0.0.1:' + server.address().port;
    const provider = { engine, baseUrl: endpoint + '/v1', model: 'claude-sonnet-4-5-20250929' };
    const config = agentConfiguration({ root, runtime, stage: 'discover', dependencies: runtime, provider, ...(focused?{profile:'focused-v1',outputTokens:4000,maxTurns:16}:{}) });
    writeFileSync(join(runtime, 'claude-mcp.json'), JSON.stringify(config.claudeMcp)); writeFileSync(join(runtime, 'opencode.json'), JSON.stringify(config.opencode));
    const prompt = 'Use the review MCP read_file tool to read head a.mjs lines 1-2, then ' + (engine === 'opencode' ? 'call submit_review with this exact object and finish with a short acknowledgement: ' : 'return exactly this JSON as final output (no markdown): ') + JSON.stringify(answer);
    // Match the Action parser's variadic-zero --tools flag; MCP is inline as in production.
    const args = engine === 'claude' ? ['-p', prompt, '--restricted', '--tools', '--strict-mcp-config', '--setting-sources', 'user', '--mcp-config', JSON.stringify(config.claudeMcp), '--allowedTools', 'mcp__review__*', '--max-turns', '6', '--model', provider.model, '--no-session-persistence', '--output-format', 'json', '--json-schema', JSON.stringify(DISCOVERY_SCHEMA)] : ['run', '--format', 'json', '--agent', 'review', '--model', 'review/' + provider.model, prompt];
    const home = join(root, 'home'); mkdirSync(home);
    const executable = engine === 'claude' ? process.env.CLAUDE_EXECUTABLE || 'claude' : process.env.OPENCODE_EXECUTABLE || 'opencode';
    const child = spawn(executable, args, { cwd: runtime, env: { PATH: process.env.PATH, HOME: home, NO_PROXY: '127.0.0.1,localhost', REVIEW_API_KEY: 'fake-test-only', ANTHROPIC_API_KEY: 'fake-test-only', ANTHROPIC_BASE_URL: endpoint, OPENCODE_CONFIG: join(runtime, 'opencode.json'), OPENCODE_DISABLE_PROJECT_CONFIG: 'true', OPENCODE_DISABLE_AUTOUPDATE: 'true', OPENCODE_DISABLE_MODELS_FETCH: 'true' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = ''; child.stdout.on('data', d => stdout += d); child.stderr.on('data', d => stderr += d);
    const timer = setTimeout(() => child.kill('SIGKILL'), 45000);
    const code = await new Promise((done, fail) => { child.on('close', done); child.on('error', fail); }); clearTimeout(timer);
    assert.equal(code, 0, stderr);
    const submitted = engine === 'opencode' ? loadSubmission(root, 'discover', 'fake-test-only') : undefined;
    if (truncated) assert.throws(() => parseOpenCodeOutput(stdout, 'discover', 'fake-test-only', submitted), /complete|finish/);
    else {
      const actual = engine === 'claude' ? JSON.parse(stdout).structured_output : parseOpenCodeOutput(stdout, 'discover', 'fake-test-only', submitted).data;
      assert.deepEqual(actual, answer);
    }
    const ledger = readFileSync(join(root, 'discover-tools.jsonl'), 'utf8'); assert.match(ledger, /"type":"read"/);
    if (engine === 'opencode') assert.match(ledger, /"type":"submission"/);
    if(focused)assert.match(ledger,/"via":"read_next"/);
    if(forceCompaction){assert.equal(compactionRequests,1,'Real pinned CLI compaction request must occur');assert.equal(titleRequests,0,'Focused profile disables unaccounted title requests');const events=stdout.split('\n').flatMap(l=>{try{return[JSON.parse(l)];}catch{return[];}});const m=usageMetrics('opencode',events);assert.equal(m.input_tokens,40777,'Compactor usage must be included in CLI counters');assert.equal(m.output_tokens,477);assert.equal(m.intermediate_stop_events,1);const guard=usageBudget({inputLimit:35000,outputLimit:20000});assert.equal(guard.push(stdout),'input_limit');assert.equal(guard.input,37777,'Compactor step must trigger usage guard before subsequent review requests');console.log('PASS: pinned CLI compacted context with zero tools, preserved typed submission, counted compactor usage and enforced its usage guard');}
    assert.ok(requests >= 2);
    assert.ok(toolsSeen.length > 0 && toolsSeen.every(t => /^review_|^mcp__review__|^StructuredOutput$/.test(t)), 'Unexpected built-in tool exposed to the agent');
    console.log(truncated ? 'PASS: OpenCode truncated stream was rejected despite valid JSON and CLI exit 0' : `PASS: ${engine}${focused?' focused':''} CLI used constrained MCP source tools and returned structured JSON against a local fake API`);
  }
} finally { server?.close(); rmSync(root, { recursive: true, force: true }); }
