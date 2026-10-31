import{pairedResults}from'./paired-results.mjs';
const need=(ok,msg)=>{if(!ok)throw new Error(msg);};
const toArm=profile=>profile==='legacy'?'baseline':'challenger';
export function contextResults(entries,fixtures,experiment){
 need(experiment?.model&&/^[a-f0-9]{40}$/.test(experiment.controller),'Context experiment identity mismatch');
 const normalized=entries.map(e=>{
  const a=e.audit,c=a.meta?.context_study,profile=c?.arm;
  need(c&&['legacy','focused-v1'].includes(profile)&&a.meta.context_profile===profile,'Context profile mismatch');
  need(c.controller===experiment.controller,'Context controller mismatch');
  if(experiment.config_sha256!==undefined)need(/^[a-f0-9]{64}$/.test(experiment.config_sha256)&&c.config_sha256===experiment.config_sha256&&c.requested_model===experiment.model,'Context provider mismatch');
  if(experiment.attempt!==undefined)need(e.provenance?.workflow_attempt===experiment.attempt,'Context attempt mismatch');
  return {...e,audit:{...a,meta:{...a.meta,comparison:{...c,arm:toArm(profile)}}}};
 });
 const paired=pairedResults(normalized,fixtures,{...experiment,baseline:experiment.model,challenger:experiment.model});
 const arms={legacy:paired.arms.baseline,'focused-v1':paired.arms.challenger};
 for(const profile of ['legacy','focused-v1']){
  const observed=entries.filter(e=>e.audit.meta.context_profile===profile&&(e.audit.completed||e.audit.meta.metrics?.discover)).length;
  arms[profile].review_cases_started=observed;
  if(!observed)arms[profile].known_bug_recall_end_to_end=null;
 }
 const profiles=['legacy','focused-v1'];
 const matched=(id,predicate)=>profiles.every(profile=>entries.some(e=>e.case_id===id&&e.audit.meta.context_profile===profile&&predicate(e.audit)));
 const operational_paired_cases=experiment.cases.filter(id=>matched(id,a=>a.completed||!!a.meta.metrics?.discover));
 const quality_paired_cases=experiment.cases.filter(id=>matched(id,a=>a.completed));
 const operational_comparison_available=operational_paired_cases.length>0;
 const quality_comparison_available=quality_paired_cases.length>0;

 const rows=paired.rows.map(r=>{
  const profile=r.arm==='baseline'?'legacy':'focused-v1',e=entries.find(e=>e.case_id===r.case_id&&e.audit.meta.context_profile===profile),a=e.audit;
  return {...r,arm:profile,source:Object.fromEntries(Object.entries(a.stages||{}).map(([stage,s])=>[stage,{...s.source_stats,required_regions:s.required_regions,covered_regions:s.covered_regions}])),provenance:e.provenance??null};
 });
 return {config_sha256:experiment.config_sha256??null,operational_comparison_available,quality_comparison_available,operational_paired_cases,quality_paired_cases,run_id:paired.run_id,controller:paired.controller,attempt:experiment.attempt??null,model:experiment.model,budgets:paired.budgets,arms,rows,note:'Same alias and generation limits; profiles intentionally differ in source/probe allocation, context and title/compaction policy. This is a bundle comparison on tuning/regression cases, not general model quality. Source delivery and intermediate stop events are not semantic coverage or exact compaction proof. Billing remains unknown.'};
}
