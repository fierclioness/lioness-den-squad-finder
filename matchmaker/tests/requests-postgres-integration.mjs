import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import pg from "pg";
import {makeMatchmakerServer} from "../server-composition.mjs";
import {makeRequestStore} from "../requests/store.mjs";
import {makeRequestMaintenance,makeRequestMembership,makeRequestNoticeWorker,REQUEST_NOTICE} from "../requests/maintenance.mjs";
import {makeRequestDiscordTransport} from "../requests/discord.mjs";
import {DURATIONS,PRESETS} from "../requests/components.mjs";
import {squadCommand,squadRequestCommand} from "../discord-command-manifest.mjs";

if(process.env.PGDATABASE!=="matchmaker_test"||process.env.PGHOST!=="localhost")
  throw Error("Refusing to use a non-disposable database");
const options={host:"localhost",database:"matchmaker_test",port:Number(process.env.PGPORT||5432),
  user:process.env.PGUSER,password:process.env.PGPASSWORD};
const clients=[new pg.Client(options),new pg.Client(options)];
const a="100000000000000001",b="100000000000000002",outsider="100000000000000003";
const guild="100000000000000800";
const names={[a]:"alpha.tester",[b]:"bravo_tester",[outsider]:"unapproved"};
const audience=new Set([a,b]);
const keys=generateKeyPairSync("ed25519");
const publicKeyHex=keys.publicKey.export({format:"der",type:"spki"}).subarray(-32).toString("hex");
let seq=100000000000000000n;
const cmd=(name,options=[])=>({type:2,data:{name:"squad",options:[{name,options}]}});
const press=custom_id=>({type:3,data:{custom_id,component_type:2}});
const select=(custom_id,value)=>({type:3,data:{custom_id,component_type:3,values:[value]}});
function signed(actor,interaction){
  const timestamp=String(Math.floor(Date.now()/1000));
  const body=Buffer.from(JSON.stringify({id:String(++seq),guild_id:guild,member:{user:{id:actor,username:names[actor]}},...interaction}));
  const signature=sign(null,Buffer.concat([Buffer.from(timestamp),body]),keys.privateKey).toString("hex");
  return new Request("https://example.invalid/den-matchmaker",{method:"POST",
    headers:{"x-signature-timestamp":timestamp,"x-signature-ed25519":signature},body});
}
const query=(sql,params)=>clients[0].query(sql,params);
const otherQuery=(sql,params)=>clients[1].query(sql,params);
const store=makeRequestStore({query,allowedTesterIds:audience});
const otherStore=makeRequestStore({query:otherQuery,allowedTesterIds:audience});
const handler=makeMatchmakerServer({query,publicKeyHex,guildId:guild,enabled:true,allowedTesterIds:audience,requestsEnabled:true,
  requestRoomLinks:{"Squad Room 1":"https://discord.com/channels/"+guild+"/100000000000000020"}});
const shortcutHandler=makeMatchmakerServer({query,publicKeyHex,guildId:guild,enabled:true,allowedTesterIds:audience,
  requestsEnabled:true,requestProfileShortcutEnabled:true});
function components(body){return (body.data.components??[]).flatMap(row=>row.components);}
function button(body,label){
  const result=components(body).find(c=>c.label===label);
  assert.ok(result,"Missing button "+label);
  return result.custom_id;
}
async function reply(actor,interaction,handle=handler){
  const response=await handle(signed(actor,interaction));
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(body.data.flags,64);
  assert.deepEqual(body.data.allowed_mentions,{parse:[]});
  assert.ok(body.data.content.length<=1850);
  assert.ok(components(body).every(c=>c.custom_id.length<=100));
  return body;
}
async function addListing(member,game="Call of Duty"){
  const p=await query("select matchmaker_internal.prepare_preview($1,$2,'Xbox','Casual','Optional','ET','Friday evening') as token",[member,game]);
  await query("select matchmaker_internal.confirm_preview($1,$2)",[member,p.rows[0].token]);
  return (await query("select request_reference from matchmaker_internal.squad_listings where status='active' and owner_discord_id=$1",[member])).rows[0].request_reference;
}
async function beginListingRequest(actor,listing){
  let response=await reply(actor,cmd("list"));
  let choice=components(response).find(c=>c.custom_id==="rs:start:"+listing);
  if(!choice){
    response=await reply(actor,press(button(response,"Next")));
    choice=components(response).find(c=>c.custom_id==="rs:start:"+listing);
  }
  assert.ok(choice);
  return reply(actor,press(choice.custom_id));
}
async function prep(listing,hours=2,preset=0){
  const token=await store.prepare(a,names[a],listing,hours,preset);
  assert.ok(token);
  return token;
}
async function getIncoming(reference){
  const [r]=await store.inbox(b,"in",0);
  assert.ok(r);
  if(!reference||r.id===reference)return r;
  for(let index=1;index<r.total;index++){
    const [next]=await store.inbox(b,"in",index);
    if(next?.id===reference)return next;
  }
  throw Error("Expected request in inbox");
}
async function resetPhaseTables(){
  // Only synthetic objects in this disposable database.
  await query("delete from matchmaker_requests.requests; delete from matchmaker_requests.drafts; delete from matchmaker_requests.send_events");
}
try{
  await Promise.all(clients.map(c=>c.connect()));
  await Promise.all(clients.map(c=>c.query("SET ROLE service_role")));
  const policy=(await query("select count(*)::int as n,bool_and(relrowsecurity) as rls from pg_class join pg_namespace on pg_namespace.oid=pg_class.relnamespace where nspname='matchmaker_requests' and relkind='r'")).rows[0];
  assert.deepEqual(policy,{n:6,rls:true});
  for(const role of ["anon","authenticated"]){
    const privileges=await query("select has_schema_privilege($1,'matchmaker_requests','USAGE') as schema,has_table_privilege($1,'matchmaker_requests.requests','SELECT') as reads,has_function_privilege($1,'matchmaker_requests.cleanup()','EXECUTE') as cleanup,has_function_privilege($1,'matchmaker_requests.request_gate(matchmaker_requests.discord_id,uuid,text[],timestamptz)','EXECUTE') as gate",[role]);
    assert.deepEqual(privileges.rows[0],{schema:false,reads:false,cleanup:false,gate:false});
  }
  assert.equal(squadCommand.options.length,4);
  assert.equal(squadRequestCommand.options.at(-1).name,"requests");
  const base=makeMatchmakerServer({query,publicKeyHex,guildId:guild,enabled:true,allowedTesterIds:new Set([a])});
  assert.match((await reply(a,cmd("mine"),base)).data.content,/don.t have an active gaming listing/);
  assert.equal(components(await reply(a,cmd("list"),base)).length,0);
  assert.match((await reply(a,press("rs:inbox:0"),base)).data.content,/Unsupported/);
  assert.match((await reply(outsider,cmd("requests"))).data.content,/authorized testers/);
  const wrongGuild=await reply(a,{...cmd("requests"),guild_id:"1546529497925296199"});
  assert.match(wrongGuild.data.content,/Lioness Den members only/);
  const listingB=await addListing(b);
  const listingA=await addListing(a,"Sea of Thieves");

  let s=await beginListingRequest(a,listingB);
  let menu=components(s).find(c=>c.type===3);
  assert.deepEqual(menu.options,DURATIONS);
  s=await reply(a,select(menu.custom_id,"36"));
  menu=components(s).find(c=>c.type===3);
  assert.deepEqual(menu.options.map(x=>x.label),PRESETS);
  s=await reply(a,select(menu.custom_id,"1"));
  assert.match(s.data.content,/recipient will see your Discord username/);
  assert.match(s.data.content,/@alpha\\.tester|@alpha\.tester/);
  assert.match(s.data.content,/Plan Ahead/);
  assert.match(s.data.content,/Just looking for some chill games!/);
  const canceledId=button(s,"Send Request");
  assert.match((await reply(a,press(button(s,"Cancel")))).data.content,/wasn’t sent/);
  assert.match((await reply(a,press(canceledId))).data.content,/unavailable/);

  assert.equal((await store.preferences(b)).dm_opt_in,false);
  const settings=await reply(b,press("rs:settings"));
  assert.match(settings.data.content,/DM notifications: \*\*Off/);
  const onSettings=await reply(b,press(button(settings,"Enable DM notifications")));
  assert.match(onSettings.data.content,/DM notifications: \*\*On/);
  for(const response of [settings,onSettings]){
    assert.match(response.data.content,/DM alerts are optional/);
    assert.match(response.data.content,/turn them on here and allow DMs in this server’s Discord privacy settings/);
    assert.match(response.data.content,/use your private inbox in \/squad requests/);
    assert.ok(button(response,"Incoming"));
  }
  assert.equal((await store.preferences(b)).dm_opt_in,true);
  const token=await prep(listingB,24,4);
  assert.equal(await otherStore.send(b,token),"unavailable","Another account cannot confirm a preview");
  assert.equal(await store.send(a,token),"sent");
  assert.equal(await store.send(a,token),"unavailable");
  const request=await getIncoming();
  const duplicate=await reply(a,press("rs:start:"+listingB));
  assert.match(duplicate.data.content,/already have a pending request/);
  assert.ok(components(duplicate).every(component=>component.type!==3));
  assert.equal(await store.requestGate(b,listingA),"unavailable","Reciprocal pending requests stay private");
  assert.equal(await store.requestGate(outsider,listingB),"unavailable");
  assert.equal(await store.requestGate(b,listingB),"unavailable");
  assert.notEqual(request.game,"");
  assert.equal(request.sender_username,names[a]);
  assert.equal(request.recipient_username,null);
  const pendingTiming=(await query("select expires_at-created_at as lifetime from matchmaker_requests.requests where id=$1",[request.id])).rows[0].lifetime;
  assert.equal(pendingTiming.days,1);
  assert.match((await reply(b,cmd("requests"))).data.content,/Expires <t:\d+:f>/);
  assert.doesNotMatch((await reply(a,press("rs:sent:0"))).data.content,/bravo_tester|100000000000000002/);
  assert.match((await reply(a,press("rs:accept:"+request.id))).data.content,/unavailable/);
  assert.match((await reply(outsider,press("rs:accept:"+request.id))).data.content,/authorized testers/);
  assert.doesNotMatch((await reply(a,press("rs:discord:"+request.id),shortcutHandler)).data.content,/<@/);

  // Reproduce the live November 30 sequence: a verified member and DM
  // channel, followed by Discord refusing the message as 403 / 50278.
  const dmStages=[],dmDiagnostics=[];
  const refusedTransport=makeRequestDiscordTransport({
    guildId:guild,enabled:true,botToken:"test.token.for.mock.only",onDiagnostic:event=>dmDiagnostics.push(event),
    async fetchFn(url,requestOptions){
      if(url.endsWith("/members/"+b)){
        dmStages.push("membership");
        return Response.json({user:{id:b}});
      }
      if(url.endsWith("/users/@me/channels")){
        dmStages.push("open_dm");
        assert.deepEqual(JSON.parse(requestOptions.body),{recipient_id:b});
        return Response.json({id:"100000000000000030",type:1,recipients:[{id:b}]});
      }
      assert.ok(url.endsWith("/channels/100000000000000030/messages"));
      dmStages.push("send_dm");
      assert.deepEqual(JSON.parse(requestOptions.body),{content:REQUEST_NOTICE,allowed_mentions:{parse:[]}});
      return Response.json({code:50278,message:"unredacted test response",id:b},{status:403});
    }
  });
  const worker=makeRequestNoticeWorker({store,sendNotice:refusedTransport.sendNotice});
  assert.equal(await worker(),"unavailable","Discord 50278 is terminal for this notice");
  assert.equal(await worker(),"idle","The worker cannot retry the same denied DM");
  assert.deepEqual(dmStages,["membership","open_dm","send_dm"]);
  assert.deepEqual(dmDiagnostics,[{stage:"send_dm",outcome:"http_error",httpStatus:403,discordCode:50278}]);
  const noticeState=await query("select state from matchmaker_requests.notices where request_id=$1",[request.id]);
  assert.deepEqual(noticeState.rows,[{state:"unavailable"}]);
  assert.equal((await getIncoming()).status,"pending","Discord 50278 leaves the private inbox functional");
  console.log("Passed Discord 50278 terminal handling, redacted evidence and private inbox fallback");
  const accepted=await reply(b,press("rs:accept:"+request.id));
  assert.match(accepted.data.content,/^🎉 YOU'VE FOUND YOUR SQUAD!/);
  assert.match(accepted.data.content,/You've both agreed to game together\. Now let's get you into the lobby!/);
  for(const label of ["Connect on Discord","Exchange Gaming IDs","Meet in a Squad Room","Keep Looking","My Squad Is Ready"])
    button(accepted,label);
  const direct=await reply(b,press(button(accepted,"Exchange Gaming IDs")));
  assert.match(direct.data.content,/Activision ID/);
  assert.match(direct.data.content,/Each person decides whether to share/);
  const rooms=await reply(b,press(button(accepted,"Meet in a Squad Room")));
  assert.match(rooms.data.content,/Squad Room 1.*discord\.com\/channels/);
  assert.match(rooms.data.content,/Squad Room 2.*Gaming Lounge/);
  const contact=await reply(a,press("rs:discord:"+request.id));
  assert.doesNotMatch(contact.data.content,/<@/);
  for(const [actor,counterpart] of [[a,b],[b,a]]){
    const shortcut=await reply(actor,press("rs:discord:"+request.id),shortcutHandler);
    assert.ok(shortcut.data.content.includes("Open Discord profile: <@"+counterpart+">"));
    assert.ok(!shortcut.data.content.includes("<@"+actor+">"));
  }
  const outsiderProfile=await reply(outsider,press("rs:discord:"+request.id),shortcutHandler);
  assert.doesNotMatch(outsiderProfile.data.content,/<@/);
  assert.match(contact.data.content,/@bravo\\_tester/);
  assert.match((await reply(b,press(button(accepted,"Keep Looking")))).data.content,/listing stays active.*accepted squad connection is still available/);
  assert.match((await reply(b,press(button(accepted,"My Squad Is Ready")))).data.content,/listing is closed/);
  const keepAfterClose=(await reply(b,press(button(accepted,"Keep Looking")))).data.content;
  assert.match(keepAfterClose,/accepted squad connection is still available.*\/squad create/);
  assert.doesNotMatch(keepAfterClose,/listing stays active/);
  assert.ok(await store.connection(a,request.id));
  await query("delete from matchmaker_internal.squad_listings where request_reference=$1",[listingB]);
  assert.ok(await store.connection(b,request.id),"Accepted connection survives deletion of the listing");
  assert.ok((await store.browse(a,0))[0].own,"The other member’s listing was preserved");
  assert.equal(await store.connection(outsider,request.id),null);
  assert.equal(await store.connection(a,"11111111-1111-4111-8111-111111111111"),null);
  console.log("Passed signed private flow, consent, preset UI, inbox, DM fallback, all connection paths and independent listing close");

  // Make another listing with an earlier expiry than the selected duration.
  const newListing=await addListing(b);
  await query("update matchmaker_internal.squad_listings set expires_at=clock_timestamp()+interval '90 minutes' where request_reference=$1",[newListing]);
  let draft=await prep(newListing,36);
  assert.equal(await store.send(a,draft),"sent");
  let r=await getIncoming();
  assert.ok(new Date(r.expires_at).getTime()-Date.now()<91*60*1000);
  assert.equal(await otherStore.decide(b,r.id,"declined",names[b]),"declined");
  const declineStart=await reply(a,press("rs:start:"+newListing));
  assert.match(declineStart.data.content,/wait 24 hours from the decline/);
  assert.ok(components(declineStart).every(component=>component.type!==3));
  assert.equal(await store.send(a,await prep(newListing)),"decline_cooldown","Decline cooldown survives a fresh draft");
  await query("update matchmaker_requests.requests set resolved_at=clock_timestamp()-interval '25 hours' where id=$1",[r.id]);
  assert.equal(await store.send(a,await prep(newListing)),"sent");
  r=await getIncoming();
  await query("update matchmaker_requests.requests set created_at=clock_timestamp()-interval '3 hours',expires_at=clock_timestamp()-interval '1 hour' where id=$1",[r.id]);
  const overdue=await getIncoming(r.id);
  assert.equal(overdue.status,"expired");
  const expiryStart=await reply(a,press("rs:start:"+newListing));
  assert.match(expiryStart.data.content,/wait 12 hours from when your last request expired/);
  assert.ok(components(expiryStart).every(component=>component.type!==3));
  assert.equal(await store.send(a,await prep(newListing)),"expiry_cooldown","Expired requests set the 12h cooldown");
  assert.equal(await store.decide(b,r.id,"accepted",names[b]),"unavailable");
  await query("update matchmaker_requests.requests set resolved_at=clock_timestamp()-interval '13 hours' where id=$1",[r.id]);
  assert.equal(await store.send(a,await prep(newListing)),"sent");
  await resetPhaseTables();

  const listingBeforeRestrictions=await reply(a,cmd("list"));
  assert.equal(await store.setPreferences(b,true,null),true);
  const paused=await reply(a,press("rs:start:"+newListing));
  assert.match(paused.data.content,/That request is unavailable/);
  assert.deepEqual((await reply(a,cmd("list"))).data,listingBeforeRestrictions.data);
  assert.equal(await store.prepare(a,names[a],newListing,2,0),null);
  await store.setPreferences(b,false,true);
  assert.equal(await store.prepare(b,names[b],newListing,2,0),null);
  assert.equal(await store.prepare(outsider,names[outsider],newListing,2,0),null);
  assert.equal(await store.blockMember(b,a,true),true);
  const blocked=await reply(a,press("rs:start:"+newListing));
  assert.deepEqual(blocked.data,paused.data,"Blocking and pausing have the same private reply");
  assert.deepEqual((await reply(a,cmd("list"))).data,listingBeforeRestrictions.data);
  assert.equal(await store.prepare(a,names[a],newListing,2,0),null);
  assert.equal(await store.blockMember(a,b,false),true);
  assert.equal(await store.prepare(a,names[a],newListing,2,0),null,"Only the blocker can unblock");
  assert.equal(await store.blockMember(b,a,false),true);

  const candidates=await Promise.all([prep(newListing),prep(newListing)]);
  const results=await Promise.all([store.send(a,candidates[0]),otherStore.send(a,candidates[1])]);
  assert.deepEqual(results.sort(),["duplicate","sent"]);
  const latest=await getIncoming();
  const outcomes=await Promise.all([
    store.decide(a,latest.id,"withdrawn",names[a]),
    otherStore.decide(b,latest.id,"accepted",names[b])
  ]);
  assert.ok(outcomes.includes("unavailable"));
  assert.equal(outcomes.filter(x=>["withdrawn","accepted"].includes(x)).length,1);
  await resetPhaseTables();
  draft=await prep(newListing);
  const cancelRace=await Promise.all([store.cancel(a,draft),otherStore.send(a,draft)]);
  assert.ok(JSON.stringify(cancelRace)===JSON.stringify([true,"unavailable"])||
    JSON.stringify(cancelRace)===JSON.stringify([null,"sent"]));
  await resetPhaseTables();
  for(let i=0;i<5;i++){
    assert.equal(await store.send(a,await prep(newListing)),"sent");
    assert.equal(await store.decide(a,(await getIncoming()).id,"withdrawn",names[a]),"withdrawn");
  }
  assert.equal(await store.requestGate(a,newListing),"limit");
  assert.equal(await store.send(a,await prep(newListing)),"limit");
  await query("update matchmaker_requests.send_events set created_at=clock_timestamp()-interval '25 hours'");
  assert.equal(await store.send(a,await prep(newListing)),"sent");
  r=await getIncoming();
  const claimed=await store.claimNotice();
  await store.setPreferences(b,null,false);
  assert.equal(await store.canDeliver(claimed.id,b),false);
  assert.equal(await store.claimNotice(),null);
  await query("select matchmaker_internal.close_my_listing($1)",[b]);
  assert.equal((await getIncoming()).status,"expired");
  assert.equal(await store.decide(b,r.id,"accepted",names[b]),"unavailable");
  console.log("Passed expiration caps, cooldowns, quota, opt-out, blocks, pause, self/outsider denial and cross-session races");

  // Prove the scheduled maintenance cycle enforces each retention boundary.
  const timed=await query("select id from matchmaker_requests.requests where status='expired' limit 1");
  const expired=timed.rows[0].id;
  await query("update matchmaker_requests.requests set resolved_at=clock_timestamp()-interval '25 hours' where id=$1",[expired]);
  const declined=await query("select id from matchmaker_requests.requests where status='withdrawn' limit 1");
  await query("update matchmaker_requests.requests set resolved_at=clock_timestamp()-interval '25 hours' where id=$1",[declined.rows[0].id]);
  await query("update matchmaker_requests.requests set status='declined',resolved_at=clock_timestamp()-interval '25 hours' where id in (select id from matchmaker_requests.requests where status='withdrawn' and id<>$1 limit 1)",[declined.rows[0].id]);
  const recordIds=[];
  for(const hours of [71,73]){
    const saved=await query(
      "insert into matchmaker_requests.requests(sender,recipient,sender_username,recipient_username,listing_reference,game,platform,preset,status,created_at,expires_at,resolved_at) values($1,$2,$3,$4,$5,'COD','Xbox',0,'accepted',clock_timestamp()-interval '80 hours',clock_timestamp()-interval '78 hours',clock_timestamp()-$6::integer*interval '1 hour') returning id",
      [a,b,names[a],names[b],newListing,hours]);
    recordIds.push(saved.rows[0].id);
  }
  const maintenance=makeRequestMaintenance({store,membership:makeRequestMembership({store,guildId:guild,lookupMember:async()=>"unknown"}),deliverOne:worker});
  // Also exercise concurrent cleanup calls with the same disposable data set.
  await Promise.all([maintenance(),otherStore.cleanup()]);
  const remaining=(await query("select id,status from matchmaker_requests.requests")).rows;
  assert.ok(remaining.every(row=>row.id!==expired&&row.id!==declined.rows[0].id));
  assert.ok(remaining.every(row=>row.status!=="declined"));
  assert.ok(remaining.some(row=>row.id===recordIds[0]));
  assert.ok(remaining.every(row=>row.id!==recordIds[1]));
  assert.equal((await query("select count(*)::int as n from matchmaker_requests.notices where request_id=$1",[expired])).rows[0].n,0);
  const columns=(await query("select column_name from information_schema.columns where table_schema='matchmaker_requests'")).rows;
  assert.ok(columns.every(c=>!/gaming_id|gamer_tag|activision/i.test(c.column_name)));
  console.log("Passed scheduled cleanup, 24h outcomes, 72h accepted connections and no gaming-ID fields");

  await query("delete from matchmaker_internal.squad_listings where request_reference=$1",[newListing]);
  const raceListing=await addListing(b);
  await query("delete from matchmaker_requests.send_events where sender=$1",[a]);
  assert.equal(await store.send(a,await prep(raceListing)),"sent");
  const closingRace=await getIncoming();
  const [finalDecision,closedRow]=await Promise.all([
    otherStore.decide(b,closingRace.id,"accepted",names[b]),
    query("select matchmaker_internal.close_my_listing($1) as closed",[b])
  ]);
  assert.equal(closedRow.rows[0].closed,true);
  assert.ok(["accepted","unavailable"].includes(finalDecision));
  assert.equal((await getIncoming(closingRace.id)).status,finalDecision==="accepted"?"accepted":"expired");
  console.log("Passed listing close versus acceptance across database sessions");

  await store.setPreferences(b,false,true);
  await store.blockMember(a,b,true);
  assert.equal((await query("select count(*)::int as n from matchmaker_requests.blocks")).rows[0].n,1);
  const uncertain=makeRequestMembership({store,guildId:guild,lookupMember:async()=>{throw Error("transient");}});
  assert.equal((await uncertain.reconcile()).removed,0);
  assert.equal(await uncertain.onGatewayEvent({t:"GUILD_MEMBER_REMOVE",d:{guild_id:"100000000000000700",user:{id:b}}}),false);
  const trusted=makeRequestMembership({store,guildId:guild,lookupMember:async id=>id===b?"departed":"present"});
  assert.equal((await trusted.reconcile()).removed,1);
  assert.equal((await query("select count(*)::int as n from matchmaker_requests.blocks")).rows[0].n,0);
  assert.equal((await query("select count(*)::int as n from matchmaker_requests.preferences where member_id=$1",[b])).rows[0].n,0);
  assert.equal(await store.connection(a,recordIds[0]),null);
  assert.equal(await trusted.onGatewayEvent({t:"GUILD_MEMBER_REMOVE",d:{guild_id:guild,user:{id:a}}}),true);
  assert.equal((await store.browse(a,0)).length,0);
  const calls=[];
  let departed=false;
  const transport=makeRequestDiscordTransport({guildId:guild,enabled:true,botToken:"test.token.for.mock.only",fetchFn:async (url,request)=>{
    calls.push({url,body:request.body?JSON.parse(request.body):null});
    if(url.endsWith("/users/@me/channels"))return Response.json({id:"100000000000000030",type:1,recipients:[{id:b}]});
    if(url.endsWith("/messages"))return Response.json({id:"100000000000000031",channel_id:"100000000000000030"});
    return departed?Response.json({code:10007},{status:404}):Response.json({user:{id:b}});
  }});
  assert.equal(await transport.sendNotice(b,async()=>false),false);
  assert.ok(calls.every(call=>!call.url.endsWith("/messages")),"A late opt-out prevents sending");
  calls.length=0;
  assert.equal(await transport.sendNotice(b,async()=>true),true);
  assert.deepEqual(calls[2].body,{content:REQUEST_NOTICE,allowed_mentions:{parse:[]}});
  departed=true;
  assert.equal(await transport.lookupMember(b),"departed");
  const invalid=makeRequestDiscordTransport({guildId:guild,enabled:true,botToken:"test.token.for.mock.only",
    fetchFn:async()=>Response.json({code:10004},{status:404})});
  assert.equal(await invalid.lookupMember(b),"unknown");
  assert.equal(await invalid.sendNotice(b,async()=>true),false);
  const diagnostic=[];
  let failedAt="";
  let sends=0;
  const tracingTransport=makeRequestDiscordTransport({
    guildId:guild,enabled:true,botToken:"test.token.for.mock.only",onDiagnostic:event=>diagnostic.push(event),
    async fetchFn(url){
      if(url.endsWith("/users/@me/channels")){
        if(failedAt==="open_dm")return Response.json({code:50007,message:"sensitive raw response",id:b},{status:403});
        if(failedAt==="recipient")return Response.json({id:"100000000000000030",type:1,recipients:[]});
        return Response.json({id:"100000000000000030",type:1,recipients:[{id:b}]});
      }
      if(url.endsWith("/messages")){
        sends++;
        if(failedAt==="send_dm")return Response.json({code:50007,message:"sensitive raw response",id:b},{status:403});
        if(failedAt==="timeout")throw new DOMException("Sensitive network details","TimeoutError");
        return Response.json({id:"100000000000000031",channel_id:"100000000000000030"});
      }
      if(failedAt==="membership")return Response.json({code:10007,message:"sensitive raw response",id:b},{status:404});
      return Response.json({user:{id:b}});
    }
  });
  for(const [which,event] of [
    ["membership",{stage:"membership",outcome:"http_error",httpStatus:404,discordCode:10007}],
    ["open_dm",{stage:"open_dm",outcome:"http_error",httpStatus:403,discordCode:50007}],
    ["recipient",{stage:"open_dm",outcome:"recipient_confirmation_failed",httpStatus:200}],
    ["send_dm",{stage:"send_dm",outcome:"http_error",httpStatus:403,discordCode:50007}],
    ["timeout",{stage:"send_dm",outcome:"timeout"}],
    ["",{stage:"send_dm",outcome:"accepted",httpStatus:200}]
  ]){
    failedAt=which;
    assert.equal(await tracingTransport.sendNotice(b,async()=>true),which==="");
    assert.deepEqual(diagnostic.splice(0),[event]);
  }
  assert.equal(sends,3);
  assert.equal(await tracingTransport.sendNotice(b,async()=>false),false);
  assert.deepEqual(diagnostic.splice(0),[{stage:"consent_before_send",outcome:"ineligible"}]);
  assert.equal(sends,3,"A late opt-out cannot reach Discord's send endpoint");
  const consentWorker=makeRequestNoticeWorker({
    store:{
      claimNotice:async()=>({id:"00000000-0000-4000-8000-000000000001",member_id:b}),
      canDeliver:async()=>false,finishNotice:async(_,sent)=>assert.equal(sent,false)
    },
    sendNotice:async()=>assert.fail("An ineligible notice must not open a DM"),
    onDiagnostic:event=>diagnostic.push(event)
  });
  assert.equal(await consentWorker(),"unavailable");
  assert.deepEqual(diagnostic,[{stage:"consent_before_dm",outcome:"ineligible"}]);
  console.log("Passed private no-ping profile responses, trusted departure, consent and redacted DM diagnostics");

  // Simulate a worker stopping after a committed claim. A fresh connection
  // and worker must continue maintenance without replaying that notice.
  await resetPhaseTables();
  await query("delete from matchmaker_internal.squad_listings where request_reference=$1",[raceListing]);
  const restartListing=await addListing(b);
  await store.setPreferences(b,false,true);
  assert.equal(await store.send(a,await prep(restartListing)),"sent");
  const pending=(await getIncoming()).id;
  const interrupted=await store.claimNotice();
  assert.ok(interrupted);
  assert.equal(await store.canDeliver(interrupted.id,b),true);
  const restartOverdue=await query(`insert into matchmaker_requests.requests
    (sender,recipient,sender_username,listing_reference,game,platform,preset,status,created_at,expires_at,resolved_at)
    values($1,$2,$3,$4,'COD','Xbox',0,'declined',clock_timestamp()-interval '30 hours',
      clock_timestamp()-interval '28 hours',clock_timestamp()-interval '25 hours') returning id`,
    [a,b,names[a],restartListing]);

  const resumedClient=new pg.Client(options);
  try{
    await resumedClient.connect();
    await resumedClient.query("SET ROLE service_role");
    const resumedQuery=(sql,params)=>resumedClient.query(sql,params);
    const resumedStore=makeRequestStore({query:resumedQuery,allowedTesterIds:audience});
    const resumedHandler=makeMatchmakerServer({query:resumedQuery,publicKeyHex,guildId:guild,enabled:true,
      allowedTesterIds:audience,requestsEnabled:true});
    const pausedHandler=makeMatchmakerServer({query:resumedQuery,publicKeyHex,guildId:guild,enabled:false,
      allowedTesterIds:audience});
    assert.match((await reply(b,cmd("requests"),resumedHandler)).data.content,/CALL OF DUTY/i);
    assert.match((await reply(outsider,cmd("requests"),resumedHandler)).data.content,/authorized testers/);
    assert.match((await reply(b,{...cmd("requests"),guild_id:"100000000000000700"},resumedHandler)).data.content,/Lioness Den members only/);
    const pausedReply=await reply(b,cmd("requests"),pausedHandler);
    assert.match(pausedReply.data.content,/in development/);
    assert.equal(components(pausedReply).length,0);

    let memberResponse={status:429,code:0};
    const rest=makeRequestDiscordTransport({guildId:guild,enabled:true,botToken:"synthetic.rehearsal.token",
      async fetchFn(url,{method}){
        assert.equal(method,"GET");
        const member=url.slice(url.lastIndexOf("/")+1);
        return member===b?Response.json({code:memberResponse.code},{status:memberResponse.status}):
          Response.json({user:{id:member}});
      }});
    const membership=makeRequestMembership({store:resumedStore,guildId:guild,lookupMember:rest.lookupMember});
    const deliverOne=makeRequestNoticeWorker({store:resumedStore,
      sendNotice:async()=>assert.fail("The fresh worker must never replay the committed claim")});
    const resumedMaintenance=makeRequestMaintenance({store:resumedStore,membership,deliverOne});
    const first=await resumedMaintenance();
    assert.equal(first.members.removed,0);
    assert.equal(first.notifications,"idle");
    assert.equal((await resumedStore.inbox(b,"in",0))[0].id,pending);
    assert.equal((await resumedQuery("select 1 from matchmaker_requests.requests where id=$1",[restartOverdue.rows[0].id])).rowCount,0);

    // During rollback, stop ingress, drain delivery, and retire pending notices.
    // Retention and REST departure checks stay active with delivery disabled.
    const retired=await resumedQuery("update matchmaker_requests.notices set state='unavailable' where state in ('queued','claimed')");
    assert.equal(retired.rowCount,1);
    assert.equal(await resumedStore.canDeliver(interrupted.id,b),false);
    assert.equal(await deliverOne(),"idle");
    const cleanupOnly=makeRequestMaintenance({store:resumedStore,membership,deliverOne:async()=>"idle"});
    memberResponse={status:404,code:10007};
    assert.equal((await cleanupOnly()).members.removed,1);
    assert.equal((await resumedStore.inbox(b,"in",0)).length,0);
    assert.equal((await resumedQuery("select 1 from matchmaker_requests.preferences where member_id=$1",[b])).rowCount,0);
    assert.equal((await resumedQuery("select 1 from matchmaker_requests.notices where id=$1",[interrupted.id])).rowCount,0);
    assert.ok((await resumedStore.browse(a,0)).every(row=>row.request_reference!==restartListing));
    assert.equal((await cleanupOnly()).members.removed,0);
    console.log("Passed private ingress rollback, fresh-worker retention, no DM replay and missed departure reconciliation");
  }finally{
    await resumedClient.end();
  }
}finally{
  await Promise.all(clients.map(c=>c.end()));
}
