// Deployed or local web assets; every API response is synthetic and intercepted.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import {createUiContext,checkLayout,user} from './phase-ui-harness.mjs';

const origin=process.env.SMOKE_WEB_ORIGIN||'http://127.0.0.1:3000';
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname));
const output=process.env.SMOKE_OUTPUT||'.cache/auth-journey';await mkdir(output,{recursive:true});
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const scans=[];
const ok=(route,headers,data)=>route.fulfill({headers,json:{success:true,data,error:null}});
async function appearance(page,label,runAxe=true){
 await page.getByRole('heading',{level:1}).first().waitFor();await page.evaluate(()=>document.fonts.ready);
 const style=await page.getByRole('heading',{level:1}).first().evaluate(el=>({font:getComputedStyle(el).fontFamily,canvas:getComputedStyle(document.querySelector('main')).backgroundColor}));
 assert(style.font.includes('Arena Access Display'),`${label}: shared sports typography`);assert.equal(style.canvas,'rgb(10, 16, 22)',`${label}: shared obsidian canvas`);
 assert(await page.evaluate(()=>document.fonts.check('600 38px "Arena Access Display"')&&document.fonts.check('400 16px "Arena Access Text"')));
 await checkLayout(page,label);
 if(!runAxe)return; // Axe needs page scripts; the compatibility SSR checks intentionally disable them.
 const axe=await new AxeBuilder({page}).include('main').analyze();
 const scan={label,violations:axe.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}))};scans.push(scan);assert.deepEqual(scan.violations,[]);
}
try{
 for(const width of [320,390,768,1280])for(const mode of ['LIGHT','DARK']){
  for(const path of ['/register','/forgot-password','/reset-password','/profile/complete','/auth/social/callback']){
   const f=await createUiContext(browser,{width,direct:true,mode,overrides:{'/api/auth/me':{user:{...user,dateOfBirth:null,phoneNumber:null}},'/api/auth/social/providers':{google:true,facebook:true}}});
   try{
    await f.page.goto(origin+path);
    if(path==='/profile/complete')await f.page.getByLabel('WhatsApp number',{exact:true}).waitFor();
    if(path==='/auth/social/callback')await f.page.getByRole('main').getByRole('alert').waitFor();
    if(path==='/register'){
     const name=await f.page.getByLabel('Full Name',{exact:true}).boundingBox(),email=await f.page.getByLabel('Email',{exact:true}).boundingBox();
     if(width>=768){assert(Math.abs(name.y-email.y)<2);assert(name.width>200&&email.width>200,'Desktop/tablet registration fields remain usable.');}
     else assert(email.y>name.y+name.height,'Phone registration follows a single reading column.');
     const padding=await f.page.getByLabel('Full Name',{exact:true}).evaluate(el=>parseFloat(getComputedStyle(el).paddingLeft));assert(padding<=20,'Plain account fields do not reserve empty icon space.');
    }
    const label=`${path} ${width}/${mode}`;await appearance(f.page,label);assert.deepEqual(f.errors,[]);assert.equal(f.mutations.length,0);
    await f.page.screenshot({path:`${output}/account-${path.replaceAll('/','_')}-${width}-${mode.toLowerCase()}.png`,fullPage:true});
   }finally{await f.context.close();}
  }
  console.log(`PASS account design ${width}/${mode}: registration, recovery, reset, profile completion, callback error; all-rule axe`);
 }
 // Legacy email-verification links retain the same branded server-rendered state.
 for(const width of [320,1280]){
  const context=await browser.newContext({javaScriptEnabled:false,viewport:{width,height:850},serviceWorkers:'block'});
  try{const page=await context.newPage();await page.goto(origin+'/verify-email');await page.getByText('Your account does not need an email OTP.',{exact:true}).waitFor();await appearance(page,`verification compatibility SSR ${width}`,false);}finally{await context.close();}
 }
 const verify=await createUiContext(browser,{width:390,direct:true});
 try{await verify.page.goto(origin+'/verify-email');await verify.page.waitForURL('**/login');assert.deepEqual(verify.errors,[]);}finally{await verify.context.close();}
 const registration=await createUiContext(browser,{width:390,direct:true,onMutation:(route,headers)=>{
  assert.equal(new URL(route.request().url()).pathname,'/api/auth/register');return ok(route,headers,{message:'Your player account is ready.',player:{playerCode:'SYNTHETIC'}});
 }});
 try{
  const invite='a'.repeat(48);await registration.page.goto(origin+'/register?invite='+invite);
  for(const [label,value]of[['Full Name','Account Journey Player'],['Email','journey@example.invalid'],['In-Game Name','JourneyPlayer'],['Date of birth','2000-02-29'],['WhatsApp number','+919876543210'],['Password','Fixture123!'],['Confirm Password','Fixture123!']])await registration.page.getByLabel(label,{exact:true}).fill(value);
  await registration.page.getByRole('button',{name:'Show password',exact:true}).click();assert.equal(await registration.page.getByLabel('Password',{exact:true}).getAttribute('type'),'text');
  await registration.page.getByRole('button',{name:'Hide password',exact:true}).click();
  await registration.page.getByRole('button',{name:'Create Player Account',exact:true}).click();await registration.page.waitForURL('**/login?invite='+invite);
  await registration.page.getByRole('status').filter({hasText:'Your player account is ready.'}).waitFor();assert.equal(registration.mutations.length,1);assert.deepEqual(registration.errors,[]);
 }finally{await registration.context.close();}
 let sends=0,resets=0;
 const recovery=await createUiContext(browser,{width:390,direct:true,onMutation:(route,headers)=>{
  const path=new URL(route.request().url()).pathname,body=route.request().postDataJSON();assert.equal(body.email,'journey@example.invalid');
  if(path==='/api/auth/forgot-password'){sends++;return ok(route,headers,{});}
  assert.equal(path,'/api/auth/reset-password');resets++;assert.equal(body.newPassword,'Fixture123!');assert.equal(body.confirmPassword,'Fixture123!');
  if(resets===1)return route.fulfill({status:422,headers,json:{success:false,data:null,error:{code:'INVALID_OTP',message:'Check the reset code and try again.'}}});
  assert.equal(body.otp,'654321');return ok(route,headers,{});
 }});
 try{
  await recovery.page.clock.install({time:new Date()});await recovery.page.goto(origin+'/forgot-password');
  await recovery.page.getByLabel('Email',{exact:true}).fill('journey@example.invalid');await recovery.page.getByRole('button',{name:'Continue',exact:true}).click();await recovery.page.waitForURL('**/reset-password');
  assert.equal(await recovery.page.getByLabel('Email',{exact:true}).inputValue(),'journey@example.invalid');assert(await recovery.page.getByRole('button',{name:/Resend code in/}).isDisabled());
  await recovery.page.getByLabel('6-digit OTP',{exact:true}).fill('123456');await recovery.page.getByLabel('New Password',{exact:true}).fill('Fixture123!');await recovery.page.getByLabel('Confirm Password',{exact:true}).fill('Fixture123!');
  await recovery.page.getByRole('button',{name:'Reset Password',exact:true}).click();await recovery.page.getByRole('alert').filter({hasText:'Check the reset code and try again.'}).waitFor();
  assert.equal(await recovery.page.getByLabel('New Password',{exact:true}).inputValue(),'Fixture123!');await appearance(recovery.page,'reset error preserves fields');
  await recovery.page.clock.fastForward(61000);await recovery.page.getByRole('button',{name:'Resend code',exact:true}).click();await recovery.page.getByText(/a new reset code has been requested/).waitFor();
  assert.equal(await recovery.page.getByLabel('6-digit OTP',{exact:true}).inputValue(),'');await recovery.page.getByLabel('6-digit OTP',{exact:true}).fill('654321');
  await recovery.page.getByRole('button',{name:'Reset Password',exact:true}).click();await recovery.page.waitForURL('**/login');
  assert.equal(await recovery.page.evaluate(()=>sessionStorage.getItem('fc_reset_email')),null);assert.equal(sends,2);assert.equal(resets,2);assert.deepEqual(recovery.errors,[]);
 }finally{await recovery.context.close();}
 await writeFile(output+'/auth-journey-report.json',JSON.stringify({status:'PASS',scans,syntheticAPIOnly:true,productionUserDataUsed:false,cases:['shared design across all account routes','registration success and invite preservation','legacy verification redirect and SSR','reset code request/cooldown/resend/error/retry/success']},null,2));
 console.log(`PASS complete account journey: ${scans.length} all-rule axe scans; registration/invite, verification, reset/resend/retry`);
}finally{await browser.close();}
