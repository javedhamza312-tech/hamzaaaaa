/**
 * Paid-until flow against the Firebase EMULATORS (never the real project): trial over -> expired screen,
 * the owner writes subscriptions/<uid>.paidUntil -> the app opens by itself, a past date -> expired again.
 * Run like appFlow.e2e.mjs (same emulators and app settings; needs playwright-core).
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';
const APP='http://127.0.0.1:3999/', AUTH='http://127.0.0.1:9099/emulator/v1/projects/demo-hisabui', DB='http://127.0.0.1:8090/v1/projects/demo-hisabui/databases/(default)/documents/';
const rules=fs.readFileSync(process.env.RULES_FILE||new URL('../../firestore.rules',import.meta.url),'utf8');
await fetch('http://127.0.0.1:8090/emulator/v1/projects/demo-hisabui:securityRules',{method:'PUT',body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:rules}]}})});
const browser=await chromium.launch({channel:'chrome',args:['--host-resolver-rules=MAP *.googleapis.com ~NOTFOUND, MAP *.firebaseapp.com ~NOTFOUND']});
const page=await (await browser.newContext({viewport:{width:1366,height:800}})).newPage();
page.on('dialog',d=>d.accept());
const vis=(n)=>page.getByRole('button',{name:n,exact:true}).filter({visible:true}).first();
const w=(ms=1500)=>page.waitForTimeout(ms);
let failed=false;
async function step(name,fn){if(failed)return;try{await fn();console.log('OK  ',name)}catch(e){failed=true;console.log('FAIL',name,'-',e.message.split('\n')[0].slice(0,300));await page.screenshot({path:'paid-fail.png'})}}
const email=`paid-${Date.now()}@example.com`; let uid='';
const setPaid=async(d)=>{ const r=await fetch(DB+`subscriptions/${uid}`,{method:'PATCH',headers:{Authorization:'Bearer owner','content-type':'application/json'},body:JSON.stringify({fields:{paidUntil:{stringValue:d}}})}); if(!r.ok) throw new Error('admin write '+r.status+' '+(await r.text()).slice(0,100)); };
await step('sign up',async()=>{
  await page.goto(APP,{waitUntil:'domcontentloaded'});
  await page.getByText('Create a new account').click({timeout:90000});
  await page.getByLabel('Email address').fill(email);await page.getByLabel('Password').fill('Emulator-only-123');
  await vis('Create account').click();await page.getByText('Verify your email').waitFor({timeout:30000});
  const {oobCodes}=await (await fetch(`${AUTH}/oobCodes`)).json();
  await fetch(oobCodes.reverse().find(c=>c.email===email).oobLink);
  await vis('I have verified my email').click();await vis('Dashboard').waitFor({timeout:45000});await w(3000);
  const acc=await (await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-hisabui/accounts:query',{method:'POST',headers:{Authorization:'Bearer owner','content-type':'application/json'},body:'{}'})).json();
  uid=(acc.userInfo||[]).find(u=>u.email===email)?.localId; if(!uid) throw new Error('no uid');
});
await step('Account ID is shown on Buy Subscription (and is the real one)',async()=>{
  await vis('More').click();await w();
  await page.getByText('Buy Subscription',{exact:true}).first().click();
  const t=await page.getByTestId('account-id').innerText();
  if(!t.includes(uid)) throw new Error('uid not shown: '+t);
});
await step('trial over: expired screen; with no record it stays expired',async()=>{
  await page.evaluate(()=>{ Date.now=()=>new Date('2027-03-01').getTime(); });
  await vis('Dashboard').click();
  await page.getByText('Trial Period/Subscription Expired').waitFor({timeout:8000});
});
await step('owner writes paidUntil in the console -> the app opens by itself',async()=>{
  await setPaid('2027-12-06');
  await vis('Dashboard').waitFor({timeout:15000});
});
await step('Buy Subscription says Subscribed until the date',async()=>{
  await vis('More').click();await w();
  await page.getByText('Buy Subscription',{exact:true}).first().click();
  await page.getByText('Subscribed until 2027-12-06.').waitFor({timeout:5000});
});
await step('owner moves the date into the past -> expired again, says when it ended',async()=>{
  await setPaid('2027-02-01');
  await page.getByText('Trial Period/Subscription Expired').waitFor({timeout:15000});
  await page.getByText('Your subscription ended on 2027-02-01.').waitFor({timeout:3000});
});
await browser.close();console.log(failed?'FAILED':'done');process.exit(failed?1:0);
