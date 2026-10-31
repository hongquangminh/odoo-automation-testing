// Gold repro harness: full historical HTML and assets, Chromium, all requests mocked.
// Requires the fixture commits in git and Playwright Chromium. No live AI/Odoo/network.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium } from '@playwright/test';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
const cwd=resolve(import.meta.dirname,'../../..'), cache=new Map();
function source(sha,path){const k=sha+':web/'+path;if(!cache.has(k))cache.set(k,execFileSync('git',['show',k],{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}));return cache.get(k);}
const shas={old63:'617643a41a379f444ad852750e80ffb163cdf985',fix63:'dc75a3c31ca6390dc904d5e2b6a007723893cb01',old47:'487113763f786f609a6c74682635c1cae325e245',old49:'f75c2bcc2b8c8c6b7c7df3d8885753190defc596'};
const envs=[{id:'e1',name:'UAT',url:'http://odoo.invalid',db:'test',user:'qc',roles:[],data:{}},{id:'e2',name:'Dev',url:'http://odoo.invalid',db:'test',user:'qc',roles:[],data:{}}];
const base={user:'admin',role:'admin',canConfig:true,project:{id:'default',name:'Default'},projects:[{id:'default',name:'Default'}],env:'e1',envs,cases:[],hist:{},runs:[],running:null,aiEnabled:true};
const browser=await chromium.launch({...(process.env.CALIBRATION_CHROMIUM?{executablePath:process.env.CALIBRATION_CHROMIUM}:{}),args:process.env.CALIBRATION_NO_SANDBOX==='1'?['--no-sandbox']:[]});
const results=[];
const testPassword=randomBytes(12).toString('hex');
async function open(sha,pageName,api,state={}){
 const context=await browser.newContext(),page=await context.newPage();page.setDefaultTimeout(6000);
 await page.route('**/*',async route=>{
  const u=new URL(route.request().url()),p=u.pathname;
  if(u.hostname!=='calibration.invalid')return route.abort();
  const reply=(data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
  if(p.startsWith('/api/')){
   if(await api?.({route,u,p,reply}))return;
   if(p==='/api/state')return reply({...base,...state});
   if(p==='/api/templates')return reply({data:[],templates:[]});
   if(p==='/api/admin/users')return reply({users:[{user:'owner',managed:true,own:true,projects:1}]});
   if(p==='/api/admin/project')return reply({id:'default',name:'Default',owner:null,envs,users:[],schedules:[],providers:{custom:{name:'Custom'}},ai:{provider:'custom'},notify:{values:{}},channels:[]});
   if(p==='/api/generate')return reply({summary:'Fake AI response',menusKnown:true,notes:[],warnings:[],feature:'Feature: A\nScenario: A\n Given test',file:'generated.feature'});
   if(p==='/api/file')return route.fulfill({contentType:'text/plain',body:'Feature: Original\nScenario: Original\n Given test'});
   if(p==='/api/save')return reply({path:u.searchParams.get('path'),errors:[],warnings:[]});
   return reply({errors:[],warnings:[]});
  }
  const name=p==='/'?'index.html':p.slice(1).includes('.')?p.slice(1):p.slice(1)+'.html';
  try{return route.fulfill({contentType:name.endsWith('.js')?'application/javascript':name.endsWith('.css')?'text/css':'text/html',body:source(sha,name)});}catch{return route.fulfill({status:404,body:''});}
 });
 await page.goto('http://calibration.invalid/'+pageName);
 return {page,context};
}
async function run(id,fn){try{await fn();results.push({id,status:'reproduced'});console.log('PASS '+id);}catch(e){results.push({id,status:'failed',error:e.message});console.log('FAIL '+id+': '+e.message);}}
try{
 await run('stop-button-empty-dataset',async()=>{let stops=0;const {page,context}=await open(shas.old63,'',async({p,reply})=>{if(p==='/api/stop'){stops++;await reply({});return true;}}, {running:'run1',runs:[{id:'run1',status:'running',envName:'UAT'}]});try{await page.locator('[data-stop]').click();assert.equal(await page.locator('dialog[open]').count(),0);assert.equal(stops,0);}finally{await context.close();}});
 await run('account-network-lock',async()=>{const {page,context}=await open(shas.old47,'accounts',async({route,p})=>{if(p==='/api/admin/users'&&route.request().method()==='POST'){await route.abort();return true;}});try{await page.locator('#uName').fill('new-user');await page.locator('#uPass').fill(testPassword);const error=page.waitForEvent('pageerror');await page.locator('#save').click();await error;assert.equal(await page.locator('#save').isDisabled(),true);}finally{await context.close();}});
 await run('account-owner-delete-data-warning',async()=>{const {page,context}=await open(shas.old47,'accounts');try{await page.locator('[data-del="owner"]').click();const text=await page.locator('#dlgText').textContent();assert.match(text,/không đăng nhập/);assert.doesNotMatch(text,/dự án|kịch bản|môi trường/);}finally{await context.close();}});
 await run('settings-switch-record-dirty',async()=>{const {page,context}=await open(shas.old47,'settings#env');try{await page.locator('[data-tab="env"]').click();await page.locator('[data-id="e1"] [data-act="edit"]').click();await page.locator('#eName').fill('Unsaved UAT');await page.locator('[data-id="e2"] [data-act="edit"]').click();assert.equal(await page.locator('#eName').inputValue(),'Dev');assert.equal(await page.locator('dialog[open]').count(),0);}finally{await context.close();}});
 for(const [key,expectedDirty] of [['old63',false],['fix63',true]])await run('editor-name-snapshot-race-'+key,async()=>{let release,started;const begun=new Promise(r=>started=r),gate=new Promise(r=>release=r);let savedPath='';const {page,context}=await open(shas[key],'editor?path=features/default/a.feature',async({p,u,route,reply})=>{if(p==='/api/file'&&u.searchParams.get('path')?.endsWith('/b.feature')){started();await gate;await reply({errors:['missing']},404);return true;}if(p==='/api/save'){savedPath=u.searchParams.get('path');await reply({path:savedPath,errors:[],warnings:[]});return true;}});try{await page.waitForFunction(()=>document.querySelector('#text').value.includes('Original'));await page.locator('#name').fill('b.feature');await page.locator('#save').click();await begun;await page.locator('#name').fill('c.feature');release();await page.waitForFunction(()=>document.querySelector('#msg').textContent.includes('Đã lưu'));assert.equal(savedPath,'features/default/b.feature');const dirty=await page.locator('#state').evaluate(e=>e.textContent.includes('Chưa lưu'));assert.equal(dirty,expectedDirty);}finally{release?.();await context.close();}});
 for(const [key,expectedPosts] of [['old63',1],['fix63',0]])await run('editor-check-http500-overwrite-'+key,async()=>{let posts=0;const {page,context}=await open(shas[key],'editor?path=features/default/a.feature',async({p,u,reply})=>{if(p==='/api/file'&&u.searchParams.get('path')?.endsWith('/b.feature')){await reply({errors:['temporary failure']},500);return true;}if(p==='/api/save'){posts++;await reply({path:u.searchParams.get('path'),errors:[],warnings:[]});return true;}});try{await page.waitForFunction(()=>document.querySelector('#text').value.includes('Original'));await page.locator('#name').fill('b.feature');await page.locator('#save').click();await page.waitForFunction(()=>document.querySelector('#msg').textContent);assert.equal(posts,expectedPosts);}finally{await context.close();}});
 await run('editor-save-then-leave-dirty',async()=>{let release,started;const begun=new Promise(r=>started=r),gate=new Promise(r=>release=r);const {page,context}=await open(shas.fix63,'editor?path=features/default/a.feature',async({p,u,reply})=>{if(p==='/api/save'){started();await gate;await reply({path:u.searchParams.get('path'),errors:[],warnings:[]});return true;}});try{await page.waitForFunction(()=>document.querySelector('#text').value.includes('Original'));await page.locator('#text').fill('Feature: Draft A');await page.evaluate(()=>{window.__guardDone=false;window.qcGuard().then(v=>{window.__guardResult=v;window.__guardDone=true;});});await page.locator('dialog[open] [value="save"]').click();await begun;await page.locator('#text').fill('Feature: Draft B');release();await page.waitForFunction(()=>window.__guardDone);assert.equal(await page.evaluate(()=>window.__guardResult),true);assert.equal(await page.locator('#state').evaluate(e=>e.textContent.includes('Chưa lưu')),true);}finally{release?.();await context.close();}});
 for(const mode of ['race','http500'])await run(mode==='race'?'ai-save-response-dirty-race':'ai-file-check-server-error',async()=>{let release,started;const begun=new Promise(r=>started=r),gate=new Promise(r=>release=r);let posts=0;const {page,context}=await open(shas.old49,'generate',async({p,u,reply})=>{if(p==='/api/file'){await reply({errors:['test']},mode==='http500'?500:404);return true;}if(p==='/api/save'){posts++;started();if(mode==='race')await gate;await reply({path:u.searchParams.get('path'),errors:[],warnings:[]});return true;}});try{await page.locator('#paste').fill('Fake test case');await page.locator('#gen').click();await page.locator('#out').waitFor({state:'visible'});await page.locator('#save').click();await begun;if(mode==='race'){await page.locator('#text').fill('Feature: Edited B');release();}await page.waitForFunction(()=>document.querySelector('#msg').textContent.includes('Đã lưu'));assert.equal(posts,1);if(mode==='race')assert.match(await page.locator('#state').textContent(),/Đã lưu/);}finally{release?.();await context.close();}});
}finally{await browser.close();console.log('GOLD_RESULTS '+JSON.stringify(results));}
if(results.some(r=>r.status!=='reproduced'))process.exitCode=1;
