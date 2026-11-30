import assert from "node:assert/strict";
import test from "node:test";
import {assertSandboxApplication,allowedSyntheticListing,SANDBOX_APP,SANDBOX_APP_ID,SANDBOX_GUILD,verifySandboxGuild} from "./requests/sandbox.mjs";

const owner={id:"100000000000000602",username:"fierclioness_test",bot:false};
const app={id:SANDBOX_APP_ID,name:SANDBOX_APP,bot_public:false,interactions_endpoint_url:null,owner:{id:owner.id}};
const tester={id:"100000000000000603",username:"ctrlaltdefeat",bot:false};
const guild={id:"100000000000000604",name:SANDBOX_GUILD,ownerId:owner.id};
const bot={id:app.id,username:"phase3test",bot:true};

test("Phase 3 refuses existing application IDs and HTTP endpoint reuse",()=>{
  assert.doesNotThrow(()=>assertSandboxApplication(app));
  for(const override of [
    {id:"1572772707542507580"},{id:"1571640884087357510"},{id:"100000000000000610"},
    {bot_public:true},{owner:null},{team:{id:"100000000000000611"}},
    {interactions_endpoint_url:"https://example.invalid/existing"}
  ])assert.throws(()=>assertSandboxApplication({...app,...override}));
});

test("Phase 3 admits exactly its owner and CtrlAltDefeat as human test users",()=>{
  const payload={guilds:[guild],members:[owner,tester,bot],appId:app.id,appOwnerId:app.owner.id,approvedIds:[owner.id,tester.id]};
  assert.deepEqual(verifySandboxGuild(payload).accountIds,new Set([owner.id,tester.id]));
  const renamed=[{...owner,username:"renamed_owner"},{...tester,username:"renamed_tester"},bot];
  assert.deepEqual(verifySandboxGuild({...payload,members:renamed}).accountIds,new Set([owner.id,tester.id]));
  for(const bad of [
    {approvedIds:[owner.id]},
    {approvedIds:[owner.id,owner.id]},
    {approvedIds:[tester.id,owner.id]},
    {approvedIds:[owner.id,"100000000000000610"]},
    {guilds:[{...guild,id:"1546529497925296199"}]},
    {guilds:[guild,{...guild,id:"100000000000000609"}]},
    {guilds:[{...guild,ownerId:tester.id}]},
    {appOwnerId:tester.id},
    {appOwnerId:undefined},
    {members:[owner,{...tester,bot:true},bot]},
    {members:[owner,{...tester,id:"100000000000000610"},bot]},
    {members:[owner,tester,bot,{id:"100000000000000605",username:"unapproved",bot:false}]}
  ])assert.throws(()=>verifySandboxGuild({...payload,...bad}));
});

test("live test accepts the agreed synthetic listing values and rejects other text",()=>{
  const create=(game,availability)=>[{name:"create",options:[{name:"game",value:game},{name:"availability",value:availability}]}];
  assert.ok(allowedSyntheticListing(create("Call of Duty (TEST)","Friday evening (TEST)")));
  assert.equal(allowedSyntheticListing(create("Unapproved text","Friday evening (TEST)")),false);
  assert.equal(allowedSyntheticListing(create("Call of Duty (TEST)","Personal schedule")),false);
  assert.ok(allowedSyntheticListing([{name:"requests"}]));
});
