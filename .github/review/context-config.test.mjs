import test from 'node:test';import assert from 'node:assert/strict';
import{freezeContextConfig,validateContextConfig}from'./context-config.mjs';
import{mkdtempSync,readFileSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';import{spawnSync}from'node:child_process';
const inputs={model:'cmc/MiniMaxAI/MiniMax-M3',baseUrl:'https://gateway.invalid/v1/',runId:'123',controller:'a'.repeat(40)};
test('context provider is frozen once with run/controller identity and a stable fingerprint',()=>{
 const c=freezeContextConfig(inputs);assert.equal(c.model,inputs.model);assert.equal(c.base_url,'https://gateway.invalid/v1');assert.match(c.sha256,/^[a-f0-9]{64}$/);assert.deepEqual(validateContextConfig(c,{runId:'123',controller:inputs.controller}),c);assert.equal(freezeContextConfig({...inputs,baseUrl:'https://gateway.invalid/v1'}).sha256,c.sha256);
});
test('workflow CLI applies only the frozen non-credential provider, never the current variable',()=>{
 const dir=mkdtempSync(join(tmpdir(),'review-context-config-'));
 try{
  const file=join(dir,'config.json'),envFile=join(dir,'env');
  const env={...process.env,REVIEW_MODEL:inputs.model,REVIEW_BASE_URL:inputs.baseUrl,GITHUB_RUN_ID:inputs.runId,GITHUB_WORKFLOW_SHA:inputs.controller,GITHUB_ENV:envFile,REVIEW_API_KEY:'dummy-never-use'};
  const call=(command,extra={})=>spawnSync(process.execPath,['.github/review/context-config.mjs',command,file],{env:{...env,...extra},encoding:'utf8'});
  assert.equal(call('freeze').status,0);assert.equal(readFileSync(file,'utf8').includes('dummy-never-use'),false);
  assert.equal(call('apply',{REVIEW_MODEL:'retired/alias'}).status,0);
  assert.match(readFileSync(envFile,'utf8'),/REVIEW_MODEL=cmc\/MiniMaxAI\/MiniMax-M3\n/);
  assert.equal(call('apply',{GITHUB_RUN_ID:'124'}).status,1);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('missing model, credential-like IDs and unsafe URLs fail before provider calls',()=>{
 for(const model of ['',undefined,'bad\nID','sk-dummy-key-never-use'])assert.throws(()=>freezeContextConfig({...inputs,model}),/model/);
 for(const baseUrl of ['http://gateway.invalid','https://u:p@gateway.invalid','https://gateway.invalid/?key=x','https://gateway.invalid/#x'])assert.throws(()=>freezeContextConfig({...inputs,baseUrl}),/HTTPS/);
});
test('a different run, controller or tampered provider cannot contaminate a paired comparison',()=>{
 const c=freezeContextConfig(inputs);
 assert.throws(()=>validateContextConfig(c,{runId:'124',controller:inputs.controller}),/identity/);
 assert.throws(()=>validateContextConfig(c,{runId:'123',controller:'b'.repeat(40)}),/identity/);
 assert.throws(()=>validateContextConfig({...c,model:'other/model'},{runId:'123',controller:inputs.controller}),/fingerprint/);
 assert.throws(()=>validateContextConfig({...c,api_key:'never-include'},{runId:'123',controller:inputs.controller}),/fields/);
});
