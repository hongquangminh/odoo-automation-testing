import test from'node:test';import assert from'node:assert/strict';import{contextResults}from'./context-results.mjs';
const f={id:'case',head:'a'.repeat(40),base:'b'.repeat(40),expected:['known']};
const experiment={cases:['case'],model:'kr/claude-sonnet-4.5',run_id:'1',controller:'c'.repeat(40)};
const audit=(profile,completed)=>({completed,meta:{head:f.head,base:f.base,model:experiment.model,engine:'opencode',context_profile:profile,context_study:{arm:profile,controller:experiment.controller,run_id:'1',case_id:'case',engine:'opencode',max_turns:16,output_tokens:4000,input_limit:250000,output_limit:20000}},discovery:{findings:[]},findings:completed?[]:null,stages:{discover:{source_stats:{delivered_lines:20,unique_lines:15,repeated_lines:5,source_chars:200},required_regions:2,covered_regions:1}}});
const labels={head:f.head,findings:[],candidate_labels:[]};
test('context pairing keeps same model, preserves failures and source-delivery metrics',()=>{const r=contextResults([{case_id:'case',audit:audit('legacy',false),labels},{case_id:'case',audit:audit('focused-v1',true),labels}],[f],experiment);assert.equal(r.arms.legacy.incomplete,1);assert.equal(r.arms['focused-v1'].completed,1);assert.equal(r.arms['focused-v1'].precision,null);assert.equal(r.arms['focused-v1'].known_detected,0);assert.equal(r.rows[0].source.discover.repeated_lines,5);});
test('profile spoofing, other model/controller/run or dropped pairs cannot look like an improvement',()=>{const a=audit('focused-v1',true);for(const change of [x=>x.meta.context_profile='legacy',x=>x.meta.model='other',x=>x.meta.context_study.controller='d'.repeat(40),x=>x.meta.context_study.run_id='2']){const b=structuredClone(a);change(b);assert.throws(()=>contextResults([{case_id:'case',audit:audit('legacy',false),labels},{case_id:'case',audit:b,labels}],[f],experiment),/mismatch/);}assert.throws(()=>contextResults([{case_id:'case',audit:a,labels}],[f],experiment),/paired arm/);});

test('capability-gated jobs are not measured model recall',()=>{
 const entries=['legacy','focused-v1'].map(profile=>{const a=audit(profile,false);a.meta.model=null;a.meta.engine=null;return{case_id:'case',audit:a,labels};});
 const r=contextResults(entries,[f],experiment);assert.equal(r.operational_comparison_available,false);assert.equal(r.arms.legacy.known_bug_recall_end_to_end,null);assert.equal(r.arms['focused-v1'].known_bug_recall_end_to_end,null);
});

test('reports from different cases cannot masquerade as matched operational or quality comparisons',()=>{
 const second={...f,id:'case2',head:'d'.repeat(40)};
 const entries=[['case','legacy',true],['case','focused-v1',false],['case2','legacy',false],['case2','focused-v1',true]].map(([case_id,profile,completed])=>{
  const a=audit(profile,completed),fixture=case_id==='case'?f:second;a.meta.head=fixture.head;a.meta.context_study.case_id=case_id;
  if(!completed){a.meta.engine=null;a.meta.model=null;}
  return{case_id,audit:a,labels:{...labels,head:fixture.head}};
 });
 const r=contextResults(entries,[f,second],{...experiment,cases:['case','case2']});assert.equal(r.operational_comparison_available,false);assert.equal(r.quality_comparison_available,false);
});
test('attempt provenance cannot be omitted or mixed',()=>{
 const entries=['legacy','focused-v1'].map(profile=>({case_id:'case',audit:audit(profile,true),labels,provenance:{workflow_attempt:2}}));
 assert.throws(()=>contextResults(entries,[f],{...experiment,attempt:3}),/attempt mismatch/);
 entries[1].provenance=null;assert.throws(()=>contextResults(entries,[f],{...experiment,attempt:2}),/attempt mismatch/);
});
test('new experiments require the frozen provider identity in every arm',()=>{
 const config_sha256='e'.repeat(64),ex={...experiment,config_sha256};
 const entries=['legacy','focused-v1'].map(profile=>{const a=audit(profile,true);Object.assign(a.meta.context_study,{requested_model:experiment.model,config_sha256});return{case_id:'case',audit:a,labels};});
 assert.equal(contextResults(entries,[f],ex).config_sha256,config_sha256);
 for(const field of ['config_sha256','requested_model']){
  const bad=structuredClone(entries);bad[1].audit.meta.context_study[field]='other';
  assert.throws(()=>contextResults(bad,[f],ex),/provider mismatch/);
 }
});
