import {REQUEST_NOTICE} from "./maintenance.mjs";

const discordId = /^[0-9]{15,22}$/;
const api = "https://discord.com/api/v10";

// Nothing wires this transport into staging. The caller must provide both an
// explicit enable flag and the test bot credential during an approved rollout.
export function makeRequestDiscordTransport({botToken,guildId,fetchFn,enabled=false}) {
  if(typeof enabled!=="boolean"||typeof fetchFn!=="function"||
     typeof guildId!=="string"||!discordId.test(guildId)||
     (enabled&&(typeof botToken!=="string"||!/^[A-Za-z0-9_.-]{20,256}$/.test(botToken))))
    throw Error("Invalid private notification transport");
  async function call(path,method,body){
    const response=await fetchFn(api+path,{
      method,redirect:"error",signal:AbortSignal.timeout(5000),
      headers:{Authorization:"Bot "+botToken,"Content-Type":"application/json"},
      ...(body===undefined?{}:{body:JSON.stringify(body)})
    });
    let data;
    if(response.ok||response.status===404){
      try{data=await response.json();}catch{return {status:response.status};}
    }
    return {status:response.status,data};
  }
  async function lookupMember(member){
    if(!enabled||typeof member!=="string"||!discordId.test(member))return "unknown";
    const result=await call("/guilds/"+guildId+"/members/"+member,"GET");
    if(result.status===200&&result.data?.user?.id===member)return "present";
    // Missing access (403), unknown guild (10004), throttling and malformed
    // replies cannot prove that a specific member left.
    return result.status===404&&result.data?.code===10007?"departed":"unknown";
  }
  return Object.freeze({
    lookupMember,
    async sendNotice(member,canDeliver){
      if(typeof canDeliver!=="function"||await lookupMember(member)!=="present")return false;
      const dm=await call("/users/@me/channels","POST",{recipient_id:member});
      const channel=dm.data;
      if(dm.status!==200||channel?.type!==1||typeof channel.id!=="string"||
         !discordId.test(channel.id)||channel.recipients?.length!==1||
         channel.recipients[0]?.id!==member)return false;
      if(await canDeliver()!==true)return false;
      const result=await call("/channels/"+channel.id+"/messages","POST",{
        content:REQUEST_NOTICE,allowed_mentions:{parse:[]}
      });
      return (result.status===200||result.status===201)&&result.data?.channel_id===channel.id&&
        typeof result.data?.id==="string"&&discordId.test(result.data.id);
    }
  });
}
