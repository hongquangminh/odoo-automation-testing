import test from 'node:test';import assert from 'node:assert/strict';
import { pairedResults } from './paired-results.mjs';
const fixture={id:'case',head:'a'.repeat(40),base:'b'.repeat(40),expected:['real-bug']};
const experiment={cases:['case'],run_id:'1',baseline:'vendor/a',challenger:'vendor/b'};
const audit=(arm,completed=true)=>({completed,meta:{model:arm==='baseline'?'vendor/a':'vendor/b',head:fixture.head,base:fixture.base,engine:'opencode',comparison:{arm,run_id:'1',controller:'c'.repeat(40),case_id:'case',max_turns:16,output_tokens:4000,input_limit:250000,output_limit:20000}},discovery:{findings:[]},verification:{decisions:[]},findings:completed?[]:null});
const labels={head:fixture.head,findings:[],candidate_labels:[]};
test('paired results preserve failed reviews and cannot call an empty review perfect precision',()=>{
 const p=pairedResults([{case_id:'case',audit:audit('baseline'),labels},{case_id:'case',audit:audit('challenger',false),labels}],[fixture],experiment);
 assert.equal(p.arms.baseline.completed,1);assert.equal(p.arms.challenger.incomplete,1);assert.equal(p.arms.baseline.precision,null);assert.equal(p.arms.baseline.known_bug_recall_end_to_end,0);assert.equal(p.arms.challenger.known_bug_recall_end_to_end,0);assert.equal(p.arms.challenger.billed_cost_usd,null);
});
test('pairing rejects different controllers, budgets, engines or snapshot SHAs, and duplicate arms',()=>{
 for(const change of [a=>a.meta.comparison.controller='d'.repeat(40),a=>a.meta.comparison.max_turns=48,a=>a.meta.engine='claude',a=>a.meta.head='d'.repeat(40)]){const b=audit('challenger');change(b);assert.throws(()=>pairedResults([{case_id:'case',audit:audit('baseline'),labels},{case_id:'case',audit:b,labels}],[fixture],experiment),/mismatch/);}
 assert.throws(()=>pairedResults([{case_id:'case',audit:audit('baseline'),labels},{case_id:'case',audit:audit('baseline'),labels}],[fixture],experiment),/Duplicate/);
});
test('every candidate needs an independent label, including incomplete reviews',()=>{
 const b=audit('baseline',false);b.discovery.findings=[{id:'C1'}];assert.throws(()=>pairedResults([{case_id:'case',audit:b,labels}],[fixture],experiment),/candidate labels/);
});

test('omitting both arms of a planned case or mixing runs/models cannot inflate totals',()=>{
 const entries=[{case_id:'case',audit:audit('baseline'),labels},{case_id:'case',audit:audit('challenger'),labels}];
 assert.throws(()=>pairedResults(entries,[fixture],{...experiment,cases:['case','missing']}),/case set/);
 for(const change of [a=>a.meta.comparison.run_id='2',a=>a.meta.model='wrong/alias']){const a=audit('challenger');change(a);assert.throws(()=>pairedResults([entries[0],{case_id:'case',audit:a,labels}],[fixture],experiment),/identity mismatch/);}
});

test('submitted candidates on a stopped CLI are audited and labeled without becoming accepted findings',()=>{
 const a=audit('baseline',false);a.discovery=null;a.partial_submissions={discover:{findings:[{id:'C1'}]}};
 const cl={...labels,candidate_labels:[{id:'C1',valid:true,case_id:'real-bug'}]};
 const r=pairedResults([{case_id:'case',audit:a,labels:cl},{case_id:'case',audit:audit('challenger'),labels}],[fixture],experiment);
 assert.equal(r.arms.baseline.candidate_count,1);assert.equal(r.arms.baseline.candidate_true,1);assert.equal(r.arms.baseline.known_detected,0);assert.equal(r.arms.baseline.precision,null);assert.equal(r.rows[0].candidates_from_completed_stage,false);
});
