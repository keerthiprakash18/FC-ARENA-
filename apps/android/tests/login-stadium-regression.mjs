// Local production web assets; all account requests use synthetic intercepted data.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import {createUiContext,checkLayout,user} from './phase-ui-harness.mjs';
const origin=process.env.SMOKE_WEB_ORIGIN||'http://127.0.0.1:3000';
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Local web origin required');
const output=process.env.SMOKE_OUTPUT||'.cache/login-stadium';await mkdir(output,{recursive:true});
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const scans=[];
try{
 for(const width of [320,390,768,1280])for(const mode of ['LIGHT','DARK']){
  const f=await createUiContext(browser,{width,direct:true,mode,reducedMotion:'reduce'});
  try{
   await f.page.goto(origin+'/login');
   const signIn=f.page.getByRole('button',{name:'Sign In',exact:true});await signIn.waitFor();
   await f.page.waitForFunction(()=>!document.querySelector('button[type="submit"]').disabled);
   const visual=f.page.getByRole('region',{name:'FC ARENA football experience'});
   const image=await visual.evaluate(element=>getComputedStyle(element,'::before').backgroundImage);
   assert(image.includes('player-access-football-v1.webp'),'Login must show its bespoke football artwork, including on phones');
   await f.page.evaluate(()=>document.fonts.ready);
   const typography=await f.page.getByRole('heading',{name:'Enter the arena'}).evaluate(element=>({family:getComputedStyle(element).fontFamily,formSurface:getComputedStyle(element.parentElement.parentElement.parentElement).backgroundColor,canvas:getComputedStyle(document.querySelector('main')).backgroundColor}));
   assert(typography.family.includes('Arena Access Display'),'Login uses the actual bundled sports display typeface.');
   assert.equal(typography.formSurface,'rgb(17, 28, 37)','Player pass stays obsidian even for light-mode accounts.');
   assert.equal(typography.canvas,'rgb(10, 16, 22)');
   assert(await f.page.evaluate(()=>document.fonts.check('600 38px "Arena Access Display"')&&document.fonts.check('400 16px "Arena Access Text"')),'Both locally hosted typefaces must load.');
   assert.equal(await visual.evaluate(element=>getComputedStyle(element,'::before').animationName),'none');
   await f.page.getByLabel('Password',{exact:true}).fill('SyntheticOnly123!');
   await f.page.getByRole('button',{name:'Show password',exact:true}).click();
   assert.equal(await f.page.getByLabel('Password',{exact:true}).getAttribute('type'),'text');
   await f.page.getByRole('button',{name:'Hide password',exact:true}).click();
   assert.equal(await f.page.getByLabel('Password',{exact:true}).getAttribute('type'),'password');
   await checkLayout(f.page,`stadium login ${width}/${mode}`);assert.deepEqual(f.errors,[]);
   const axe=await new AxeBuilder({page:f.page}).include('main').analyze();
   scans.push({width,mode,violations:axe.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}))});
   await f.page.screenshot({path:`${output}/login-${mode.toLowerCase()}-${width}.png`,fullPage:true});
   assert.deepEqual(scans.at(-1).violations,[]);
   console.log(`PASS stadium login ${width}/${mode}: artwork, fields, password toggle, reduced motion, layout, all-rule axe`);
  }finally{await f.context.close();}
 }
 const motion=await createUiContext(browser,{width:390,direct:true,reducedMotion:'no-preference'});
 try{
  await motion.page.goto(origin+'/login');
  await motion.page.waitForFunction(()=>!document.querySelector('button[type="submit"]').disabled);
  const timing=await motion.page.getByRole('heading',{name:'Enter the arena'}).evaluate(element=>{const style=getComputedStyle(element.parentElement);return{duration:style.animationDuration,iterations:style.animationIterationCount};});
  assert.deepEqual(timing,{duration:'0.27s',iterations:'1'});
  assert(await motion.page.getByRole('button',{name:'Sign In',exact:true}).isEnabled(),'Decoration never delays sign-in readiness');
  console.log('PASS existing auth entrance preserved: 270ms, once, sign-in controls available');
 }finally{await motion.context.close();}
 let attempts=0;
 const retry=await createUiContext(browser,{width:390,direct:true,onMutation:(route,headers)=>{
  assert.equal(new URL(route.request().url()).pathname,'/api/auth/login');attempts++;
  if(attempts===1)return route.fulfill({status:401,headers,json:{success:false,data:null,error:{code:'INVALID_CREDENTIALS',message:'Check your email and password.'}}});
  return route.fulfill({headers,json:{success:true,data:{accessToken:'synthetic-fixture-only',expiresIn:900,user},error:null}});
 }});
 try{
  await retry.page.goto(origin+'/login');await retry.page.getByLabel('Email or Game Name',{exact:true}).fill(user.email);
  await retry.page.getByLabel('Password',{exact:true}).fill('SyntheticOnly123!');
  await retry.page.getByRole('button',{name:'Sign In',exact:true}).click();
  await retry.page.getByText('Check your email and password.',{exact:true}).waitFor();
  assert.equal(await retry.page.getByLabel('Password',{exact:true}).inputValue(),'SyntheticOnly123!');
  await retry.page.getByRole('button',{name:'Sign In',exact:true}).click();await retry.page.waitForURL('**/dashboard');assert.equal(attempts,2);
  console.log('PASS failed login preserves fields; retry establishes the existing session and opens Home');
 }finally{await retry.context.close();}
 const staticContext=await browser.newContext({javaScriptEnabled:false,viewport:{width:390,height:850},serviceWorkers:'block'});
 try{
  const page=await staticContext.newPage();await page.goto(origin+'/login');
  assert(await page.getByRole('button',{name:'Sign In',exact:true}).isDisabled());
  assert.equal(await page.locator('form').getAttribute('method'),'post');
  await page.getByText('Enable JavaScript to sign in securely to FC ARENA.',{exact:true}).waitFor();
  assert.equal(new URL(page.url()).search,'');
  console.log('PASS pre-hydration safety: disabled submit, POST fallback, no credential query string');
 }finally{await staticContext.close();}
 await writeFile(output+'/login-stadium-report.json',JSON.stringify({status:'PASS',scans,syntheticAPIOnly:true,productionUserDataUsed:false},null,2));
}finally{await browser.close();}
