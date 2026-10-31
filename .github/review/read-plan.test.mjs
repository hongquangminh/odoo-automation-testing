import test from 'node:test';import assert from 'node:assert/strict';
import { readPlan, pendingReads, isRuntime } from './read-plan.mjs';
const lines=(ref,path)=>Array.from({length:200},(_,i)=>'source '+(i+1));
const file=(path,patch='@@ -20,3 +20,4 @@\n context\n-old\n+new\n+extra\n context',status='modified')=>({path,patch,status});
const meta=files=>({files,trees:{head:files.filter(f=>f.status!=='removed').map(f=>f.path),base:files.filter(f=>f.status!=='added').map(f=>f.previous_path||f.path)}});
test('read plan covers merged advertised hunk context and separates optional files',()=>{
 const p=readPlan(meta([file('web/a.mjs'),file('web/a.test.mjs'),file('docs/readme.md')]),lines);
 assert.equal(p.blocked.length,0);assert.equal(p.regions.length,1);assert.deepEqual(p.regions[0],{ref:'head',path:'web/a.mjs',start:1,end:40,reason:'changed_hunk'});assert.equal(p.optional.length,2);
 assert.equal(isRuntime('package-lock.json'),false);assert.equal(isRuntime('.github/workflows/review.yml'),true);assert.equal(isRuntime('web/ui.css'),true);
});
test('deleted and renamed source use correct immutable path; missing patches require complete reads',()=>{
 const f=file('gone.mjs','@@ -5,2 +0,0 @@\n-old\n-old','removed');const rename={...file('new.mjs',null,'renamed'),previous_path:'old.mjs'};
 const p=readPlan(meta([f,rename,file('missing.mjs',null)]),lines);
 assert.ok(p.regions.some(r=>r.ref==='base'&&r.path==='gone.mjs'));
 assert.ok(p.regions.some(r=>r.ref==='head'&&r.path==='new.mjs'));assert.ok(p.regions.some(r=>r.ref==='base'&&r.path==='old.mjs'));
 assert.equal(p.regions.filter(r=>r.path==='missing.mjs').reduce((n,r)=>n+r.end-r.start+1,0),200);
 assert.ok(p.regions.every(r=>r.end-r.start+1<=80));
});
test('read coverage requires every line and the correct ref, not a token read at file start',()=>{
 const p=readPlan(meta([file('web/a.mjs')]),lines),r=p.regions[0];
 assert.equal(pendingReads(p,[{type:'read',stage:'discover',ref:'base',path:r.path,start:r.start,end:r.end}],'discover').length,1);
 const events=[{type:'read',stage:'discover',ref:r.ref,path:r.path,start:r.start,end:20},{type:'read',stage:'discover',ref:r.ref,path:r.path,start:21,end:r.end}];assert.equal(pendingReads(p,events,'discover').length,0);
 events[1].start=22;assert.ok(pendingReads(p,events,'discover').some(x=>x.start<=21&&x.end>=21));
});
test('omitted runtime source and invalid hunk metadata cannot silently become a clean plan',()=>{
 const p=readPlan({files:[file('missing.mjs')],trees:{head:[],base:[]}},lines);assert.equal(p.blocked.length,1);
 const q=readPlan(meta([file('web/a.mjs','not a unified patch')]),lines);assert.equal(q.regions.reduce((n,r)=>n+r.end-r.start+1,0),200);
});

test('source stats count overlapping delivered lines without treating another ref as repetition',async()=>{
 const {sourceReadStats}=await import('./read-plan.mjs');
 const s=sourceReadStats([{type:'read',ref:'head',path:'a',start:1,end:10,chars:100},{type:'read',ref:'head',path:'a',start:8,end:15,chars:80},{type:'read',ref:'base',path:'a',start:1,end:10,chars:100}]);
 assert.equal(s.delivered_lines,28);assert.equal(s.unique_lines,25);assert.equal(s.repeated_lines,3);assert.equal(s.source_chars,280);
});

test('changed runtime files include the preamble to expose imports and page styles outside hunks',()=>{
 const p=readPlan(meta([file('web/a.mjs','@@ -150,1 +150,1 @@\n-old\n+new')]),lines);
 assert.ok(p.regions.some(r=>r.start===1&&r.end>=40));
 assert.ok(p.regions.some(r=>r.start<=150&&r.end>=150));
});

test('a modified runtime file emptied at HEAD schedules its deleted base source',()=>{
 const m=meta([file('web/a.mjs','@@ -1,3 +0,0 @@\n-one\n-two\n-three')]);
 const p=readPlan(m,ref=>ref==='head'?[]:['one','two','three']);
 assert.equal(p.regions.length,1);assert.equal(p.regions[0].ref,'base');assert.equal(p.regions[0].start,1);assert.equal(p.regions[0].end,3);
});
