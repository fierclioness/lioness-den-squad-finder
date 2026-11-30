// Development-only command dispatcher with injectable authenticated storage.
// No Discord network calls, no messages posted, no production credentials.
import {validateDraft,formatPreview,formatGamingPreferences} from "./matchmaker-core.mjs";
const guild="1546529497925296199";
const fields=["game","platform","vibe","mic","timezone","availability"];
const option=(options,name)=>options.find(x=>x?.name===name)?.value;
export function makeMatchmakerDispatcher({store,publishingEnabled=false,guildId=guild}){
 const methods=["prepare","confirm","cancel","mine","list","close"];
 if(!store||methods.some(k=>typeof store[k]!=="function"))throw Error("Complete trusted storage adapter required");
 if(typeof publishingEnabled!=="boolean")throw Error("Publishing feature flag must be a boolean");
 return async input=>{
  // Discord snowflakes are opaque decimal strings. Numeric IDs can lose
  // precision and must never be used to authorize a member's storage actions.
  if(input?.guildId!==guildId || typeof input.memberId!=="string" ||
     !/^\d{15,22}$/.test(input.memberId))
   throw Error("Invalid signed actor");
  const actor={guildId,memberId:input.memberId},data=input.data;
  if(input.type===2&&data?.name==="squad"){
   const sub=data.options?.[0];
   if(sub?.name==="create"){
    const opts=Array.isArray(sub.options)?sub.options:[];
    const draft=validateDraft(Object.fromEntries(fields.map(k=>[k,option(opts,k)])));
    const preview=await store.prepare(actor,draft);
    if(typeof preview?.token!=="string" ||
       !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(preview.token))
     throw Error("Invalid preview token");
    const text=formatPreview(draft,{publishingEnabled});
    const content=publishingEnabled
      ? "Review your squad request. Confirming queues this opt-in listing for PUBLIC posting in #squad-up. Nothing has been posted yet.\n\n"+text
      : text;
    return {content,
      buttons:[{action:"confirm",token:preview.token,label:publishingEnabled?"Post to #squad-up":"Save My Listing"},{action:"cancel",token:preview.token,label:"Cancel"}]};
   }
   if(sub?.name==="mine"){
    const item=await store.mine(actor);
    if(!item)return {content:"You don't have an active gaming listing right now. Ready to find your squad? Use /squad create. 🎮"};
    return {content:[
     "👑 MY GAMING LISTING",
     "🟢 Active",
     formatGamingPreferences(item),
     "Want to remove your listing? Use /squad close. 💕"
    ].join("\n\n")};
   }
   if(sub?.name==="list"){
    const items=await store.list(actor);
    if(!Array.isArray(items))throw Error("Invalid listing response");
    if(!items.length)return {content:"No gaming listings are available right now. Check back later or create your own using /squad create. 💕"};
    const limit=1800;
    const footer="\n\nGood games. Good vibes. Great company. 💕";
    const notice="\n\nMore active listings are available than can fit in this reply.";
    const count=items.length===1?"1 active listing":items.length+" active listings";
    let content=[
     "👑 THE LIONESS DEN | FIND YOUR SQUAD",
     "Check out the active gaming listings available to you! 🎮",
     "**"+count+"**"
    ].join("\n\n");
    let shown=0;
    for(const item of items.slice(0,10)){
     const block="\n\n"+formatGamingPreferences(item);
     // Keep every displayed listing complete, including the omission notice.
     if(content.length+block.length+notice.length+footer.length>limit)break;
     content+=block;
     shown++;
    }
    if(shown===0)throw Error("Listing display exceeds response limit");
    if(shown<items.length)content+=notice;
    return {content:content+footer};
   }
   if(sub?.name==="close"){
    const closed=await store.close(actor);
    return {content:closed
      ? "✅ Your gaming listing is closed!\n\nIt's been removed from /squad list. Want to find another gaming buddy later? Use /squad create. 🎮"
      : "You don't have an active gaming listing to close. 💕"};
   }
   return {content:"Use /squad create, mine, list, or close."};
  }
  if(input.type===3&&typeof data?.custom_id==="string"){
   // Match action and mode exactly: a case-altered "CANCEL" must never fall through to confirmation.
   // Tokens created by the preview are lowercase UUIDs; reject alternate spellings fail-closed.
   const match=/^mm:(confirm|cancel):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(private|public)$/.exec(data.custom_id);
   if(!match)return {content:"Button no longer available. Create a fresh squad request."};
   // Consent is bound to the preview button mode. A deployment flag change
   // must never reinterpret a private preview as authorization to publish.
   if(match[3] !== (publishingEnabled?"public":"private"))
    return {content:"Posting settings changed since this preview. Create a fresh squad request to review the current options."};
   if(match[1]==="cancel"){
    await store.cancel(actor,match[2]);return {content:"Preview cancelled! Nothing was saved or posted. 💕"};
   }
   const result=await store.confirm(actor,match[2]);
   if(result?.publicPostCreated!==false ||
      (publishingEnabled ? result.queuedForPublishing!==true : result.queuedForPublishing===true))
     throw Error("Inconsistent publishing consent or unexpected posting behavior");
   return {content:publishingEnabled
      ? "Your opted-in squad request was queued for posting in #squad-up. It may take a moment to appear."
      : [
       "🎉 Your gaming listing is saved!",
       "Your gaming preferences are now in /squad list. Only authorized Matchmaker users can view them.",
       "Want to view your listing? Use /squad mine.",
       "Nothing has been posted in #squad-up. 💕"
      ].join("\n\n")};
  }
  return {content:"Unsupported action."};
 };
}
