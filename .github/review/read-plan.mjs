// A deterministic delivery plan for advertised diff hunks, not a semantic review proof.
export const FOCUSED = Object.freeze({ profile:'focused-v1', contextTokens:32768, sourceChars:12000, readLines:120, regionLines:80, patchChars:6000, probes:2 });
export function isRuntime(path){
 if(path.startsWith('docs/')||path.startsWith('.github/review/fixtures/')||/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path)||/(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(path))return false;
 return /(?:^|\/)(?:Dockerfile|Makefile)$/.test(path)||/\.(?:[cm]?js|[jt]sx?|html|css|vue|svelte|py|go|rs|sh|sql|ya?ml|json|toml|feature)$/.test(path);
}
const merge=ranges=>{
 const out=[];for(const r of ranges.sort((a,b)=>a[0]-b[0])){const last=out.at(-1);if(last&&r[0]<=last[1]+1)last[1]=Math.max(last[1],r[1]);else out.push([...r]);}return out;
};
function split(ref,path,ranges,reason){return merge(ranges).flatMap(([start,end])=>{const out=[];for(let i=start;i<=end;i+=FOCUSED.regionLines)out.push({ref,path,start:i,end:Math.min(end,i+FOCUSED.regionLines-1),reason});return out;});}
export function readPlan(meta,lines){
 const regions=[],optional=[],blocked=[];
 for(const f of meta.files||[]){
  if(!isRuntime(f.path)){optional.push(f.path);continue;}
  let ref=f.status==='removed'?'base':'head',path=ref==='base'?(f.previous_path||f.path):f.path;
  if(!meta.trees?.[ref]?.includes(path)){blocked.push({ref,path,reason:'runtime source unavailable in snapshot'});continue;}
  let source;try{source=lines(ref,path);}catch{blocked.push({ref,path,reason:'runtime source cannot be read safely'});continue;}
  if(!source.length&&ref==='head'&&f.status!=='added'){
   const old=f.previous_path||f.path;
   if(meta.trees?.base?.includes(old)){try{ref='base';path=old;source=lines(ref,path);}catch{blocked.push({ref,path,reason:'deleted contents unavailable at base'});continue;}}
   else{blocked.push({ref:'base',path:old,reason:'empty head has no readable deletion context'});continue;}
  }
  if(!source.length)continue;
  const hunks=[...(f.patch||'').matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)];
  const ranges=hunks.map(h=>{const start=Math.max(1,Number(h[ref==='head'?3:1])),count=Number(h[ref==='head'?4:2]??1);return [Math.max(1,start-12),Math.min(source.length,start+Math.max(1,count)-1+12)];}).filter(([a,b])=>a<=b);
  regions.push(...split(ref,path,ranges.length?[[1,Math.min(40,source.length)],...ranges]:[[1,source.length]],ranges.length?'changed_hunk':'full_source_fallback'));
  if(f.status==='renamed'&&f.previous_path&&meta.trees?.base?.includes(f.previous_path)){
   try{const old=lines('base',f.previous_path);if(old.length)regions.push(...split('base',f.previous_path,[[1,Math.min(40,old.length)]],'rename_context'));}catch{blocked.push({ref:'base',path:f.previous_path,reason:'renamed base source unavailable'});}
  }else if(f.status==='renamed'&&f.previous_path){blocked.push({ref:'base',path:f.previous_path,reason:'renamed base source unavailable'});}
 }
 return {profile:FOCUSED.profile,regions,optional,blocked,scope:'Preamble and advertised hunk context delivered as source; not whole-file or semantic coverage. Missing patches require full readable source.'};
}
export function pendingReads(plan,events,stage){
 const result=[];
 for(const region of plan.regions){
  let pending=[[region.start,region.end]];
  for(const e of events.filter(e=>e.type==='read'&&e.stage===stage&&e.ref===region.ref&&e.path===region.path))pending=pending.flatMap(([a,b])=>{if(e.end<a||e.start>b)return[[a,b]];return [...(e.start>a?[[a,e.start-1]]:[]),...(e.end<b?[[e.end+1,b]]:[])];});
  for(const [start,end]of pending)result.push({...region,start,end});
 }
 return result;
}
export function sourceReadStats(events){
 const reads=events.filter(e=>e.type==='read'),groups=new Map();let delivered=0;
 for(const e of reads){if(e.end<e.start)continue;const key=e.ref+'\0'+e.path;const ranges=groups.get(key)||[];ranges.push([e.start,e.end]);groups.set(key,ranges);delivered+=e.end-e.start+1;}
 const unique=[...groups.values()].reduce((n,ranges)=>n+merge(ranges).reduce((a,[s,e])=>a+e-s+1,0),0),chars=reads.map(e=>e.chars).filter(Number.isFinite);
 return {read_calls:reads.length,source_chars:chars.length?chars.reduce((n,c)=>n+c,0):null,delivered_lines:delivered,unique_lines:unique,repeated_lines:delivered-unique};
}
