const discordId = /^[0-9]{15,22}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const REQUEST_NOTICE = "You have an update in Den Matchmaker. Open /squad requests in The Lioness Den to view it privately. 💕";

// Worker and transport supply fixed labels. Never forward a response or exception.
export function emitNoticeDiagnostic(sink,stage,outcome,httpStatus,discordCode){
  if(typeof sink!=="function")return;
  const event={stage,outcome};
  if(Number.isInteger(httpStatus)&&httpStatus>=100&&httpStatus<=599)event.httpStatus=httpStatus;
  if(outcome==="http_error"&&Number.isInteger(discordCode)&&discordCode>=10000&&discordCode<=99999)
    event.discordCode=discordCode;
  try{sink(Object.freeze(event));}catch{
    // Diagnostic collection cannot affect delivery or retry behavior.
  }
}

export function makeRequestNoticeWorker({store,sendNotice,onDiagnostic}) {
  if(typeof sendNotice!=="function")throw Error("A dedicated DM transport is required");
  return async function deliverOne(){
    const job=await store.claimNotice();
    if(!job)return "idle";
    if(!uuid.test(job.id)||typeof job.member_id!=="string"||!discordId.test(job.member_id))
      throw Error("Invalid notification claim");
    const canDeliver=()=>store.canDeliver(job.id,job.member_id);
    let eligible=false;
    try{
      eligible=await canDeliver()===true;
      if(!eligible)emitNoticeDiagnostic(onDiagnostic,"consent_before_dm","ineligible");
    }catch{
      emitNoticeDiagnostic(onDiagnostic,"consent_before_dm","local_error");
    }
    let sent=false;
    try{
      if(eligible)sent=(await sendNotice(job.member_id,canDeliver))===true;
    }catch{
      emitNoticeDiagnostic(onDiagnostic,"delivery_worker","local_error");
      // A timeout can happen after Discord accepted the message. Leave a
      // terminal outcome so repeated worker runs cannot send a duplicate.
    }
    await store.finishNotice(job.id,sent);
    return sent?"sent":"unavailable";
  };
}

// Bind only to a trusted Discord Gateway session. The REST reconciliation
// path covers a failed or missed session, but inconclusive lookups never delete.
export function makeRequestMembership({store,guildId,lookupMember}) {
  if(typeof guildId!=="string"||!discordId.test(guildId)||typeof lookupMember!=="function")
    throw Error("Verified guild member access is required");
  let cursor="";
  return Object.freeze({
    async onGatewayEvent(event){
      const member=event?.d?.user?.id;
      if(event?.t!=="GUILD_MEMBER_REMOVE"||event.d.guild_id!==guildId||
         typeof member!=="string"||!discordId.test(member))return false;
      await store.memberLeft(member);
      return true;
    },
    async reconcile(limit=25){
      if(!Number.isInteger(limit)||limit<1||limit>100)throw Error("Invalid reconcile batch");
      const ids=(await store.trackedMembers()).sort();
      const start=ids.findIndex(id=>id>cursor);
      const offset=start<0?0:start;
      const batch=ids.slice(offset,offset+limit);
      cursor=offset+batch.length>=ids.length?"":batch.at(-1);
      let removed=0;
      for(const member of batch){
        let membership;
        try{membership=await lookupMember(member);}catch{continue;}
        if(membership==="departed"){
          await store.memberLeft(member);
          removed++;
        }
      }
      return {checked:batch.length,removed};
    }
  });
}

// Invoke from the isolated, authenticated maintenance scheduler after review.
// This is separate from the existing listing purge and any public post worker.
export function makeRequestMaintenance({store,membership,deliverOne}) {
  if(typeof store?.cleanup!=="function"||typeof membership?.reconcile!=="function"||
     typeof deliverOne!=="function")throw Error("Incomplete request maintenance configuration");
  return async function runCycle(){
    await store.cleanup();
    const members=await membership.reconcile();
    const notifications=await deliverOne();
    return {members,notifications};
  };
}
