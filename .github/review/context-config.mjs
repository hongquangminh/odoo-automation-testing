import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,appendFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

// This artifact contains only non-credential configuration, frozen before fan-out.
const need=(ok,message)=>{if(!ok)throw new Error(message);};
function payload({model,baseUrl,runId,controller}){
 need(typeof model==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/.test(model)&&!/^sk-/i.test(model),'Invalid or missing review model ID');
 let url;try{url=new URL(baseUrl);}catch{throw new Error('Review base URL must be credential-free HTTPS');}
 need(typeof baseUrl==='string'&&!/\s/.test(baseUrl)&&url.protocol==='https:'&&url.hostname&&!url.username&&!url.password&&!url.search&&!url.hash,'Review base URL must be credential-free HTTPS');
 need(/^\d+$/.test(String(runId))&&/^[a-f0-9]{40}$/.test(controller),'Invalid context run/controller identity');
 return {schema:1,model,base_url:url.href.replace(/\/+$/,''),run_id:String(runId),controller};
}
const fingerprint=p=>createHash('sha256').update(JSON.stringify(p)).digest('hex');
export function freezeContextConfig(input){const p=payload(input);return {...p,sha256:fingerprint(p)};}
export function validateContextConfig(config,{runId,controller}){
 const keys=['schema','model','base_url','run_id','controller','sha256'];
 need(config&&Object.keys(config).length===keys.length&&keys.every(k=>Object.hasOwn(config,k)),'Invalid context configuration fields');
 need(config.schema===1&&config.run_id===String(runId)&&config.controller===controller,'Context configuration identity mismatch');
 const p=payload({model:config.model,baseUrl:config.base_url,runId:config.run_id,controller:config.controller});
 need(config.base_url===p.base_url&&config.sha256===fingerprint(p),'Context configuration fingerprint mismatch');
 return {...p,sha256:config.sha256};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){try{
 const [command,file]=process.argv.slice(2),identity={runId:process.env.GITHUB_RUN_ID,controller:process.env.GITHUB_WORKFLOW_SHA};
 need(file&&['freeze','apply'].includes(command),'Expected freeze/apply and configuration path');
 if(command==='freeze'){
  const config=freezeContextConfig({...identity,model:process.env.REVIEW_MODEL,baseUrl:process.env.REVIEW_BASE_URL});
  writeFileSync(file,JSON.stringify(config,null,2)+'\n',{mode:0o600});
 }else{
  const config=validateContextConfig(JSON.parse(readFileSync(file,'utf8')),identity);
  need(process.env.GITHUB_ENV,'Missing workflow environment file');
  appendFileSync(process.env.GITHUB_ENV,`REVIEW_MODEL=${config.model}\nREVIEW_BASE_URL=${config.base_url}\nCONTEXT_CONFIG_SHA256=${config.sha256}\n`);
 }
}catch(error){console.error(error.message);process.exitCode=1;}}
