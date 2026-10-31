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
 const pr54='93d60a46b814b9f5f7540a4117969e87eb5df06b';
 await run('saved-filter-hidden-button-visible',async()=>{const {page,context}=await open(pr54,'');try{assert.equal(await page.locator('#delFilter').getAttribute('hidden'),'');assert.equal(await page.locator('#delFilter').isVisible(),true);}finally{await context.close();}});
 await run('saved-filter-delete-storage-error-success',async()=>{const {page,context}=await open(pr54,'');try{
  await page.waitForFunction(()=>document.querySelector('#saved').options.length>0);
  await page.evaluate(()=>{localStorage.setItem('qc_filters:admin:default',JSON.stringify([{name:'Known',q:'a',app:'',fres:''}]));renderFilters();});
  await page.locator('#saved').selectOption('Known');
  await page.evaluate(()=>{Storage.prototype.setItem=()=>{throw new DOMException('blocked','QuotaExceededError');};});
  await page.locator('#delFilter').click();await page.locator('#dlgYes').click();
  await page.waitForFunction(()=>document.querySelector('#msg').textContent.includes('Đã xoá'));
  const left=await page.evaluate(()=>JSON.parse(localStorage.getItem('qc_filters:admin:default')));assert.equal(left.length,1);assert.equal(await page.locator('#saved option[value="Known"]').count(),1);
 }finally{await context.close();}});
 await run('compare-response-overwrites-newer-selection',async()=>{
  let release,started;const begun=new Promise(r=>started=r),gate=new Promise(r=>release=r);let calls=0;
  const runs=[1,2,3,4].map(n=>({id:'20261001-00000'+n,status:'passed',envId:'e1',envName:'UAT',startedAt:'2026-10-01T00:00:0'+n+'Z',files:[],tests:[],stats:{passed:0,failed:0}}));
  const {page,context}=await open('bfd605a65dbcff57d30a110e310d9d715015fe21','results',async({p,u,reply})=>{if(p==='/api/compare'){calls++;const first=calls===1;if(first){started();await gate;}await reply({older:{at:runs[first?0:2].startedAt},newer:{at:runs[first?1:3].startedAt},env:'UAT',new:[{file:'features/default/a.feature',title:first?'OLDER_PAIR':'NEWER_PAIR'}],fixed:[],still:[],same:0,unknown:[]});return true;}},{runs});
  try{
   for(const n of [1,2])await page.locator('[data-pick="20261001-00000'+n+'"]').check();await page.locator('#compare').click();await begun;
   for(const n of [1,2])await page.locator('[data-pick="20261001-00000'+n+'"]').uncheck();for(const n of [3,4])await page.locator('[data-pick="20261001-00000'+n+'"]').check();await page.locator('#compare').click();
   await page.waitForFunction(()=>document.querySelector('#cmp').textContent.includes('NEWER_PAIR'));release();await page.waitForFunction(()=>document.querySelector('#cmp').textContent.includes('OLDER_PAIR'));
   assert.equal(calls,2);assert.equal(await page.locator('[data-pick="20261001-000003"]').isChecked(),true);assert.equal(await page.locator('[data-pick="20261001-000004"]').isChecked(),true);
  }finally{release?.();await context.close();}
 });
}finally{await browser.close();console.log('GOLD_RESULTS '+JSON.stringify(results));}
if(results.some(r=>r.status!=='reproduced'))process.exitCode=1;
