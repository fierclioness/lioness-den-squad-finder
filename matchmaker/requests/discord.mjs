import {emitNoticeDiagnostic,REQUEST_NOTICE} from "./maintenance.mjs";

const discordId = /^[0-9]{15,22}$/;
const api = "https://discord.com/api/v10";

// Nothing wires this transport into staging. The caller must provide both an
// explicit enable flag and the test bot credential during an approved rollout.
export function makeRequestDiscordTransport({botToken,guildId,fetchFn,enabled=false,onDiagnostic}) {
  if(typeof enabled!=="boolean"||typeof fetchFn!=="function"||
     typeof guildId!=="string"||!discordId.test(guildId)||
     (enabled&&(typeof botToken!=="string"||!/^[A-Za-z0-9_.-]{20,256}$/.test(botToken))))
    throw Error("Invalid private notification transport");
  const report=(stage,outcome,result={})=>emitNoticeDiagnostic(onDiagnostic,stage,outcome,result.status,result.data?.code);
  async function call(path,method,body){
    try{
      const response=await fetchFn(api+path,{
        method,redirect:"error",signal:AbortSignal.timeout(5000),
        headers:{Authorization:"Bot "+botToken,"Content-Type":"application/json"},
        ...(body===undefined?{}:{body:JSON.stringify(body)})
      });
      try{
        return {status:response.status,data:await response.json()};
      }catch(error){
        const failure=error?.name==="TimeoutError"||error?.name==="AbortError"
          ?"timeout":response.ok?"unreadable_response":"http_error";
        return {status:response.status,failure};
      }
    }catch(error){
      return {failure:error?.name==="TimeoutError"||error?.name==="AbortError"?"timeout":"network_error"};
    }
  }
  function failure(result){
    return result.failure??(result.status<200||result.status>=300?"http_error":"unexpected_response");
  }
  async function lookupMember(member,diagnose=false){
    if(!enabled||typeof member!=="string"||!discordId.test(member)){
      if(diagnose)report("membership","ineligible");
      return "unknown";
    }
    const result=await call("/guilds/"+guildId+"/members/"+member,"GET");
    if(result.status===200&&result.data?.user?.id===member)return "present";
    if(diagnose)report("membership",failure(result),result);
    // Missing access, throttling and malformed replies do not prove departure.
    return result.status===404&&result.data?.code===10007?"departed":"unknown";
  }
  return Object.freeze({
    lookupMember,
    async sendNotice(member,canDeliver){
      if(typeof canDeliver!=="function"){
        report("consent_before_send","local_error");
        return false;
      }
      if(await lookupMember(member,true)!=="present")return false;
      const dm=await call("/users/@me/channels","POST",{recipient_id:member});
      const channel=dm.data;
      if(dm.status!==200||dm.failure){
        report("open_dm",failure(dm),dm);
        return false;
      }
      if(channel?.type!==1||typeof channel.id!=="string"||!discordId.test(channel.id)){
        report("open_dm","invalid_channel_receipt",dm);
        return false;
      }
      if(channel.recipients?.length!==1||channel.recipients[0]?.id!==member){
        report("open_dm","recipient_confirmation_failed",dm);
        return false;
      }
      try{
        if(await canDeliver()!==true){
          report("consent_before_send","ineligible");
          return false;
        }
      }catch{
        report("consent_before_send","local_error");
        return false;
      }
      const result=await call("/channels/"+channel.id+"/messages","POST",{
        content:REQUEST_NOTICE,allowed_mentions:{parse:[]}
      });
      const accepted=(result.status===200||result.status===201)&&result.data?.channel_id===channel.id&&
        typeof result.data?.id==="string"&&discordId.test(result.data.id);
      report("send_dm",accepted?"accepted":failure(result),result);
      return accepted;
    }
  });
}
