// Stop at observed CLI usage, after a completed turn. Not a billing hard cap.
export function usageBudget({inputLimit,outputLimit}) {
 if(!Number.isInteger(inputLimit)||inputLimit<1||!Number.isInteger(outputLimit)||outputLimit<1)throw new Error('Invalid usage budget');
 let pending='';
 const state={events:[],input:0,output:0,reason:null,push(chunk){
  if(state.reason)return state.reason;
  pending+=String(chunk);
  const lines=pending.split('\n');pending=lines.pop();
  for(const line of lines){
   let e;try{e=JSON.parse(line);}catch{continue;}
   if(e.type!=='step_finish')continue;
   state.events.push(e);const t=e.part?.tokens;
   if(!t||![t.input,t.output,t.reasoning??0,t.cache?.read??0,t.cache?.write??0].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0)){state.reason='usage_missing';break;}
   // CLI can synthesize zeros when upstream usage is missing; every real prompt consumes input/cache.
   if(t.input+(t.cache?.read??0)+(t.cache?.write??0)===0){state.reason='usage_missing';break;}
   // Conservative: include cache counters even if an upstream alias also counts them in input.
   state.input+=t.input+(t.cache?.read??0)+(t.cache?.write??0);state.output+=t.output+(t.reasoning??0);
   if(state.input>inputLimit)state.reason='input_limit';
   else if(state.output>outputLimit)state.reason='output_limit';
   if(state.reason)break;
  }
  return state.reason;
 }};
 return state;
}
