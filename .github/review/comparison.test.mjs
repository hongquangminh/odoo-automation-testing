import test from 'node:test';
import assert from 'node:assert/strict';
import { modelCatalogue, comparisonPlan } from './comparison.mjs';

const fixtures=[{id:'case-a',pr:51,head:'a'.repeat(40),base:'b'.repeat(40)}];
test('catalogue uses the configured HTTPS endpoint, bearer auth and never follows redirects',async()=>{
 const rows=await modelCatalogue({baseUrl:'https://gateway.invalid/v1/',apiKey:'fake-private-key'},async(url,opts)=>{
  assert.equal(url,'https://gateway.invalid/v1/models');assert.equal(opts.headers.Authorization,'Bearer fake-private-key');assert.equal(opts.redirect,'error');
  return new Response(JSON.stringify({data:[{id:'vendor/b'},{id:'vendor/a'},{id:'vendor/b'}]}));
 });assert.deepEqual(rows,['vendor/a','vendor/b']);
});
test('catalogue refuses credential URLs, malformed IDs and credential echoes without leaking them',async()=>{
 await assert.rejects(modelCatalogue({baseUrl:'https://name:pass@gateway.invalid/v1',apiKey:'key'},()=>assert.fail()),/HTTPS/);
 for(const data of [[{id:'bad\ncommand'}],[{id:'prefix-private-value'}]])await assert.rejects(modelCatalogue({baseUrl:'https://gateway.invalid/v1',apiKey:'private-value'},async()=>new Response(JSON.stringify({data}))),/catalogue/);
});
test('catalogue errors contain no remote response, URL credential or request key',async()=>{
 await assert.rejects(modelCatalogue({baseUrl:'https://gateway.invalid',apiKey:'private-value'},async()=>new Response('private-value upstream error',{status:403})),/^Error: Model catalogue HTTP 403$/);
 await assert.rejects(modelCatalogue({baseUrl:'https://gateway.invalid',apiKey:'private-value'},async()=>new Response('x'.repeat(1000001))),/too large/);
});
test('paired plan fixes identical cases and budgets, and rejects a same-model comparison',()=>{
 const p=comparisonPlan({baseline:'vendor/a',challenger:'other/b',caseIds:['case-a']},fixtures);
 assert.equal(p.length,2);assert.deepEqual(p.map(x=>x.arm),['baseline','challenger']);assert.deepEqual(p.map(x=>x.case_id),['case-a','case-a']);
 assert.ok(p.every(x=>x.max_turns===16&&x.output_tokens===4000&&x.input_limit===250000&&x.output_limit===20000));
 assert.throws(()=>comparisonPlan({baseline:'vendor/a',challenger:'vendor/a',caseIds:['case-a']},fixtures),/different/);
 assert.throws(()=>comparisonPlan({baseline:'vendor/a',challenger:'other/b',caseIds:['unknown']},fixtures),/Unknown/);
 assert.throws(()=>comparisonPlan({baseline:'vendor/a',challenger:'other/b',caseIds:['case-a','case-a']},fixtures),/Duplicate/);
 assert.throws(()=>comparisonPlan({baseline:'vendor/a',challenger:'other/b',caseIds:['case-a'],maxTurns:64},fixtures),/fixed/);
});

test('OpenCode metrics retain visible and reasoning tokens separately',async()=>{
 const {usageMetrics}=await import('./control.mjs');const m=usageMetrics('opencode',[{type:'step_finish',part:{tokens:{input:100,output:1,reasoning:21,cache:{read:0,write:0}},cost:0}}]);assert.equal(m.reasoning_tokens,21);assert.equal(m.output_with_reasoning_tokens,22);
});
