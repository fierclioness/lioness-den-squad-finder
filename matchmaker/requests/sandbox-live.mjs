import {generateKeyPairSync,sign} from "node:crypto";
import {once} from "node:events";
import {setTimeout as delay} from "node:timers/promises";
import pg from "pg";
import {ChannelType,Client,Events,GatewayIntentBits,MessageFlags,PermissionFlagsBits,Routes} from "discord.js";
import {makeMatchmakerServer} from "../server-composition.mjs";
import {squadRequestCommand} from "../discord-command-manifest.mjs";
import {makeRequestStore} from "./store.mjs";
import {makeRequestMembership,makeRequestNoticeWorker} from "./maintenance.mjs";
import {makeRequestDiscordTransport} from "./discord.mjs";
import {allowedSyntheticListing,assertSandboxApplication,requireSandboxGuild,SANDBOX_ROOMS,SANDBOX_TEXT,verifySandboxGuild} from "./sandbox.mjs";

const token=process.env.PHASE3_BOT_TOKEN;
if(!token){
  console.error("Setup pending: add PHASE3_BOT_TOKEN for the separate private test app to GitHub Actions secrets.");
  process.exit(1);
}
if(process.env.GITHUB_ACTIONS!=="true"||process.env.PGDATABASE!=="matchmaker_test"||
   process.env.PGHOST!=="localhost")throw Error("The live runner requires its disposable GitHub Actions database");

const admin=new pg.Client();
const pool=new pg.Pool({max:4});
const client=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers],
  allowedMentions:{parse:[]}});
const abort=new AbortController();
const singleDm=process.env.PHASE3_SINGLE_DM==="true";
const liveWindowMinutes=singleDm?20:60;
let phase="disposable database guard";
let complete=false;
let dmAttempted=false;
process.once("SIGTERM",()=>abort.abort());
const observed={
  privateReplies:0,dmSent:0,dmUnavailable:0,accepted:0,declined:0,outgoingSaved:0,
  dmDiagnostics:0,duplicateStoppedEarly:0,declineStoppedEarly:0,keepLooking:0,
  profileViews:0,listingClosed:0,removedMember:false,scheduledCleanup:false
};

async function scheduledCleanupProbe(query){
  const seeded=await query(`insert into matchmaker_requests.requests
   (sender,recipient,sender_username,recipient_username,listing_reference,game,platform,preset,status,created_at,expires_at,resolved_at)
   values ('100000000000000401','100000000000000402','sample_sender',null,gen_random_uuid(),'COD TEST','Xbox',0,
     'declined',clock_timestamp()-interval '28 hours',clock_timestamp()-interval '26 hours',clock_timestamp()-interval '25 hours'),
   ('100000000000000401','100000000000000402','sample_sender','sample_recipient',gen_random_uuid(),'COD TEST','Xbox',0,
     'accepted',clock_timestamp()-interval '80 hours',clock_timestamp()-interval '78 hours',clock_timestamp()-interval '73 hours'),
   ('100000000000000401','100000000000000402','sample_sender','sample_recipient',gen_random_uuid(),'COD TEST','Xbox',0,
     'accepted',clock_timestamp()-interval '3 hours',clock_timestamp()-interval '1 hour',clock_timestamp()-interval '1 hour')
   returning id`);
  return seeded.rows.map(row=>row.id);
}

try{
  await admin.connect();
  const db=await admin.query("select current_database() as database,to_regnamespace('matchmaker_requests') is not null as schema");
  if(db.rows[0]?.database!=="matchmaker_test"||db.rows[0]?.schema!==true)
    throw Error("The isolated database is not initialized");
  await admin.end();

  phase="private app preflight";
  const response=await fetch("https://discord.com/api/v10/applications/@me",{
    headers:{authorization:"Bot "+token},redirect:"error",signal:AbortSignal.timeout(10000)
  });
  if(!response.ok)throw Error("The isolated test bot token did not authenticate");
  const app=await response.json();
  assertSandboxApplication(app);

  phase="Gateway connection and Server Members Intent";
  const ready=once(client,Events.ClientReady,{signal:AbortSignal.timeout(35000)});
  await Promise.all([ready,client.login(token)]);
  if(client.application?.id!==app.id||client.user?.id!==app.id)
    throw Error("Gateway application identity did not match the preflight");

  phase="isolated Discord server verification";
  const guilds=[...client.guilds.cache.values()];
  let guild;
  try{
    guild=requireSandboxGuild(guilds);
  }catch(error){
    console.error(error.message);
    throw error;
  }
  if(!guild.available)throw Error("The sandbox guild is unavailable");
  phase="Discord member retrieval";
  const members=await guild.members.fetch({time:15000});
  phase="exact two-account roster";
  const memberUsers=[...members.values()].map(member=>member.user);
  const approvedIds=process.env.PHASE3_TEST_ACCOUNT_IDS?.split(",");
  let accounts;
  try{
    accounts=verifySandboxGuild({
      guilds,members:memberUsers,appId:app.id,appOwnerId:app.owner.id,approvedIds
    });
  }catch(error){
    console.error(error.message);
    throw error;
  }

  phase="test channel and room permissions";
  const channels=await guild.channels.fetch();
  const text=[...channels.values()].filter(c=>c?.type===ChannelType.GuildText&&c.name===SANDBOX_TEXT);
  const testers=[members.get(accounts.ownerId),members.get(accounts.testerId)];
  function everyoneCan(channel,...perms){
    return testers.every(member=>member&&channel.permissionsFor(member)?.has(perms)===true);
  }
  if(text.length!==1||!everyoneCan(text[0],PermissionFlagsBits.ViewChannel,PermissionFlagsBits.UseApplicationCommands))
    throw Error("Both testers need access to the phase3-checks text channel");
  const requestRoomLinks={};
  for(const name of SANDBOX_ROOMS){
    const options=[...channels.values()].filter(c=>c?.type===ChannelType.GuildVoice&&c.name===name);
    if(options.length!==1||!everyoneCan(options[0],PermissionFlagsBits.ViewChannel,PermissionFlagsBits.Connect))
      throw Error("Each of the three test voice rooms must be available to both testers");
    requestRoomLinks[name]="https://discord.com/channels/"+accounts.guildId+"/"+options[0].id;
  }

  phase="guild-scoped command registration";
  const finish={name:"phase3-finish",description:"Finish this private test session (FiercLioness only)",type:1};
  const registered=await client.rest.put(Routes.applicationGuildCommands(app.id,accounts.guildId),{body:[squadRequestCommand,finish]});
  if(!Array.isArray(registered)||registered.length!==2||
     registered.some(c=>c.guild_id!==accounts.guildId||c.application_id!==app.id)||
     !registered.some(c=>c.name==="squad")||!registered.some(c=>c.name===finish.name))
    throw Error("Guild command registration receipt did not match");
  console.log("PASS: private test app, isolated guild, exact two human testers, guild-only registration and three voice-room permissions.");

  const query=async(sql,params)=>{
    const db=await pool.connect();
    try{
      await db.query("SET ROLE service_role");
      return await db.query(sql,params);
    }finally{db.release();}
  };
  const store=makeRequestStore({query,allowedTesterIds:accounts.accountIds});
  phase="prepare the synthetic sandbox listings";
  const fixtures=[
    [accounts.ownerId,"Call of Duty (TEST)","Friday evening (TEST)"],
    [accounts.testerId,"Sea of Thieves (TEST)","Saturday morning (TEST)"]
  ];
  for(const [memberId,game,availability] of fixtures){
    const preview=await query(
      "select matchmaker_internal.prepare_preview($1,$2,'Xbox','Casual','Optional','ET',$3) as token",
      [memberId,game,availability]
    );
    const listing=await query("select matchmaker_internal.confirm_preview($1,$2) as id",[memberId,preview.rows[0].token]);
    if(!listing.rows[0]?.id)throw Error("The synthetic sandbox listing was not created");
  }
  const [firstListing]=await store.browse(accounts.testerId,0);
  const ownerListing=firstListing?.own?(await store.browse(accounts.testerId,1))[0]:firstListing;
  if(ownerListing?.own!==false||await store.requestGate(accounts.testerId,ownerListing.request_reference)!=="ready")
    throw Error("The synthetic request scenario is not ready");
  console.log("PASS: two synthetic private listings and the initial request scenario are ready.");
  const onDiagnostic=event=>{
    observed.dmDiagnostics++;
    console.log("Sandbox DM diagnostic "+JSON.stringify(event));
  };
  const transport=makeRequestDiscordTransport({botToken:token,guildId:accounts.guildId,fetchFn:fetch,enabled:true,onDiagnostic});
  const member=makeRequestMembership({store,guildId:accounts.guildId,lookupMember:transport.lookupMember});
  const notify=makeRequestNoticeWorker({store,sendNotice:transport.sendNotice,onDiagnostic});
  const keys=generateKeyPairSync("ed25519");
  const publicKeyHex=keys.publicKey.export({format:"der",type:"spki"}).subarray(-32).toString("hex");
  const handler=makeMatchmakerServer({publicKeyHex,query,guildId:accounts.guildId,enabled:true,requestsEnabled:true,
    allowedTesterIds:accounts.accountIds,requestRoomLinks,requestProfileShortcutEnabled:true});
  const [oldOutcome,oldConnection,recentConnection]=await scheduledCleanupProbe(query);
  let cleanupPending=true;
  let cycles=0;
  let invalidRoster=false;

  client.on(Events.GuildMemberAdd,incoming=>{
    if(incoming.guild.id===accounts.guildId&&!accounts.accountIds.has(incoming.user.id)){
      invalidRoster=true;
      console.log("STOP: an additional account joined the test server.");
      abort.abort();
    }
  });
  client.on(Events.GuildMemberRemove,async departing=>{
    if(invalidRoster||departing.guild.id!==accounts.guildId||!accounts.accountIds.has(departing.id))return;
    try{
      await member.onGatewayEvent({t:"GUILD_MEMBER_REMOVE",d:{guild_id:accounts.guildId,user:{id:departing.id}}});
      const check=await query(`select not exists(select from matchmaker_requests.requests where $1 in(sender,recipient))
       and not exists(select from matchmaker_requests.preferences where member_id=$1)
       and not exists(select from matchmaker_requests.blocks where $1 in(blocker,blocked)) as removed`,[departing.id]);
      observed.removedMember=check.rows[0]?.removed===true;
      console.log(observed.removedMember?"PASS: real Discord departure removed private request and preference data.":"FAIL: incomplete departure cleanup.");
    }catch{console.log("FAIL: Discord departure cleanup failed.");}
  });

  client.on(Events.InteractionCreate,async interaction=>{
    if(invalidRoster||abort.signal.aborted||interaction.guildId!==accounts.guildId||
       interaction.applicationId!==app.id||interaction.channelId!==text[0].id||interaction.user.bot||
       !accounts.accountIds.has(interaction.user.id))return;
    let step="classify";
    try{
      if(interaction.isChatInputCommand()&&interaction.commandName===finish.name){
        if(interaction.user.id!==accounts.ownerId)return;
        await interaction.reply({content:"Phase 3 session closed. The test database will be discarded.",flags:MessageFlags.Ephemeral});
        complete=true;
        abort.abort();
        return;
      }
      let type,data;
      if(interaction.isChatInputCommand()&&interaction.commandName==="squad"){
        data={name:"squad",options:interaction.options.data};
        if(!allowedSyntheticListing(data.options)){
          await interaction.reply({content:"For this test, use Call of Duty (TEST) or Sea of Thieves (TEST), and Friday evening (TEST) or Saturday morning (TEST).",flags:MessageFlags.Ephemeral});
          return;
        }
        type=2;
      }else if(interaction.isButton()||interaction.isStringSelectMenu()){
        type=3;
        data={custom_id:interaction.customId,component_type:interaction.isButton()?2:3,
          ...(interaction.isStringSelectMenu()?{values:interaction.values}:{})};
      }else return;
      if(singleDm){
        const actor=interaction.user.id;
        const [,action,reference]=(data.custom_id??"").split(":");
        const [command]=data.options??[];
        const readCommand=type===2&&["list","requests"].includes(command?.name)&&!command.options?.length;
        const readButton=type===3&&["inbox","sent","listing","previous","next","settings"].includes(action);
        const consentButton=type===3&&actor===accounts.ownerId&&["dmOn","dmOff"].includes(action);
        const requestStep=type===3&&actor===accounts.testerId&&!dmAttempted&&
          (["send","cancel"].includes(action)||(reference===ownerListing.request_reference&&
           ["start","duration","preset"].includes(action)));
        if(!readCommand&&!readButton&&!consentButton&&!requestStep){
          await interaction.reply({content:"This session is for one test notification. Use /squad list or /squad requests.",flags:MessageFlags.Ephemeral});
          return;
        }
      }
      const kind=type===2?"slash command":data.custom_id.startsWith("rs:start:")?"request-start button":
        interaction.isButton()?"button":"select menu";
      console.log("Sandbox interaction received: "+kind);
      step="acknowledge";
      await interaction.deferReply({flags:MessageFlags.Ephemeral});
      console.log("Sandbox interaction acknowledged: "+kind);
      step="dispatch";
      // This in-process envelope authenticates the already-trusted Gateway payload
      // to the same isolated verifier used by the web adapter. It is never sent.
      const timestamp=String(Math.floor(Date.now()/1000));
      const body=Buffer.from(JSON.stringify({id:interaction.id,type,data,guild_id:accounts.guildId,
        member:{user:{id:interaction.user.id,username:interaction.user.username}}}));
      const signature=sign(null,Buffer.concat([Buffer.from(timestamp),body]),keys.privateKey).toString("hex");
      const outcome=await handler(new Request("https://example.invalid/phase3",{method:"POST",body,
        headers:{"x-signature-ed25519":signature,"x-signature-timestamp":timestamp}}));
      if(!outcome.ok){
        console.log("Sandbox dispatch declined with HTTP "+outcome.status+".");
        throw Error("The application rejected the signed interaction.");
      }
      const reply=await outcome.json();
      if(reply.type!==4||reply.data?.flags!==64)throw Error("Expected an ephemeral response.");
      step="reply";
      await interaction.editReply({content:reply.data.content,components:reply.data.components??[],
        allowedMentions:{parse:[]}});
      console.log("Sandbox interaction replied: "+kind);
      observed.privateReplies++;
      if(reply.data.content.includes("Your request is in their inbox"))observed.outgoingSaved++;
      if(reply.data.content.includes("Request declined"))observed.declined++;
      if(type===3&&data.custom_id.startsWith("rs:start:")){
        if(reply.data.content.includes("already have a pending request"))observed.duplicateStoppedEarly++;
        if(reply.data.content.includes("Please wait 24 hours"))observed.declineStoppedEarly++;
      }
      if(type===3&&data.custom_id.startsWith("rs:accept:")&&reply.data.content.includes("YOU'VE FOUND YOUR SQUAD!"))observed.accepted++;
      if(type===3&&data.custom_id.startsWith("rs:keep:")&&reply.data.content.includes("Your listing stays active"))observed.keepLooking++;
      if(type===3&&data.custom_id.startsWith("rs:close:")&&reply.data.content.includes("Your accepted connection is still available"))observed.listingClosed++;
      if(type===3&&data.custom_id.startsWith("rs:discord:")&&reply.data.content.includes("Open Discord profile: <@"))observed.profileViews++;
    }catch{
      console.log("FAIL: sandbox interaction could not complete during "+step+".");
      if(interaction.deferred){
        try{
          await interaction.editReply({content:"That test action didn’t go through. Open /squad list or /squad requests and try again.",components:[]});
        }catch{console.log("FAIL: the sandbox fallback reply could not be returned.");}
      }
    }
  });

  phase="live session";
  console.log(singleDm
    ?"READY: single-notification test in #phase3-checks. Synthetic listings only."
    :"READY: run the combined Discord checks in #phase3-checks. Synthetic listings only.");
  const deadline=Date.now()+liveWindowMinutes*60_000;
  console.log("Sandbox session ends at "+new Date(deadline).toISOString()+".");
  while(!abort.signal.aborted&&Date.now()<deadline){
    try{await delay(5000,undefined,{signal:abort.signal});}catch{break;}
    if(invalidRoster||abort.signal.aborted)break;
    await store.cleanup();
    if(cleanupPending){
      const rows=await query("select id from matchmaker_requests.requests where id=any($1::uuid[])",[[oldOutcome,oldConnection,recentConnection]]);
      if(rows.rows.length!==1||rows.rows[0].id!==recentConnection)throw Error("Scheduled retention probe failed");
      observed.scheduledCleanup=true;
      cleanupPending=false;
      console.log("PASS: scheduled cleanup removed old synthetic outcomes and preserved an in-window connection.");
    }
    if(++cycles%12===0)await member.reconcile();
    if(singleDm&&dmAttempted)continue;
    const sent=await notify();
    if(sent==="sent")observed.dmSent++;
    if(sent==="unavailable")observed.dmUnavailable++;
    if(singleDm&&(sent==="sent"||sent==="unavailable")){
      dmAttempted=true;
      console.log("SINGLE DM: attempt complete. Verify private inbox and use /phase3-finish.");
    }
  }
  if(!complete&&!abort.signal.aborted)console.log("The isolated Discord test window expired.");
  console.log("Isolated session evidence "+JSON.stringify(observed));
  if(!observed.dmSent)console.log("DM delivery remains unverified. Review the diagnostic stage and outcome.");
  const dmAttempts=observed.dmSent+observed.dmUnavailable;
  if(singleDm){
    if(!complete||invalidRoster||observed.outgoingSaved!==1||dmAttempts!==1||
       observed.dmDiagnostics!==1||!observed.scheduledCleanup)process.exitCode=1;
  }else if(!complete||invalidRoster||!observed.privateReplies||dmAttempts<1||observed.dmDiagnostics!==dmAttempts||
     !observed.accepted||!observed.declined||observed.outgoingSaved<2||!observed.duplicateStoppedEarly||
     !observed.declineStoppedEarly||!observed.keepLooking||!observed.listingClosed||observed.profileViews<2||
     !observed.scheduledCleanup)process.exitCode=1;
} catch {
  console.error("Phase 3 stopped during "+phase+". See the setup checklist for that step.");
  process.exitCode=1;
} finally {
  client.destroy();
  await Promise.allSettled([pool.end(),admin.end()]);
}
