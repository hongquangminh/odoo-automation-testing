import test from 'node:test';import assert from 'node:assert/strict';
import { usageBudget } from './usage-budget.mjs';
const finish=(input,output,cache={read:0,write:0})=>JSON.stringify({type:'step_finish',part:{reason:'tool-calls',tokens:{input,output,cache}}})+'\n';
test('usage budget handles split JSON frames and counts only completed step usage',()=>{
 const b=usageBudget({inputLimit:100,outputLimit:20});const s=finish(50,10);assert.equal(b.push(s.slice(0,11)),null);assert.equal(b.push(s.slice(11)),null);assert.equal(b.push(finish(51,1)),'input_limit');assert.equal(b.events.length,2);assert.equal(b.input,101);
});
test('output and cache accounting stop at observed thresholds and missing usage cannot look cheap',()=>{
 assert.equal(usageBudget({inputLimit:100,outputLimit:20}).push(finish(1,21)),'output_limit');
 assert.equal(usageBudget({inputLimit:100,outputLimit:20}).push(finish(1,1,{read:100,write:0})),'input_limit');
 assert.equal(usageBudget({inputLimit:100,outputLimit:20}).push('{"type":"step_finish","part":{}}\n'),'usage_missing');
 assert.equal(usageBudget({inputLimit:100,outputLimit:20}).push(finish(0,0)),'usage_missing');
 assert.throws(()=>usageBudget({inputLimit:-1,outputLimit:20}),/Invalid/);
});

test('controller stops a fake CLI on usage and retains partial metrics without a clean report',async()=>{
 const fs=await import('node:fs'),os=await import('node:os'),path=await import('node:path'),cp=await import('node:child_process');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'review-budget-test-')),runtimeBase=path.join(root,'runtime'),runtime=path.join(runtimeBase,'review-discover');fs.mkdirSync(runtime,{recursive:true});
 try{
  fs.writeFileSync(path.join(root,'manifest.json'),JSON.stringify({head:'a'.repeat(40),base:'b'.repeat(40)}));fs.writeFileSync(path.join(root,'provider.json'),JSON.stringify({engine:'opencode',model:'fake',baseUrl:'https://unused.invalid/v1'}));fs.writeFileSync(path.join(runtime,'prompt.txt'),'Fake test only');fs.writeFileSync(path.join(runtime,'started.txt'),String(Date.now()));
  const cli=path.join(root,'cli');fs.writeFileSync(cli,`#!${process.execPath}\nconsole.log(${JSON.stringify(finish(101,1).trim())});setInterval(()=>{},1000);\n`,{mode:0o755});
  assert.throws(()=>cp.execFileSync(process.execPath,['.github/review/control.mjs','opencode','discover'],{env:{...process.env,REVIEW_DATA_ROOT:root,RUNNER_TEMP:runtimeBase,OPENCODE_EXECUTABLE:cli,REVIEW_INPUT_LIMIT:'100',REVIEW_OUTPUT_LIMIT:'20'},encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:5000}),e=>{assert.match(e.stderr,/usage budget stopped: input_limit/);return true;});
  const meta=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));assert.equal(meta.metrics.discover.input_tokens,101);assert.equal(meta.metrics.discover.budget.stopped,'input_limit');assert.equal(meta.metrics.discover.billed_cost_usd,null);assert.equal(fs.existsSync(path.join(root,'review.json')),false);assert.equal(fs.existsSync(path.join(root,'candidates.json')),false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('reasoning tokens count against the generated-output budget',()=>{
 const reasoning=JSON.stringify({type:'step_finish',part:{tokens:{input:1,output:1,reasoning:21,cache:{read:0,write:0}}}})+'\n';
 assert.equal(usageBudget({inputLimit:100,outputLimit:20}).push(reasoning),'output_limit');
});
