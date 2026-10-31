import test from 'node:test';
import assert from 'node:assert/strict';
import { selectProvider } from './provider.mjs';
import { buildReview, formatComment, mayPublish } from './contracts.mjs';
import { SourceTools, probeCommand } from './source.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, statSync, readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAgentOutput, publishReview, agentConfiguration, usageMetrics, parseOpenCodeOutput, snapshots, prepare } from './control.mjs';
import { evaluateReport } from './eval.mjs';
import { saveSubmission, loadSubmission, submissionTool, submissionPath } from './submission.mjs';
import { auditReview, auditChunks } from './audit.mjs';

const SHA = 'a'.repeat(40), BASE = 'b'.repeat(40);
const meta = { head: SHA, base: BASE, number: 12, repository: 'owner/repo', engine: 'claude', model: 'test-model' };
const finding = { id: 'F1', severity: 'P2', title: 'Wrong environment', path: 'web/editor.html', line: 2, quote: 'return true;', trigger: 'Edit while save is pending', impact: 'The selected environment differs from the request header.', reasoning: 'The guard accepts the old snapshot after the form changes.', fix: 'Keep the guard closed while dirty.', base_status: 'introduced' };
const discovery = { head: SHA, base: BASE, summary: 'Review editor', findings: [finding], omissions: [] };
const currentCaller = { scope: 'current_entrypoint', entrypoint: { path: finding.path, line: 2, quote: finding.quote }, caller: { path: finding.path, line: 2, quote: finding.quote }, input_origin: 'The editable form supplies the selected environment.', scenario: 'Edit while the save response is pending.', constraints: 'The current handler allows editing while the request is pending.' };
const verification = { head: SHA, base: BASE, decisions: [{ id: 'F1', status: 'confirmed', reason: 'The response returns a path even though the current form is dirty.', evidence: { kind: 'source', path: finding.path, line: 2, quote: finding.quote, probe_id: null }, reachability: currentCaller }], limitations: [] };
const source = { lines: () => ['// first', 'return true;', '// last'] };
const events = [{ type: 'read', stage: 'verify', ref: 'head', path: finding.path, start: 1, end: 3 }];
const clone = x => structuredClone(x);

test('publishes only independently confirmed candidates with real source evidence', () => {
  const report = buildReview(meta, discovery, verification, source, events);
  assert.equal(report.findings.length, 1);
  assert.match(formatComment(report), /auto-review:agent-v4:12:/);
  assert.match(formatComment(report), /Đối chiếu source/);
  assert.doesNotMatch(formatComment(report), /đã chạy test/i);
});
test('a rejection removes the finding rather than leaving it in the blocking list', () => {
  const v = clone(verification); v.decisions[0].status = 'rejected';
  const report = buildReview(meta, discovery, v, source, events);
  assert.equal(report.findings.length, 0);
  assert.match(formatComment(report), /Chưa phát hiện lỗi được xác nhận/);
});
test('an uncertain candidate is separated without a severity or merge recommendation', () => {
  const v = clone(verification); v.decisions[0].status = 'uncertain';
  const report = buildReview(meta, discovery, v, source, events);
  assert.equal(report.findings.length, 0);
  assert.equal(report.uncertain.length, 1);
  assert.doesNotMatch(formatComment(report), /\[P2\]/);
});
test('helper-only and hypothetical inputs cannot become confirmed findings even with a valid probe', () => {
  for (const scope of ['helper_only', 'hypothetical', 'unknown', null]) {
    const v = clone(verification);
    v.decisions[0].reachability = scope ? { ...clone(currentCaller), scope } : null;
    v.decisions[0].evidence = { ...v.decisions[0].evidence, kind: 'probe', probe_id: 'p1' };
    const report = buildReview(meta, discovery, v, source, [...events, { type: 'probe', stage: 'verify', ref: 'head', probe_id: 'p1', exit_code: 0, stdout: 'helper crashes', script_sha256: SHA }]);
    assert.equal(report.findings.length, 0);
    assert.equal(report.uncertain.length, 1);
    assert.doesNotMatch(formatComment(report), /\[P2\]/);
  }
});
test('a confirmed current caller must be quoted and read independently by the verifier', () => {
  const v = clone(verification); v.decisions[0].reachability.caller.path = 'web/caller.mjs';
  const report = buildReview(meta, discovery, v, source, events);
  assert.equal(report.findings.length, 0);
  assert.equal(report.uncertain.length, 1);
  const valid = buildReview(meta, discovery, v, source, [...events, { type: 'read', stage: 'verify', ref: 'head', path: 'web/caller.mjs', start: 1, end: 3 }]);
  assert.equal(valid.findings.length, 1);
  assert.match(formatComment(valid), /caller\.mjs/);
});
test('rejected discovery claims cannot survive as a public summary', () => {
  const d = clone(discovery), v = clone(verification);
  d.summary = 'CONFIRMED P1: invented destructive bug'; v.decisions[0].status = 'rejected';
  const report = buildReview(meta, d, v, source, events);
  assert.doesNotMatch(formatComment(report), /invented destructive bug/);
  assert.equal(report.discovery_summary, d.summary);
});
test('a verifier with no candidates needs the full diff but no source read; candidates still require reading', () => {
  const m = { ...meta, files: [{ path: finding.path }], trees: { head: [finding.path], base: [] } };
  const empty = { ...discovery, findings: [] }, noDecisions = { ...verification, decisions: [] };
  const discoverRead = [{ type: 'changes', stage: 'discover', paths: [finding.path] }, { type: 'read', stage: 'discover', ref: 'head', path: finding.path, start: 1, end: 3 }];
  const ledger = [...discoverRead, { type: 'changes', stage: 'verify', paths: [finding.path] }];
  const report = buildReview(m, empty, noDecisions, source, ledger);
  assert.equal(report.findings.length, 0);
  assert.deepEqual(report.coverage.verify.unread_changed, [finding.path]);
  assert.ok(report.omissions.some(o => o.startsWith('verify: chưa đọc source')));
  assert.throws(() => buildReview(m, empty, noDecisions, source, discoverRead), /verify diff coverage/);
  assert.throws(() => buildReview(m, discovery, verification, source, ledger), /verify source coverage/);
  assert.throws(() => buildReview(m, empty, noDecisions, source, [{ type: 'changes', stage: 'discover', paths: [finding.path] }, ...ledger.slice(2)]), /discover source coverage/);
});
test('coverage reports actual read paths and calls rather than implying full review', () => {
  const m = { ...meta, files: [{ path: finding.path }, { path: 'web/unread.mjs' }], trees: { head: [finding.path, 'web/unread.mjs'], base: [] } };
  const ledger = ['discover', 'verify'].flatMap(stage => [{ type: 'changes', stage, paths: [finding.path, 'web/unread.mjs'] }, { type: 'read', stage, ref: 'head', path: finding.path, start: 1, end: 3, chars: 45 }]);
  const report = buildReview(m, discovery, verification, source, ledger);
  assert.equal(report.coverage.discover.read_changed_files, 1);
  assert.equal(report.coverage.discover.changed_files, 2);
  assert.equal(report.coverage.discover.source_chars, 45);
  assert.deepEqual(report.coverage.verify.unread_changed, ['web/unread.mjs']);
});
test('usage metrics distinguish cache counters, CLI estimates and unknown billing', () => {
  const m = usageMetrics('opencode', [{ type: 'step_finish', part: { tokens: { input: 120, output: 10, cache: { read: 100, write: 5 } }, cost: 0 } }]);
  assert.equal(m.cache_read_tokens, 100);
  assert.equal(m.cache_write_tokens, 5);
  assert.equal(m.cli_cost_estimate_usd, 0);
  assert.equal(m.billed_cost_usd, null);
});
test('audit exports bind source receipts to the reviewed SHA and survive Unicode chunk boundaries', () => {
  const f = fixture();
  try {
    const report = buildReview(meta, discovery, verification, source, events);
    for (const [file, data] of [['review.json', report], ['candidates.json', discovery], ['verification.json', verification]]) writeFileSync(join(f.root, file), JSON.stringify(data));
    writeFileSync(join(f.root, 'verify-tools.jsonl'), events.map(e => JSON.stringify(e)).join('\n'));
    const audit = auditReview(f.root);
    assert.equal(audit.meta.head, SHA);
    assert.equal(audit.stages.verify.counts.read, 1);
    const value = { ...audit, unicode: '😀Đường gọi'.repeat(2000) };
    const chunks = auditChunks(value);
    assert.ok(chunks.length > 1);
    assert.deepEqual(JSON.parse(chunks.map(c => c.chunk).join('')), value);
  } finally { f.cleanup(); }
});
test('an incomplete audit exposes partial evidence and never masquerades as a clean review', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.root, 'candidates.json'), JSON.stringify(discovery));
    const audit = auditReview(f.root);
    assert.equal(audit.completed, false);
    assert.equal(audit.findings, null);
    assert.equal(audit.meta.head, SHA);
    assert.equal(audit.discovery.findings[0].id, 'F1');
    assert.equal(audit.verification, null);
  } finally { f.cleanup(); }
});
test('bad or rejected quotes cannot discard other independently confirmed findings', () => {
  const d = clone(discovery), v = clone(verification);
  d.findings.push({ ...finding, id: 'F2', quote: 'invented();' });
  v.decisions.push({ ...v.decisions[0], id: 'F2', status: 'rejected' });
  assert.equal(buildReview(meta, d, v, source, events).findings.length, 1);
  v.decisions[1].status = 'confirmed';
  const report = buildReview(meta, d, v, source, events);
  assert.equal(report.findings.length, 1);
  assert.equal(report.uncertain.length, 1);
  assert.match(report.uncertain[0].reason, /quote/);
});
test('unread or invalid evidence is quarantined without publishing its severity', () => {
  for (const [e, ledger] of [[{ ...verification.decisions[0].evidence, quote: 'invented();' }, events], [verification.decisions[0].evidence, []]]) {
    const v = clone(verification); v.decisions[0].evidence = e;
    const report = buildReview(meta, discovery, v, source, ledger);
    assert.equal(report.findings.length, 0);
    assert.equal(report.uncertain.length, 1);
    assert.doesNotMatch(formatComment(report), /\[P2\]/);
  }
});
test('same bug with a different title is collapsed without losing independent bugs on the same line', () => {
  const d = clone(discovery), v = clone(verification);
  d.findings.push({ ...finding, id: 'F2', title: 'A differently worded title' });
  v.decisions.push({ ...v.decisions[0], id: 'F2' });
  assert.equal(buildReview(meta, d, v, source, events).findings.length, 1);
  d.findings[1].trigger = 'Delete the project while another user saves';
  d.findings[1].impact = 'An orphaned saved record remains';
  assert.equal(buildReview(meta, d, v, source, events).findings.length, 2);
});
test('public model text cannot embed Markdown links, images, HTML or mentions', () => {
  const report = buildReview(meta, discovery, verification, source, events);
  const payload = '![tracker](https://evil.example/p) [go](https://evil.example) <img src=x> @someone &#64;someone';
  report.summary = payload; report.findings[0].fix = payload;
  report.findings[0].path = 'web/a](b).mjs';
  const body = formatComment(report);
  assert.ok(!body.includes('![tracker]('));
  assert.ok(!body.includes('[go]('));
  assert.ok(!body.includes('<img'));
  assert.ok(!body.includes('@someone'));
  assert.ok(!body.includes('&#64;someone'));
  assert.ok(body.includes('/web/a%5D%28b%29.mjs#L2'));
});
test('rejects stale SHA, missing decisions, invented candidates, quotes and unread evidence', () => {
  const v = clone(verification); v.head = BASE;
  assert.throws(() => buildReview(meta, discovery, v, source, events), /SHA/);
  assert.throws(() => buildReview(meta, discovery, { ...verification, decisions: [] }, source, events), /decision/);
  const bad = clone(verification); bad.decisions[0].id = 'F99';
  assert.throws(() => buildReview(meta, discovery, bad, source, events), /candidate/);
  const invented = clone(discovery); invented.findings[0].quote = 'nonexistent();';
  assert.equal(buildReview(meta, invented, verification, source, events).findings.length, 0);
  assert.equal(buildReview(meta, discovery, verification, source, []).findings.length, 0);
});
test('probe evidence must reference a probe actually executed in the verifier session', () => {
  const v = clone(verification); v.decisions[0].evidence = { ...v.decisions[0].evidence, kind: 'probe', probe_id: 'p1' };
  assert.equal(buildReview(meta, discovery, v, source, events).findings.length, 0);
  const report = buildReview(meta, discovery, v, source, [...events, { type: 'probe', stage: 'verify', probe_id: 'p1', ref: 'head', exit_code: 0, script_sha256: 'c'.repeat(64), stdout: 'actual', stderr: '' }]);
  assert.match(formatComment(report), /Probe cách ly/);
});
test('publisher skips shadow, closed, draft, fork, stale and duplicated SHA', () => {
  const pr = { state: 'open', draft: false, head: { sha: SHA, repo: { full_name: 'owner/repo' } }, base: { sha: BASE } };
  assert.equal(mayPublish(meta, pr, [], 'shadow'), false);
  assert.equal(mayPublish(meta, pr, [], 'comment'), true);
  assert.equal(mayPublish(meta, { ...pr, state: 'closed' }, [], 'comment'), false);
  assert.equal(mayPublish(meta, { ...pr, draft: true }, [], 'comment'), false);
  assert.equal(mayPublish(meta, { ...pr, head: { ...pr.head, sha: BASE } }, [], 'comment'), false);
  assert.equal(mayPublish(meta, { ...pr, head: { ...pr.head, repo: { full_name: 'attacker/fork' } } }, [], 'comment'), false);
  assert.equal(mayPublish(meta, pr, [{ user: { login: 'github-actions[bot]' }, body: `<!-- auto-review:agent-v4:12:${SHA}:${BASE} -->` }], 'comment'), false);
  assert.equal(mayPublish(meta, pr, [{ user: { login: 'someone' }, body: `<!-- auto-review:agent-v4:12:${SHA}:${BASE} -->` }], 'comment'), true);
});

const config = { baseUrl: 'https://provider.example/v1', model: 'custom/claude', apiKey: 'fake-key', engine: 'auto' };
function fakeProvider(protocol) {
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url: String(url), body: JSON.parse(opts.body), opts });
    const b = calls.at(-1).body;
    if (String(url).endsWith('/messages') && protocol === 'chat') return new Response('', { status: 404 });
    const nonce = b.messages[0].content.match(/NONCE:([a-z0-9-]+)/)[1];
    if (b.stream) return new Response(protocol === 'chat'
      ? `data: ${JSON.stringify({ choices: [{ delta: { content: 'READY:' + nonce } }] })}\n\ndata: [DONE]\n\n`
      : `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'READY:' + nonce } })}\n\nevent: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
    return Response.json(protocol === 'chat'
      ? { choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id: 'call1', type: 'function', function: { name: 'report_capability', arguments: JSON.stringify({ nonce }) } }] } }] }
      : { content: [{ type: 'tool_use', id: 'call1', name: 'report_capability', input: { nonce } }], stop_reason: 'tool_use' });
  };
  return { fetchFn, calls };
}
test('selects Claude only after a successful Messages tool round trip and stream', async () => {
  const p = fakeProvider('anthropic');
  const selected = await selectProvider(config, p.fetchFn);
  assert.equal(selected.engine, 'claude');
  assert.equal(selected.baseUrl, 'https://provider.example');
  assert.equal(p.calls.length, 2);
  assert.equal(p.calls[1].body.messages[2].content[0].type, 'tool_result');
  assert.equal(p.calls[0].opts.redirect, 'error');
});
test('falls back to OpenCode only when the Messages endpoint is unsupported and Chat tools work', async () => {
  const p = fakeProvider('chat');
  const selected = await selectProvider(config, p.fetchFn);
  assert.equal(selected.engine, 'opencode');
  assert.equal(p.calls.length, 3);
  assert.match(p.calls[1].url, /v1\/chat\/completions$/);
  assert.equal(p.calls[2].body.messages[2].role, 'tool');
});
test('auth, throttling and transient errors do not silently select a different engine', async () => {
  for (const status of [401, 403, 429, 502, 503, 504]) {
    let calls = 0;
    await assert.rejects(selectProvider(config, async () => { calls++; return new Response('private response', { status }); }), /Provider HTTP/);
    assert.equal(calls, 1);
  }
});
test('the tool challenge explicitly requests non-streaming JSON from either protocol', async () => {
  for (const protocol of ['anthropic', 'chat']) {
    const p = fakeProvider(protocol);
    const selected = await selectProvider({ ...config, engine: protocol === 'chat' ? 'opencode' : 'claude' }, async (url, opts) => {
      const body = JSON.parse(opts.body);
      // This gateway defaults to SSE unless the client explicitly disables streaming.
      if (!Object.hasOwn(body, 'stream')) return new Response('data: {"private":"fake-key"}\n\n', { headers: { 'content-type': 'text/event-stream' } });
      assert.equal(opts.headers.Accept, body.stream ? 'text/event-stream' : 'application/json');
      return p.fetchFn(url, opts);
    });
    assert.equal(selected.engine, protocol === 'chat' ? 'opencode' : 'claude');
  }
});
test('gateway protocol failures identify both endpoints and response shape without exposing content', async () => {
  for (const [body, contentType, shape] of [
    ['<!doctype html><html>fake-key PRIVATE</html>', 'text/html', 'html'],
    ['data: {"private":"fake-key PRIVATE"}\n\n', 'text/event-stream', 'event-stream'],
    ['', 'application/json', 'empty'],
    ['{broken fake-key PRIVATE', 'application/json', 'invalid-json'],
  ]) {
    await assert.rejects(selectProvider(config, async () => new Response(body, { headers: { 'content-type': contentType } })), error => {
      assert.match(error.message, /Messages.*Chat Completions/);
      assert.match(error.message, /tool challenge.*HTTP 200/);
      assert.ok(error.message.includes(`format=${shape}`));
      assert.match(error.message, /bytes=\d+/);
      assert.doesNotMatch(error.message, /fake-key|PRIVATE|doctype|<html>/);
      return true;
    });
  }
});
test('unsupported Messages may fall back but a Chat authentication failure remains visible', async () => {
  await assert.rejects(selectProvider(config, async url => String(url).endsWith('/messages')
    ? new Response('<html>private</html>', { status: 404 })
    : new Response('fake-key private', { status: 401 })), error => {
    assert.match(error.message, /Messages.*HTTP 404.*Chat Completions.*HTTP 401/);
    assert.doesNotMatch(error.message, /fake-key|private/);
    return true;
  });
});
test('a JSON response to a stream request reports its shape and missing terminal without leaking text', async () => {
  const p = fakeProvider('chat');
  await assert.rejects(selectProvider(config, async (url, opts) => {
    if (JSON.parse(opts.body).stream) return Response.json({ choices: [{ message: { content: 'fake-key PRIVATE' }, finish_reason: 'stop' }] });
    return p.fetchFn(url, opts);
  }), error => {
    assert.match(error.message, /Chat Completions stream/);
    assert.match(error.message, /format=json/);
    assert.match(error.message, /frames=0/);
    assert.match(error.message, /terminal=false/);
    assert.match(error.message, /ready_match=false/);
    assert.doesNotMatch(error.message, /fake-key|PRIVATE/);
    return true;
  });
});
test('a mismatched streamed answer is distinguished from a missing stream terminator', async () => {
  const p = fakeProvider('chat');
  await assert.rejects(selectProvider(config, async (url, opts) => JSON.parse(opts.body).stream
    ? new Response('data: {"choices":[{"delta":{"content":"fake-key PRIVATE"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
    : p.fetchFn(url, opts)), error => {
    assert.match(error.message, /Chat Completions stream/);
    assert.match(error.message, /format=event-stream/);
    assert.match(error.message, /frames=1/);
    assert.match(error.message, /terminal=true/);
    assert.match(error.message, /ready_match=false/);
    assert.match(error.message, /text_chars=\d+/);
    assert.doesNotMatch(error.message, /fake-key|PRIVATE/);
    return true;
  });
});
test('a failed Messages tool challenge exposes only safe boolean diagnostics', async () => {
  await assert.rejects(selectProvider({ ...config, engine: 'claude' }, async () => Response.json({ content: [{ type: 'text', text: 'fake-key PRIVATE' }], stop_reason: 'fake-key PRIVATE' })), error => {
    assert.match(error.message, /Messages tool challenge/);
    assert.match(error.message, /tool_call=false/);
    assert.match(error.message, /nonce_match=false/);
    assert.match(error.message, /tool_stop=false/);
    assert.doesNotMatch(error.message, /fake-key|PRIVATE/);
    return true;
  });
});
test('Chat streaming may terminate with an explicit stop frame without a DONE sentinel', async () => {
  const p = fakeProvider('chat');
  const selected = await selectProvider(config, async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (!body.stream) return p.fetchFn(url, opts);
    const nonce = body.messages[0].content.match(/NONCE:([a-z0-9-]+)/)[1];
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'READY:' + nonce }, finish_reason: null }] })}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n`);
  });
  assert.equal(selected.engine, 'opencode');
});
test('correct Chat text alone cannot pass a cut-off or failed stream', async () => {
  for (const ending of ['', 'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n', 'data: {"error":{"message":"fake-key PRIVATE"}}\n\ndata: [DONE]\n\n']) {
    const p = fakeProvider('chat');
    await assert.rejects(selectProvider(config, async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (!body.stream) return p.fetchFn(url, opts);
      const nonce = body.messages[0].content.match(/NONCE:([a-z0-9-]+)/)[1];
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'READY:' + nonce }, finish_reason: null }] })}\n\n${ending}`);
    }), error => {
      assert.match(error.message, /stream/);
      assert.doesNotMatch(error.message, /fake-key|PRIVATE/);
      return true;
    });
  }
});
test('rejects incompatible tool calls, truncated streaming output and credential-bearing URLs', async () => {
  await assert.rejects(selectProvider({ ...config, engine: 'claude' }, async () => Response.json({ content: [{ type: 'text', text: 'Hello' }] })), /tool/);
  const p = fakeProvider('anthropic');
  await assert.rejects(selectProvider({ ...config, engine: 'claude' }, async (url, opts) => JSON.parse(opts.body).stream ? new Response('data: {"type":"content_block_delta","delta":{"text":"READY"}}\n\n', { headers: { 'content-type': 'text/event-stream' } }) : p.fetchFn(url, opts)), /stream/);
  for (const baseUrl of ['http://example.com', 'https://user:pass@example.com/v1', 'https://example.com/v1?key=secret']) await assert.rejects(selectProvider({ ...config, baseUrl }, p.fetchFn), /HTTPS/);
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'review-source-'));
  for (const ref of ['head', 'base']) { mkdirSync(join(root, ref, 'web'), { recursive: true }); writeFileSync(join(root, ref, 'web/a.mjs'), '// first\nreturn true;\n// last\n'); }
  writeFileSync(join(root, 'manifest.json'), JSON.stringify({ ...meta, trees: { head: ['web/a.mjs'], base: ['web/a.mjs'] }, files: [{ path: 'web/a.mjs', status: 'modified', patch: '+return true;' }] }));
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
test('source tools read numbered ranges and search files outside the original diff context', async () => {
  const f = fixture();
  try {
    const tools = new SourceTools({ root: f.root, stage: 'verify' });
    const read = await tools.call('read_file', { ref: 'head', path: 'web/a.mjs', start: 2, count: 1 });
    assert.equal(read.text, '2: return true;');
    assert.equal(read.total_lines, 3);
    assert.equal((await tools.call('search', { ref: 'head', query: 'return true' })).matches[0].line, 2);
    assert.equal((await tools.call('list_files', { ref: 'base' })).paths[0], 'web/a.mjs');
    assert.equal((await tools.call('changes', {})).files[0].path, 'web/a.mjs');
    await assert.rejects(tools.call('shell', { command: 'env' }), /Unknown tool/);
  } finally { f.cleanup(); }
});
test('CRLF source has real line counts and matching multi-line quotes', async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.root, 'head/web/a.mjs'), '// first\r\nreturn true;\r\n// last\r\n');
    const tools = new SourceTools({ root: f.root, stage: 'verify' });
    const read = await tools.call('read_file', { ref: 'head', path: 'web/a.mjs', start: 1, count: 3 });
    assert.equal(read.total_lines, 3);
    assert.equal(read.text, '1: // first\n2: return true;\n3: // last');
    assert.equal(read.next_start, null);
    const d = clone(discovery), v = clone(verification);
    d.findings[0].path = 'web/a.mjs'; d.findings[0].quote = 'return true;\n// last';
    v.decisions[0].evidence = { ...v.decisions[0].evidence, path: 'web/a.mjs', quote: d.findings[0].quote };
    v.decisions[0].reachability.entrypoint.path = 'web/a.mjs';
    v.decisions[0].reachability.caller.path = 'web/a.mjs';
    assert.equal(buildReview(meta, d, v, tools, tools.events).findings.length, 1);
    writeFileSync(join(f.root, 'head/web/a.mjs'), '');
    assert.equal((await tools.call('read_file', { ref: 'head', path: 'web/a.mjs' })).total_lines, 0);
  } finally { f.cleanup(); }
});
test('source tools reject traversal, absolute paths and symlinks into host files', async () => {
  const f = fixture();
  try {
    const tools = new SourceTools({ root: f.root, stage: 'verify' });
    for (const path of ['../../etc/passwd', '/etc/passwd', 'web/../a.mjs', 'web\\a.mjs']) await assert.rejects(tools.call('read_file', { ref: 'head', path }), /path/);
    symlinkSync('/etc/passwd', join(f.root, 'head/web/link.mjs'));
    await assert.rejects(tools.call('read_file', { ref: 'head', path: 'web/link.mjs' }), /path/);
    await assert.rejects(tools.call('read_file', { ref: 'other', path: 'web/a.mjs' }), /ref/);
  } finally { f.cleanup(); }
});
test('probe command has no network, host credentials, shell or writable source mount', () => {
  const { command, args, env } = probeCommand({ root: '/tmp/source', ref: 'head', dependencies: '/tmp/deps', image: 'node:22-bookworm-slim', name: 'review-test' });
  assert.equal(command, 'docker');
  assert.ok(args.includes('--network=none'));
  assert.ok(args.includes('--read-only'));
  assert.ok(args.includes('--cap-drop=ALL'));
  assert.ok(args.includes('--security-opt=no-new-privileges'));
  assert.match(args.join(' '), /src=\/tmp\/source,dst=\/repo,readonly/);
  assert.equal(args.at(-1), '--input-type=module');
  assert.ok(!('REVIEW_API_KEY' in env));
  assert.ok(!('GITHUB_TOKEN' in env));
  assert.ok(!args.join(' ').includes('/var/run/docker.sock'));
});
test('probe receipts are generated by the tool and capture execution failure without calling it success', async () => {
  const f = fixture();
  try {
    const tools = new SourceTools({ root: f.root, stage: 'verify', runner: async () => ({ exit_code: 1, stdout: 'expected != actual', stderr: '' }) });
    const result = await tools.call('run_probe', { ref: 'head', script: "console.log('expected != actual');process.exit(1)" });
    assert.equal(result.exit_code, 1);
    assert.match(result.probe_id, /^probe-/);
    assert.equal(result.script_sha256.length, 64);
    assert.match(result.stdout, /expected != actual/);
    await assert.rejects(tools.call('run_probe', { ref: 'head', script: 'x'.repeat(40000) }), /script/);
  } finally { f.cleanup(); }
});
test('probe receipts retain the actual script for reachability audit', async () => {
  const f = fixture();
  try {
    const tools = new SourceTools({ root: f.root, stage: 'verify', runner: async () => ({ exit_code: 0, stdout: 'ok', stderr: '' }) });
    const result = await tools.call('run_probe', { ref: 'head', script: 'console.log("actual entrypoint probe");' });
    const receipt = JSON.parse(readFileSync(join(f.root, 'verify-tools.jsonl'), 'utf8').trim());
    assert.equal(receipt.script, 'console.log("actual entrypoint probe");');
    assert.equal(result.script, undefined);
  } finally { f.cleanup(); }
});

test('agent output refuses empty, prose, wrong-stage schema and secret echoes', () => {
  assert.deepEqual(parseAgentOutput(JSON.stringify(discovery), 'discover', 'fake-key'), discovery);
  assert.throws(() => parseAgentOutput('not JSON', 'discover', 'fake-key'), /JSON/);
  assert.throws(() => parseAgentOutput('{}', 'discover', 'fake-key'), /findings/);
  assert.throws(() => parseAgentOutput(JSON.stringify({ ...discovery, summary: 'fake-key' }), 'discover', 'fake-key'), /credential/);
});
test('agent JSON may be wrapped in one complete JSON fence but never extracted from prose', () => {
  for (const language of ['json', '']) assert.deepEqual(parseAgentOutput(`\n\`\`\`${language}\n${JSON.stringify(discovery)}\n\`\`\`\n`, 'discover', 'fake-key'), discovery);
  for (const raw of [`Here is the review:\n\`\`\`json\n${JSON.stringify(discovery)}\n\`\`\``, `\`\`\`json\n${JSON.stringify(discovery)}`, `\`\`\`json\n${JSON.stringify(discovery)}\n\`\`\`\nExtra explanation`]) {
    assert.throws(() => parseAgentOutput(raw, 'discover', 'fake-key'), /JSON/);
  }
  assert.throws(() => parseAgentOutput(`\`\`\`json\n${JSON.stringify({ ...discovery, summary: 'fake-key' })}\n\`\`\``, 'discover', 'fake-key'), /credential/);
});
test('structured submission validates stage, schema, SHAs and credentials before writing a fixed receipt', () => {
  const f = fixture();
  try {
    assert.deepEqual(submissionTool('discover').inputSchema.required, ['head', 'base', 'summary', 'findings', 'omissions']);
    assert.ok(submissionTool('verify').inputSchema.required.includes('decisions'));
    for (const [stage, data, key] of [
      ['discover', { ...discovery, head: BASE }, undefined],
      ['discover', verification, undefined],
      ['verify', discovery, undefined],
      ['discover', { ...discovery, unexpected: true }, undefined],
      ['discover', { ...discovery, findings: [{ ...finding, line: 0 }] }, undefined],
      ['discover', { ...discovery, findings: [{ ...finding, severity: 'P0' }] }, undefined],
      ['discover', { ...discovery, summary: 'fake-key' }, 'fake-key'],
    ]) assert.throws(() => saveSubmission(f.root, stage, data, key), /submission|credential/i);
    assert.throws(() => loadSubmission(f.root, 'discover'), /submission/i);
    saveSubmission(f.root, 'discover', discovery);
    assert.deepEqual(loadSubmission(f.root, 'discover'), discovery);
    assert.throws(() => loadSubmission(f.root, 'verify'), /submission/i);
    saveSubmission(f.root, 'verify', verification);
    assert.deepEqual(loadSubmission(f.root, 'verify'), verification);
    assert.throws(() => submissionTool('../head/a'), /stage/i);
  } finally { f.cleanup(); }
});
test('MCP submission returns missing coverage feedback before accepting a final receipt', async () => {
  const f = fixture();
  try {
    const tools = new SourceTools({ root: f.root, stage: 'verify' });
    await assert.rejects(tools.call('submit_review', verification), /diff coverage/);
    assert.equal(existsSync(submissionPath(f.root, 'verify')), false);
    await tools.call('changes');
    await assert.rejects(tools.call('submit_review', verification), /source coverage/);
    await tools.call('read_file', { ref: 'head', path: 'web/a.mjs' });
    assert.equal((await tools.call('submit_review', verification)).accepted, true);
    assert.deepEqual(loadSubmission(f.root, 'verify'), verification);
  } finally { f.cleanup(); }
});
test('MCP verify submission skips the source-read requirement only when discovery produced no candidates', async () => {
  const f = fixture();
  try {
    const empty = { head: SHA, base: BASE, decisions: [], limitations: [] };
    writeFileSync(join(f.root, 'candidates.json'), JSON.stringify({ ...discovery, findings: [] }));
    const tools = new SourceTools({ root: f.root, stage: 'verify' });
    await assert.rejects(tools.call('submit_review', empty), /diff coverage/);
    await tools.call('changes');
    assert.equal((await tools.call('submit_review', empty)).accepted, true);
    writeFileSync(join(f.root, 'candidates.json'), JSON.stringify(discovery));
    const withCandidates = new SourceTools({ root: f.root, stage: 'verify' });
    await withCandidates.call('changes');
    await assert.rejects(withCandidates.call('submit_review', verification), /source coverage/);
    const discover = new SourceTools({ root: f.root, stage: 'discover' });
    await discover.call('changes');
    await assert.rejects(discover.call('submit_review', { ...discovery, findings: [] }), /source coverage/);
  } finally { f.cleanup(); }
});
test('a structured submission survives a prose final answer but never a truncated CLI', () => {
  const raw = reason => [{ type: 'text', part: { text: 'Review complete; structured data was submitted.' } }, { type: 'step_finish', part: { reason } }].map(x => JSON.stringify(x)).join('\n');
  assert.deepEqual(parseOpenCodeOutput(raw('stop'), 'discover', 'fake-key', discovery).data, discovery);
  assert.throws(() => parseOpenCodeOutput(raw('length'), 'discover', 'fake-key', discovery), /complete|finish/);
});
test('OpenCode cannot reuse a receipt from an earlier invocation', () => {
  const f = fixture();
  try {
    const runtimeBase = join(f.root, 'runtime'), runtime = join(runtimeBase, 'review-discover');
    mkdirSync(runtime, { recursive: true });
    writeFileSync(join(f.root, 'provider.json'), JSON.stringify({ engine: 'opencode', model: 'test', baseUrl: 'https://unused.example/v1' }));
    writeFileSync(join(runtime, 'prompt.txt'), 'Submit a structured review');
    writeFileSync(join(runtime, 'started.txt'), String(Date.now()));
    const executable = join(f.root, 'cli');
    writeFileSync(executable, `#!${process.execPath}\nconsole.log(JSON.stringify({type:'step_finish',part:{reason:'stop'}}));\n`, { mode: 0o755 });
    saveSubmission(f.root, 'discover', discovery);
    assert.throws(() => execFileSync(process.execPath, [join(process.cwd(), '.github/review/control.mjs'), 'opencode', 'discover'], {
      env: { ...process.env, REVIEW_DATA_ROOT: f.root, RUNNER_TEMP: runtimeBase, OPENCODE_EXECUTABLE: executable, REVIEW_API_KEY: 'fake-test-only' }, stdio: ['ignore', 'pipe', 'pipe'],
    }), error => {
      assert.equal(error.status, 1);
      assert.match(error.stderr.toString(), /Missing structured submission/);
      return true;
    });
    assert.equal(existsSync(submissionPath(f.root, 'discover')), false);
    assert.equal(existsSync(join(f.root, 'candidates.json')), false);
  } finally { f.cleanup(); }
});
test('agent configurations share source tools but use independent sessions and exclude built-in tools', () => {
  const c = agentConfiguration({ root: '/tmp/source', runtime: '/tmp/runtime', stage: 'verify', dependencies: '/tmp/deps', provider: { engine: 'opencode', model: 'custom/claude', baseUrl: 'https://provider.example/v1' } });
  assert.equal(c.opencode.permission['*'], 'deny');
  assert.equal(c.opencode.permission['review_*'], 'allow');
  assert.ok(Number.isInteger(c.opencode.agent.review.steps));
  assert.equal(c.opencode.provider.review.options.apiKey, '{env:REVIEW_API_KEY}');
  assert.ok(c.claudeArgs.includes('--tools ""'));
  assert.ok(c.claudeArgs.includes('--strict-mcp-config'));
  assert.ok(!c.claudeArgs.includes('--resume'));
  assert.equal(c.claudeMcp.mcpServers.review.env.REVIEW_STAGE, 'verify');
});
test('agent budgets are configurable within hard limits and reject invalid settings before calls', () => {
  const options = { root: '/tmp/source', runtime: '/tmp/runtime', stage: 'verify', dependencies: '/tmp/deps', provider: { model: 'custom/claude', baseUrl: 'https://provider.example/v1' }, maxTurns: 60, outputTokens: 24000 };
  const c = agentConfiguration(options);
  assert.equal(c.opencode.agent.review.steps, 60);
  assert.equal(c.opencode.provider.review.models['custom/claude'].limit.output, 24000);
  assert.ok(c.claudeArgs.includes('--max-turns 60'));
  for (const limits of [{ maxTurns: 0 }, { maxTurns: 65 }, { maxTurns: 1.5 }, { outputTokens: NaN }, { outputTokens: 999999 }]) assert.throws(() => agentConfiguration({ ...options, ...limits }), /budget/);
});
test('publisher rechecks head after loading comments and never posts a stale or shadow report', async () => {
  const pr = { state: 'open', draft: false, head: { sha: SHA, repo: { full_name: 'owner/repo' } }, base: { sha: BASE } };
  const report = buildReview(meta, discovery, verification, source, events);
  let calls = 0, posted = [];
  const api = { getPR: async () => (++calls === 1 ? pr : { ...pr, head: { ...pr.head, sha: BASE } }), listComments: async () => [], postComment: async body => posted.push(body) };
  assert.equal((await publishReview(report, api, 'shadow')).posted, false);
  assert.equal(calls, 0);
  assert.equal((await publishReview(report, api, 'comment')).posted, false);
  assert.equal(posted.length, 0);
  calls = 0; api.getPR = async () => pr;
  assert.equal((await publishReview(report, api, 'comment')).posted, true);
  assert.equal(posted.length, 1);
  assert.match(posted[0], /Review tham khảo/);
});

test('evaluation requires complete human labels and cannot inflate precision by omitting false findings', () => {
  const fixture = { id: 'test', head: SHA, expected: ['real-bug'], reject_false_alarms: ['fake-bug'] };
  const report = { meta, findings: [{ id: 'F1' }, { id: 'F2' }] };
  const labels = { head: SHA, findings: [{ id: 'F1', valid: true, case_id: 'real-bug', severity_correct: true }, { id: 'F2', valid: false, case_id: 'fake-bug', severity_correct: false }] };
  assert.throws(() => evaluateReport(fixture, report, { ...labels, findings: labels.findings.slice(0, 1) }), /every/);
  const metrics = evaluateReport(fixture, report, labels);
  assert.equal(metrics.precision, 0.5);
  assert.equal(metrics.known_bug_recall, 1);
  assert.deepEqual(metrics.repeated_known_false_alarms, ['fake-bug']);
});

test('usage metrics distinguish missing billing data from zero and preserve real CLI counters', () => {
  const missing = usageMetrics('claude', []);
  assert.equal(missing.input_tokens, null);
  assert.equal(missing.cli_cost_estimate_usd, null);
  const claude = usageMetrics('claude', [{ type: 'result', usage: { input_tokens: 120, output_tokens: 60 }, total_cost_usd: 0.01 }]);
  assert.equal(claude.input_tokens, 120);
  assert.equal(claude.cli_cost_estimate_usd, 0.01);
  const open = usageMetrics('opencode', [{ type: 'step_finish', part: { tokens: { input: 100, output: 20 }, cost: 0.002 } }, { type: 'step_finish', part: { tokens: { input: 50, output: 10 }, cost: 0.001 } }]);
  assert.equal(open.input_tokens, 150);
  assert.equal(open.output_tokens, 30);
});

test('empty findings cannot masquerade as completed review when source tools were never used', () => {
  const m = { ...meta, files: [{ path: 'web/editor.html', status: 'modified' }], trees: { head: ['web/editor.html'], base: ['web/editor.html'] } };
  const d = { ...discovery, findings: [] }, v = { ...verification, decisions: [] };
  assert.throws(() => buildReview(m, d, v, source, []), /coverage/);
});

test('OpenCode must end with a real stop event even when truncated text is valid JSON', () => {
  const text = { type: 'text', part: { text: JSON.stringify(discovery) } };
  const raw = reason => [text, { type: 'step_finish', part: { reason } }].map(x => JSON.stringify(x)).join('\n');
  for (const reason of ['length', 'content-filter', 'error']) assert.throws(() => parseOpenCodeOutput(raw(reason), 'discover', 'fake-key'), /complete|finish/);
  assert.throws(() => parseOpenCodeOutput(JSON.stringify(text), 'discover', 'fake-key'), /complete|finish/);
  assert.deepEqual(parseOpenCodeOutput(raw('stop'), 'discover', 'fake-key').data, discovery);
});
test('publisher rejects base movement and the marker identifies both snapshot SHAs', () => {
  const pr = { state: 'open', draft: false, head: { sha: SHA, repo: { full_name: 'owner/repo' } }, base: { sha: 'c'.repeat(40) } };
  assert.equal(mayPublish(meta, pr, [], 'comment'), false);
  const report = buildReview(meta, discovery, verification, source, events);
  assert.match(formatComment(report), new RegExp(`auto-review:agent-v4:12:${SHA}:${BASE}`));
});

test('snapshots keep dependency mountpoints in file-only artifacts and exclude evaluation answers', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-export-'));
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  try {
    snapshots(root, { ...meta, head: sha, base: sha, files: [] });
    for (const ref of ['head', 'base']) {
      assert.match(readFileSync(join(root, ref, 'node_modules/.review-mount'), 'utf8'), /mountpoint/);
      assert.equal(statSync(join(root, ref)).mode & 0o777, 0o755);
      assert.equal(statSync(join(root, ref, 'node_modules/.review-mount')).mode & 0o777, 0o644);
      const exported = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
      assert.ok(!exported.trees[ref].some(p => p.startsWith('.github/review/fixtures/')));
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

async function preparationEnvironment(run) {
  const names = ['GITHUB_REPOSITORY', 'PR_NUMBER', 'GITHUB_ACTOR', 'GITHUB_OUTPUT', 'EVALUATION_CASE', 'REVIEW_MODE'];
  const saved = Object.fromEntries(names.map(k => [k, process.env[k]]));
  Object.assign(process.env, { GITHUB_REPOSITORY: 'owner/repo', PR_NUMBER: '12', GITHUB_ACTOR: 'test-actor', EVALUATION_CASE: 'none', REVIEW_MODE: 'shadow' });
  delete process.env.GITHUB_OUTPUT;
  try { await run(); } finally { for (const k of names) saved[k] === undefined ? delete process.env[k] : process.env[k] = saved[k]; }
}
test('prepare skips fork/draft/closed before permission access and skips missing or read-only actors', async () => {
  const pr = { state: 'open', draft: false, title: 'PR', head: { sha: SHA, repo: { full_name: 'owner/repo' } }, base: { sha: BASE } };
  await preparationEnvironment(async () => {
    for (const p of [{ ...pr, state: 'closed' }, { ...pr, draft: true }, { ...pr, head: { ...pr.head, repo: { full_name: 'outside/fork' } } }]) {
      await prepare('/unused', { get: async path => {
        assert.ok(path.endsWith('/pulls/12'), 'ineligible PR must not require collaborator access');
        return p;
      } });
    }
    for (const missing of [false, true]) {
      await prepare('/unused', { get: async path => {
        if (path.endsWith('/pulls/12')) return pr;
        assert.ok(path.endsWith('/permission'));
        if (missing) throw Object.assign(new Error('Not found'), { status: 404 });
        return { permission: 'read' };
      } });
    }
    await assert.rejects(prepare('/unused', { get: async path => {
      if (path.endsWith('/pulls/12')) return pr;
      throw Object.assign(new Error('GitHub unavailable'), { status: 503 });
    } }), /unavailable/);
  });
});
test('diverged PR snapshots the merge-base while publisher leases the current base branch tip', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-diverged-')), cwd = process.cwd();
  const git = args => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = message => { git(['add', '.']); git(['-c', 'user.name=Review Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', message]); return git(['rev-parse', 'HEAD']); };
  try {
    git(['init', '-b', 'main']);
    writeFileSync(join(dir, 'file.mjs'), 'export const value = "original";\n');
    const original = commit('original');
    git(['checkout', '-b', 'feature']);
    writeFileSync(join(dir, 'file.mjs'), 'export const value = "PR";\n');
    const head = commit('PR');
    git(['checkout', 'main']);
    writeFileSync(join(dir, 'file.mjs'), 'export const value = "upstream";\n');
    const tip = commit('upstream');
    git(['remote', 'add', 'origin', dir]);
    process.chdir(dir);
    const root = join(dir, 'export'); mkdirSync(root);
    const pr = { state: 'open', draft: false, title: 'Diverged PR', body: '', head: { sha: head, repo: { full_name: 'owner/repo' } }, base: { sha: tip, ref: 'main' } };
    await preparationEnvironment(async () => {
      await prepare(root, { get: async path => {
        if (path.endsWith('/permission')) return { permission: 'write' };
        if (path.endsWith('/pulls/12')) return pr;
        assert.ok(path.endsWith(`/compare/${tip}...${head}`));
        return { merge_base_commit: { sha: original } };
      }, list: async path => path.endsWith('/comments') ? [] : [{ filename: 'file.mjs', status: 'modified', patch: '-original\n+PR' }] });
    });
    const m = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
    assert.equal(m.base, original);
    assert.equal(m.base_tip, tip);
    assert.equal(readFileSync(join(root, 'base/file.mjs'), 'utf8'), 'export const value = "original";\n');
    assert.equal(mayPublish(m, pr, [], 'comment'), true);
    assert.equal(mayPublish(m, { ...pr, base: { sha: original } }, [], 'comment'), false);
    const report = { meta: m, summary: 'Review', findings: [], uncertain: [], omissions: [], limitations: [] };
    assert.ok(formatComment(report).includes(`:${head}:${tip} -->`));
  } finally { process.chdir(cwd); rmSync(dir, { recursive: true, force: true }); }
});
