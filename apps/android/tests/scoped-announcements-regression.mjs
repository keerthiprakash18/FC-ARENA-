import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import {mkdir} from 'node:fs/promises';
import {createUiContext,checkLayout} from './phase-ui-harness.mjs';
const origin=process.env.SMOKE_WEB_ORIGIN||'http://127.0.0.1:3000';
const out=process.env.SMOKE_OUTPUT||'.cache/scoped-announcements';await mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const league='20c87120-d984-454e-a259-70006e36eea0', tournament='30c87120-d984-454e-a259-70006e36eea0';
const targets=[{scope:'LEAGUE',id:league,name:'Arena League'},{scope:'TOURNAMENT',id:tournament,name:'Arena Cup'}];
let passed=0;
try{
 for(const width of [320,390,768,1280])for(const mode of ['LIGHT','DARK']){
  let unread=0,posts=[],alerts=[],summaryReads=0;
  const requests=[];
  const f=await createUiContext(browser,{width,direct:true,mode,reducedMotion:width===390&&mode==='DARK'?'no-preference':'reduce',overrides:{
   '/api/announcements':{announcements:posts,publishTargets:targets,canPublish:true},
   '/api/notifications':(route,headers)=>{const q=new URL(route.request().url()).searchParams;if(q.has('summary'))summaryReads++;return route.fulfill({headers,json:{success:true,data:q.has('summary')?{unreadCount:unread}:{unreadCount:unread,notifications:alerts},error:null}});},
  },onMutation:async(route,headers)=>{
   assert.equal(new URL(route.request().url()).pathname,'/api/announcements');
   const data=JSON.parse(route.request().postData());requests.push(data);
   assert.equal(data.scope,'TOURNAMENT');assert.equal(data.tournamentId,tournament);assert.equal(data.leagueId,undefined);
   assert.match(data.requestId,/^[a-f\d-]{36}$/);
   const now=new Date().toISOString();const post={id:data.requestId,title:data.title,body:data.body,publishedAt:now,createdBy:{fullName:'Tournament Admin'},tournament:{id:tournament,name:'Arena Cup'}};
   posts.unshift(post);unread++;alerts=[{id:'alert-'+post.id,title:post.title,message:'Arena Cup · '+post.body,href:'/announcements?announcementId='+post.id,createdAt:now,eventAt:now}];
   return route.fulfill({headers,json:{success:true,data:{announcement:post,notifiedCount:18},error:null}});
  }});
  try{
   await f.page.goto(origin+'/announcements');
   await f.page.getByText('New announcement',{exact:true}).click();
   await f.page.getByLabel('Audience',{exact:true}).selectOption('TOURNAMENT:'+tournament);
   await f.page.getByLabel('Title',{exact:true}).fill('Finals kickoff updated');
   await f.page.getByLabel('Announcement',{exact:true}).fill('Kickoff is at 8pm. Please be ready 10 minutes early.');
   assert(summaryReads>0);
   const formAxe=await new AxeBuilder({page:f.page}).include('form').analyze();assert.deepEqual(formAxe.violations.map(v=>v.id),[]);
   await checkLayout(f.page,`announcement composer ${width} ${mode}`);
   await f.page.getByRole('button',{name:'Publish & notify',exact:true}).click();
   await f.page.getByText(/18 inbox notifications queued/).waitFor();
   await f.page.getByRole('heading',{name:'Finals kickoff updated',exact:true}).waitFor();
   const toast=f.page.locator('div[role="status"]').filter({hasText:'Finals kickoff updated'});await toast.waitFor();
   assert.equal(await toast.locator('img').getAttribute('src'),'/icons/icon-192-v3.png');
   assert.match(await toast.getByRole('link').getAttribute('href'),/^\/announcements\?announcementId=/);
   const animated=await toast.evaluate(el=>getComputedStyle(el).animationName);
   assert(width===390&&mode==='DARK'?animated!=='none':animated==='none');
   const axe=await new AxeBuilder({page:f.page}).include('section[aria-label="Official announcements"]').include('div[role="status"]').analyze();assert.deepEqual(axe.violations.map(v=>v.id),[]);
   await checkLayout(f.page,`announcements and branded toast ${width} ${mode}`);
   await f.page.screenshot({path:`${out}/announcement-${width}-${mode.toLowerCase()}.png`,fullPage:true});
   await toast.getByRole('button',{name:'Dismiss notification'}).click();assert.equal(await toast.count(),0);
   assert.equal(requests.length,1);assert.deepEqual(f.errors,[]);passed++;console.log(`PASS ${width} ${mode}: audience, publish, branded alert, motion preference, axe`);
  }finally{await f.context.close();}
 }
 {
  let tries=0;const ids=[];
  const f=await createUiContext(browser,{width:390,direct:true,overrides:{'/api/announcements':{announcements:[],publishTargets:targets,canPublish:true}},onMutation:async(route,headers)=>{
   const data=JSON.parse(route.request().postData());ids.push(data.requestId);tries++;
   return route.fulfill({status:tries===1?500:200,headers,json:tries===1?{success:false,data:null,error:{message:'Test connection failure'}}:{success:true,data:{notifiedCount:5},error:null}});
  }});
  try{
   await f.page.goto(origin+'/announcements');await f.page.getByText('New announcement',{exact:true}).click();
   await f.page.getByLabel('Audience',{exact:true}).selectOption('TOURNAMENT:'+tournament);
   await f.page.getByLabel('Title',{exact:true}).fill('Draft kept after a failure');await f.page.getByLabel('Announcement',{exact:true}).fill('Retrying a network failure must reuse the same publishing request.');
   await f.page.getByRole('button',{name:'Publish & notify',exact:true}).click();await f.page.getByRole('alert').filter({hasText:'Test connection failure'}).waitFor();
   assert.equal(await f.page.getByLabel('Title',{exact:true}).inputValue(),'Draft kept after a failure');
   await f.page.getByRole('button',{name:'Publish & notify',exact:true}).click();await f.page.getByText(/5 inbox notifications queued/).waitFor();
   assert.equal(ids.length,2);assert.equal(ids[0],ids[1]);assert.deepEqual(f.errors,[]);passed++;console.log('PASS retry: draft and idempotency key preserved');
  }finally{await f.context.close();}
 }
 for(const view of ['player','pinned','legacy-pinned']){
  const post={id:'40c87120-d984-454e-a259-70006e36eea0',title:'An official tournament update',body:'Every participant can read this official update.',publishedAt:new Date().toISOString(),createdBy:{fullName:'Tournament Admin'},tournament:{id:tournament,name:'Arena Cup'}};
  const f=await createUiContext(browser,{width:320,direct:true,role:view==='player'?'USER':'SUPER_ADMIN',overrides:{'/api/announcements':{announcements:[post],publishTargets:view==='player'?[]:targets,canPublish:view!=='player'}}});
  try{
   await f.page.goto(origin+'/announcements'+(view==='pinned'?'?announcementId='+post.id:view==='legacy-pinned'?'?announcementId=50c87120-d984-454e-a259-70006e36eea0':''));
   await f.page.getByRole('heading',{name:view==='legacy-pinned'?'Announcement unavailable':post.title,exact:true}).waitFor();
   assert.equal(await f.page.getByText('New announcement',{exact:true}).count(),0);
   await checkLayout(f.page,view+' announcements');assert.deepEqual(f.errors,[]);assert.deepEqual(f.mutations,[]);passed++;console.log('PASS '+view+': focused reading and publishing permissions');
  }finally{await f.context.close();}
 }
 console.log(JSON.stringify({passed}));
}finally{await browser.close();}
