import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const modelId = id => typeof id==='string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/.test(id);
export async function modelCatalogue({baseUrl,apiKey},fetchFn=fetch) {
 let u;try{u=new URL(baseUrl);}catch{throw new Error('Model catalogue requires a valid HTTPS URL');}
 if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)throw new Error('Model catalogue requires HTTPS without credentials/query/fragment');
 if(!apiKey)throw new Error('Model catalogue credential missing');
 let r;try{r=await fetchFn(u.href.replace(/\/$/,'')+'/models',{redirect:'error',signal:AbortSignal.timeout(20000),headers:{Authorization:'Bearer '+apiKey,Accept:'application/json'}});}catch{throw new Error('Model catalogue network/timeout failure; response omitted');}
 if(!r.ok)throw new Error('Model catalogue HTTP '+r.status);
 let raw;try{raw=await r.text();}catch{throw new Error('Model catalogue response read failed');}
 if(raw.length>1000000)throw new Error('Model catalogue too large');
 if(raw.includes(apiKey))throw new Error('Model catalogue contains a credential; response omitted');
 let data;try{data=JSON.parse(raw);}catch{throw new Error('Invalid model catalogue JSON; response omitted');}
 if(!Array.isArray(data?.data)||data.data.length>2000||data.data.some(x=>!modelId(x?.id)))throw new Error('Invalid model catalogue IDs; response omitted');
 return [...new Set(data.data.map(x=>x.id))].sort();
}
export function comparisonPlan(config,fixtures) {
 const {baseline,challenger,caseIds,...extra}=config;
 if(Object.keys(extra).length)throw new Error('Comparison budgets are fixed');
 if(!modelId(baseline)||!modelId(challenger))throw new Error('Invalid comparison model ID');
 if(baseline===challenger)throw new Error('Comparison needs different model IDs');
 if(!Array.isArray(caseIds)||!caseIds.length||caseIds.length>4)throw new Error('Select one to four fixed cases');
 if(new Set(caseIds).size!==caseIds.length)throw new Error('Duplicate comparison case');
 const selected=caseIds.map(id=>{const f=fixtures.find(f=>f.id===id);if(!f)throw new Error('Unknown comparison case');return f;});
 return selected.flatMap(f=>[['baseline',baseline],['challenger',challenger]].map(([arm,model])=>({arm,model,case_id:f.id,pr:f.pr,head:f.head,base:f.base,max_turns:16,output_tokens:4000,input_limit:250000,output_limit:20000})));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  if(process.argv[2]==='catalogue'){
   const ids=await modelCatalogue({baseUrl:process.env.REVIEW_BASE_URL,apiKey:process.env.REVIEW_API_KEY});
   // IDs only: no arbitrary provider metadata, response body or credentials.
   console.log('MODEL_CATALOGUE '+JSON.stringify({ids,count:ids.length,billing_known:false,note:'Advertised IDs only, not entitlement/backend/price verification'}));
  }else if(process.argv[2]==='plan'){
   const fixtures=JSON.parse(readFileSync('.github/review/fixtures/eval-cases.json','utf8'));
   console.log(JSON.stringify({include:comparisonPlan({baseline:process.env.BASELINE_MODEL,challenger:process.env.CHALLENGER_MODEL,caseIds:process.env.COMPARISON_CASES.split(',')},fixtures)}));
  }else throw new Error('Expected catalogue or plan');
 }catch(e){console.error(e.message);process.exitCode=1;}
}
