import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import ts from 'typescript';
registerHooks({resolve(id,ctx,next) {
  if(id==='server-only')return {shortCircuit:true,url:'data:text/javascript,export {}'};
  if(id==='./city-tenant')return {shortCircuit:true,url:'data:text/javascript,export class CityAccessError extends Error {}'};
  return next(id,ctx);
},load(url,ctx,next){
  if(!url.endsWith('.ts'))return next(url,ctx);
  const source=ts.transpileModule(readFileSync(new URL(url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;
  return {shortCircuit:true,format:'module',source};
}});
const {verifyWebsiteLeadSignature,parseWebsiteLead}=await import('../lib/city-website-leads.ts');
const [body,headers]=JSON.parse(readFileSync(0,'utf8'));
const key=readFileSync(process.argv[2]+'/private/city.key','utf8');
const [time,signature]=headers.slice(1).map(h=>h.split(': ')[1]);
assert.ok(verifyWebsiteLeadSignature(key,time,signature,Buffer.from(body)));
assert.ok(!verifyWebsiteLeadSignature(key,time,signature,Buffer.from(body+' ')));
const lead=parseWebsiteLead(JSON.parse(body));
assert.equal(lead.fullName,'Δοκιμή');
assert.equal(lead.website,'https://example.test/a');
assert.equal(lead.utmSource,'test');
assert.equal(lead.privacyAccepted,null);
for(const label of ['MyRewards','Spring','ChatGPT Ads','Ραδιοφωνική Διαφήμιση','Άμεσα','Πωλήσεις','000000000']) assert.ok(lead.projectDescription.includes(label));
console.log('PASS PHP handler, failed challenge, retry, SMTP count, redirect, signature and CITY parser');
