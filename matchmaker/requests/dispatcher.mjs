import {escapeDiscordDisplay, formatGamingPreferences} from "../matchmaker-core.mjs";
import {decodeRequestId,DURATIONS,PRESETS,USERNAME,UUID} from "./components.mjs";

const unavailable = "That request is unavailable. Open /squad requests or /squad list to refresh. 💕";
const requestNotices=Object.freeze({
  duplicate:"You already have a pending request for this squadmate. Check **Outgoing** in /squad requests. 💕",
  decline_cooldown:"Please wait 24 hours from the decline before sending this squadmate another request. You can check **Outgoing** in /squad requests. 💕",
  expiry_cooldown:"Please wait 12 hours from when your last request expired before sending this squadmate another request. Check **Outgoing** in /squad requests. 💕",
  limit:"You’ve reached five outgoing requests in 24 hours. Try again later. 💕"
});
const home = ["rs:inbox:0","rs:sent:0","rs:settings","rs:listing:0"];
const discordId = /^[0-9]{15,22}$/;
const id=(action,reference)=>"rs:"+action+":"+reference;
const timeStamp=value=>{
  const seconds=Math.floor(new Date(value).getTime()/1000);
  if (!Number.isSafeInteger(seconds)) throw Error("Invalid request deadline");
  return "<t:"+seconds+":f>";
};
const statusNames={pending:"🟡 Pending",accepted:"🟢 Accepted",declined:"Declined",withdrawn:"Withdrawn",expired:"Expired"};
const platformHelp={
  Xbox:"Find your Xbox gamertag on your Xbox profile.",
  PlayStation:"Open your PlayStation profile to find your Online ID.",
  PC:"Check the friends menu in your game or launcher for your player name.",
  Switch:"Open your Switch profile and look for your friend code.",
  "Cross-play":"Look in the game’s social settings for your cross-play player ID.",
  Other:"Use your game’s friends menu to find your player name."
};

function pages(index,total,destination) {
  const controls=[];
  if(index>0)controls.push("rs:previous:"+(index-1)+":"+destination);
  if(index+1<total && index<9999)controls.push("rs:next:"+(index+1)+":"+destination);
  return controls.length?[controls]:[];
}

export function makeRequestDispatcher({store,listingStore,roomLinks={},profileShortcutEnabled=false}) {
  const roomNames=["Squad Room 1","Squad Room 2","Gaming Lounge"];
  const rooms=roomNames.map(name=>{
    const url=roomLinks[name];
    return typeof url==="string" && /^https:\/\/discord\.com\/channels\/[0-9]{15,22}\/[0-9]{15,22}$/.test(url)
      ? "["+name+"]("+url+")" : name;
  }).join(" · ");
  const reply=(content,requestComponents=[])=>({content,requestComponents});
  const denied=(reason)=>reply(Object.hasOwn(requestNotices,reason)?requestNotices[reason]:unavailable,[home]);
  async function browse(actor,index) {
    const [row]=await store.browse(actor,index);
    if(!row)return reply(index===0
      ?"No gaming listings are available right now. Check back later or create your own using /squad create. 💕"
      :"That page changed. Open the listings again. 💕",[home]);
    if(!UUID.test(row.request_reference))throw Error("Invalid listing reference");
    return reply([
      "👑 THE LIONESS DEN | FIND YOUR SQUAD",
      "**"+row.total+" active "+(row.total===1?"listing":"listings")+"** · Showing "+(index+1),
      formatGamingPreferences(row),
      row.own?"This is your listing. 💕":"Found someone to game with? Send a request. 🎮"
    ].join("\n\n"),[
      ...(!row.own?[[id("start",row.request_reference)]]:[]),
      ...pages(index,row.total,"list"),home
    ]);
  }
  async function inbox(actor,direction,index) {
    const [row]=await store.inbox(actor,direction,index);
    const title="👑 MY SQUAD REQUESTS | "+(direction==="out"?"OUTGOING":"INCOMING");
    if(!row)return reply(title+"\n\n"+(index===0?"There’s nothing here yet. 💕":"That page changed. Try opening the inbox again. 💕"),[home]);
    if(!UUID.test(row.id) || !Object.hasOwn(statusNames,row.status) || !Object.hasOwn(PRESETS,row.preset))
      throw Error("Invalid private request");
    const lines=[title,"**"+statusNames[row.status]+"** · "+(index+1)+" of "+row.total,
      "🎮 "+escapeDiscordDisplay(row.game)+" · "+escapeDiscordDisplay(row.platform)];
    if(!row.outgoing && USERNAME.test(row.sender_username??""))
      lines.push("From: @"+escapeDiscordDisplay(row.sender_username));
    if(row.status==="pending"){
      lines.push("Expires "+timeStamp(row.expires_at));
      if(!row.outgoing)lines.push("If you accept, the sender can see your Discord username in their connection options. Your gaming IDs stay private.");
    }
    if(row.preset)lines.push("💬 "+PRESETS[row.preset]);
    const actions=row.status==="pending"
      ? row.outgoing?["withdraw","block"]:["accept","decline","block"]
      : row.status==="accepted"?["connect","block"]:[];
    return reply(lines.join("\n\n"),[
      ...(actions.length?[actions.map(action=>id(action,row.id))]:[]),
      ...pages(index,row.total,direction),home
    ]);
  }
  async function settings(actor) {
    const p=await store.preferences(actor);
    return reply([
      "👑 SQUAD REQUEST SETTINGS",
      "Incoming requests: **"+(p.incoming_paused?"Paused":"Allowed")+"**",
      "Discord DM notifications: **"+(p.dm_opt_in?"On":"Off")+"**",
      "DM alerts are optional. To get them, turn them on here and allow DMs in this server’s Discord privacy settings. You can turn alerts off anytime and use your private inbox in /squad requests.",
      "To manage a block, choose a member in /squad requests with the block or unblock option. 💕"
    ].join("\n\n"),[["rs:"+(p.incoming_paused?"resume":"pause"),"rs:"+(p.dm_opt_in?"dmOff":"dmOn")],home]);
  }
  async function connection({memberId,guildId},action,reference) {
    const row=await store.connection(memberId,reference);
    if(!row)return denied();
    const title=action==="justAccepted"?"🎉 YOU'VE FOUND YOUR SQUAD!":"👑 YOUR SQUAD CONNECTION";
    let instructions=action==="justAccepted"
      ?"You've both agreed to game together. Now let's get you into the lobby!"
      :"Pick what works for both of you. You can keep looking or close your own listing. 💕";
    if(action==="discord"){
      const username=row.outgoing?row.recipient_username:row.sender_username;
      if(!USERNAME.test(username??""))return denied();
      instructions="💬 Your squadmate’s Discord username is @"+escapeDiscordDisplay(username)+
       ". Open their Discord profile and message them when you’re ready to plan your game.";
      if(profileShortcutEnabled===true&&typeof row.counterpart_id==="string"&&discordId.test(row.counterpart_id))
        instructions+="\n\nOpen Discord profile: <@"+row.counterpart_id+">";
    }
    if(action==="ids"){
      const cod=/\b(?:cod|call of duty)\b/i.test(row.game);
      instructions="🎮 "+(cod
        ?"For Call of Duty, open Social → Add Friends and use your Activision ID, including the numbers if shown."
        : (platformHelp[row.platform]??platformHelp.Other))+
       "\n\nIf you choose to share, review your ID and send it directly to your squadmate in Discord or in-game. Use Connect on Discord to find their username. Each person decides whether to share. To remove a Discord message you sent, delete it in that conversation. 💕";
    }
    if(action==="rooms")
      instructions="🎧 Agree on a time and meet in an existing voice room: "+rooms+
       ". If a room is unavailable to either of you, pick another connection option.";
    if(action==="keep"){
      const listing=await listingStore.mine({guildId,memberId});
      instructions=listing
        ?"🎮 You chose to keep looking. Your listing stays active, and your accepted squad connection is still available. 💕"
        :"Your accepted squad connection is still available. Use /squad create if you’d like to start looking again. 💕";
    }
    if(action==="close"){
      const closed=await listingStore.close({guildId,memberId});
      instructions=closed
        ?"✅ Your listing is closed. Your accepted connection is still available. 💕"
        :"You don’t have an active listing to close. Your accepted connection is still available. 💕";
    }
    return reply(title+"\n\n"+instructions,[
      ["discord","ids","rooms"].map(x=>id(x,reference)),
      ["keep","close"].map(x=>id(x,reference)),home
    ]);
  }
  return async input=>{
    const {memberId:actor,data}=input;
    if(input.type===2){
      const sub=data?.options?.[0];
      if(sub?.name==="list")return browse(actor,0);
      if(sub?.name!=="requests")return null;
      const options=sub.options??[];
      if(!options.length)return inbox(actor,"in",0);
      if(options.length!==1 || !["block","unblock"].includes(options[0].name) ||
          !discordId.test(options[0].value??"") || typeof options[0].value!=="string")return denied();
      const on=options[0].name==="block";
      if(!await store.blockMember(actor,options[0].value,on))return denied();
      return reply(on?"Requests from this member are blocked. 💕":"This member is unblocked. 💕",[home]);
    }
    const parsed=decodeRequestId(data?.custom_id);
    if(!parsed)return typeof data?.custom_id==="string" && data.custom_id.startsWith("rs:")?denied():null;
    const {action,reference,arg}=parsed;
    const isSelect=action==="duration"||action==="preset";
    if(data.component_type!==(isSelect?3:2))return denied();
    if(isSelect && (!Array.isArray(data.values)||data.values.length!==1||
       typeof data.values[0]!=="string"))return denied();
    if(action==="listing" || (["next","previous"].includes(action)&&arg==="list"))
      return browse(actor,Number(reference));
    if(action==="inbox"||action==="sent"||["next","previous"].includes(action))
      return inbox(actor,action==="sent"||arg==="out"?"out":"in",Number(reference));
    if(action==="settings")return settings(actor);
    if(["pause","resume","dmOn","dmOff"].includes(action)){
      const pause=action==="pause"?true:action==="resume"?false:null;
      const dm=action==="dmOn"?true:action==="dmOff"?false:null;
      if(!await store.setPreferences(actor,pause,dm))return denied();
      return settings(actor);
    }
    if(action==="start"){
      const readiness=await store.requestGate(actor,reference);
      if(readiness!=="ready")return denied(readiness);
      return reply("👑 REQUEST TO SQUAD UP\n\nWhen would you like to play? 🎮",[[id("duration",reference)],home]);
    }
    if(action==="duration"){
      const hours=data.values[0];
      if(!DURATIONS.some(d=>d.value===hours))return denied();
      return reply("👑 REQUEST TO SQUAD UP\n\nPick an optional message, or choose No additional message. 💕",
        [[id("preset",reference)+":"+hours],home]);
    }
    if(action==="preset"){
      const selected=data.values[0];
      if(!/^[0-6]$/.test(selected)||!USERNAME.test(input.username??""))return denied();
      const draft=await store.prepare(actor,input.username,reference,Number(arg),Number(selected));
      if(!draft || !UUID.test(draft))return denied();
      const deadline=DURATIONS.find(d=>d.value===arg).label;
      return reply([
        "👑 REVIEW YOUR SQUAD REQUEST",
        "If you send this, the recipient will see your Discord username: @"+escapeDiscordDisplay(input.username)+".",
        deadline+" · The request ends sooner if the listing closes or expires.",
        "Message: "+PRESETS[Number(selected)],
        "Sending means you’re open to connecting if they accept. Your gaming IDs stay private. 💕"
      ].join("\n\n"),[[id("send",draft),id("cancel",draft)],home]);
    }
    if(action==="cancel"){
      if(!await store.cancel(actor,reference))return denied();
      return reply("Draft closed. Your request wasn’t sent. 💕",[home]);
    }
    if(action==="send"){
      const result=await store.send(actor,reference);
      return result==="sent"?reply("🎮 Your request is in their inbox. Check Outgoing here for its status. 💕",[home]):denied(result);
    }
    if(action==="block"){
      return await store.blockRequest(actor,reference)
        ?reply("Requests from this member are blocked. You can unblock them in /squad requests. 💕",[home]):denied();
    }
    const decisions={accept:"accepted",decline:"declined",withdraw:"withdrawn"};
    if(Object.hasOwn(decisions,action)){
      const decision=await store.decide(actor,reference,decisions[action],input.username??null);
      if(decision==="accepted")return connection(input,"justAccepted",reference);
      if(decision==="declined"||decision==="withdrawn")return reply("Request "+decision+". 💕",[home]);
      return denied();
    }
    return connection(input,action,reference);
  };
}
