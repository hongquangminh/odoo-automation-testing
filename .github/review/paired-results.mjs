import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {evaluateReport} from './eval.mjs';
const need=(ok,msg)=>{if(!ok)throw new Error(msg);};
const budget={max_turns:16,output_tokens:4000,input_limit:250000,output_limit:20000};
export function pairedResults(entries,fixtures,experiment){
 need(experiment&&Array.isArray(experiment.cases)&&experiment.cases.length&&new Set(experiment.cases).size===experiment.cases.length&&/^\d+$/.test(String(experiment.run_id)),'Explicit experiment case set/run required');
 const rows=[],seen=new Set(),controllers=new Set();
 for(const {case_id,audit:a,labels:l} of entries){
  const f=fixtures.find(f=>f.id===case_id),c=a.meta?.comparison;
  need(f&&c&&['baseline','challenger'].includes(c.arm),'Experiment identity mismatch');
  need(String(c.run_id)===String(experiment.run_id)&&(!a.meta.model||a.meta.model===experiment[c.arm]),'Run/model identity mismatch');
  const key=c.arm+':'+case_id;need(!seen.has(key),'Duplicate comparison arm/case');seen.add(key);
  need(a.meta.head===f.head&&a.meta.base===f.base&&l.head===f.head&&c.case_id===case_id,'Snapshot/case mismatch');
  need((!a.meta.engine||a.meta.engine==='opencode')&&(!c.engine||c.engine==='opencode'),'Engine mismatch');
  need(/^[a-f0-9]{40}$/.test(c.controller)&&Object.entries(budget).every(([k,v])=>c[k]===v),'Controller/budget mismatch');controllers.add(c.controller);
  const candidates=(a.discovery||a.partial_submissions?.discover)?.findings||[],cl=l.candidate_labels;
  need(Array.isArray(cl)&&cl.length===candidates.length&&new Set(cl.map(x=>x.id)).size===cl.length&&candidates.every(x=>cl.some(y=>y.id===x.id&&typeof y.valid==='boolean'&&(y.case_id===null||typeof y.case_id==='string'))),'Independent candidate labels must cover every candidate');
  need(a.completed===true||a.completed===false,'Invalid completion state');
  need(a.completed||a.findings===null,'Incomplete review must not claim clean findings');
  const score=a.completed?evaluateReport(f,a,l):null;
  const metrics=Object.values(a.meta.metrics||{}),sum=k=>{const known=metrics.map(m=>m[k]).filter(v=>typeof v==='number'&&Number.isFinite(v));return known.length?known.reduce((a,b)=>a+b,0):null;};
  rows.push({arm:c.arm,case_id,head:f.head,completed:a.completed,known_expected:f.expected||[],known_detected:score?(f.expected||[]).filter(x=>!score.missed.includes(x)):[],true_findings:score?.true_findings??0,false_findings:score?.false_findings??0,accepted_findings:a.completed?a.findings.length:null,candidate_count:candidates.length,candidates_from_completed_stage:!!a.discovery,candidate_true:cl.filter(x=>x.valid).length,candidate_false:cl.filter(x=>!x.valid).length,cli_input_tokens:sum('input_tokens'),cli_output_tokens:sum('output_tokens'),cli_reasoning_tokens:sum('reasoning_tokens'),cli_output_with_reasoning_tokens:sum('output_with_reasoning_tokens'),agent_wall_ms:sum('wall_ms'),metrics_stages:Object.keys(a.meta.metrics||{}),cli_cache_read_tokens:sum('cache_read_tokens'),cli_cache_write_tokens:sum('cache_write_tokens'),coverage:a.coverage??null,budget_stops:metrics.map(m=>m.budget?.stopped).filter(Boolean),billed_cost_usd:null});
 }
 need(controllers.size===1,'Controller mismatch');
 const cases=[...new Set(rows.map(r=>r.case_id))];need(cases.length===experiment.cases.length&&experiment.cases.every(id=>cases.includes(id)),'Planned case set mismatch');need(cases.every(id=>seen.has('baseline:'+id)&&seen.has('challenger:'+id)),'Missing paired arm');
 const arms={};for(const arm of ['baseline','challenger']){
  const set=rows.filter(r=>r.arm===arm),expected=set.reduce((n,r)=>n+r.known_expected.length,0),detected=set.reduce((n,r)=>n+r.known_detected.length,0),tp=set.reduce((n,r)=>n+r.true_findings,0),fp=set.reduce((n,r)=>n+r.false_findings,0);
  const sum=k=>{const v=set.map(r=>r[k]).filter(x=>x!==null);return v.length?v.reduce((a,b)=>a+b,0):null;};
  arms[arm]={cases:set.length,completed:set.filter(r=>r.completed).length,incomplete:set.filter(r=>!r.completed).length,known_expected:expected,known_detected:detected,known_bug_recall_end_to_end:expected?detected/expected:null,true_findings:tp,false_findings:fp,precision:tp+fp?tp/(tp+fp):null,candidate_count:sum('candidate_count'),candidate_true:sum('candidate_true'),candidate_false:sum('candidate_false'),cli_input_tokens:sum('cli_input_tokens'),cli_output_tokens:sum('cli_output_tokens'),cli_reasoning_tokens:sum('cli_reasoning_tokens'),cli_output_with_reasoning_tokens:sum('cli_output_with_reasoning_tokens'),agent_wall_ms:sum('agent_wall_ms'),cli_cache_read_tokens:sum('cli_cache_read_tokens'),cli_cache_write_tokens:sum('cli_cache_write_tokens'),billed_cost_usd:null};
 }
 return {run_id:String(experiment.run_id),models:{baseline:experiment.baseline,challenger:experiment.challenger},controller:[...controllers][0],budgets:budget,rows,arms,note:'Independent provisional labels, not human adjudication; incomplete cases count as missed end-to-end. Null precision is not 100%. CLI counters omit capability requests and cannot establish actual backend/billing. No unpaired selective retries.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){try{
 const read=p=>JSON.parse(readFileSync(p,'utf8'));console.log(JSON.stringify(pairedResults(read(process.argv[2]),read('.github/review/fixtures/eval-cases.json'),read(process.argv[3])),null,2));
}catch(e){console.error(e.message);process.exitCode=1;}}
