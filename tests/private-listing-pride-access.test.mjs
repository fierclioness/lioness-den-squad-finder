import assert from "node:assert/strict";
import {test} from "node:test";
import {makeMatchmakerHttpHandler} from "../matchmaker/http-handler.mjs";

test("private listings enforce current Pride membership for commands and buttons",async()=>{
 const keys=await crypto.subtle.generateKey("Ed25519",true,["sign","verify"]);
 const publicKeyHex=Buffer.from(await crypto.subtle.exportKey("raw",keys.publicKey)).toString("hex");
 const owner="111111111111111111", member="222222222222222222";
 const guild="1546529497925296199", role="1546659857875079290";
 const config={publicKeyHex,enabled:true,allowedTesterIds:new Set([owner]),
  claimReplay:async()=>true,dispatch:async()=>({content:"authorized"})};
 const ownerOnly=makeMatchmakerHttpHandler(config);
 const memberMode=makeMatchmakerHttpHandler({...config,prideMemberAccess:true});
 const disabled=makeMatchmakerHttpHandler({...config,enabled:false,prideMemberAccess:true});
 async function authorized(handler,user,roles,type=2,guildId=guild,extra={}){
  const timestamp=String(Math.floor(Date.now()/1000));
  const body=JSON.stringify({id:"333333333333333333",type,guild_id:guildId,
   member:{user:{id:user},roles,...extra},data:type===2?{name:"squad"}:{custom_id:"mm:confirm:test"}});
  const signature=Buffer.from(await crypto.subtle.sign("Ed25519",keys.privateKey,Buffer.from(timestamp+body))).toString("hex");
  const response=await handler(new Request("https://example.invalid",{method:"POST",body,
   headers:{"x-signature-timestamp":timestamp,"x-signature-ed25519":signature}}));
  const {data}=await response.json();
  assert.equal(data.flags,64);
  return data.content==="authorized";
 }
 for(const type of [2,3]){
  assert.equal(await authorized(ownerOnly,owner,[],type),true);
  assert.equal(await authorized(ownerOnly,member,[role],type),false);
  assert.equal(await authorized(memberMode,member,[role],type),true);
  for(const roles of [undefined,[],[guild],role,[Number(role)]]){
   assert.equal(await authorized(memberMode,member,roles,type),false);
  }
  assert.equal(await authorized(memberMode,owner,[],type),false);
  assert.equal(await authorized(memberMode,member,[role],type,"444444444444444444"),false);
  assert.equal(await authorized(memberMode,member,[role],type,guild,{pending:true}),false);
  assert.equal(await authorized(memberMode,member,[role],type,guild,{user:{id:member,bot:true}}),false);
  assert.equal(await authorized(disabled,member,[role],type),false);
 }
});
